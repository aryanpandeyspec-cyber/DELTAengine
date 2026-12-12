/*
 * DELTA ENGINE - IoT Edge Room Perception System
 * Bi-Directional Door Passage Counter (Dual VL53L0X Laser ToF Sensors)
 *
 * Hardware Connections:
 *   - ESP32 Development Board (ESP-WROOM-32 USB UART)
 *   - Sensor 1 (Entry): I2C 0 (SDA = GPIO 21, SCL = GPIO 22)
 *   - Sensor 2 (Exit):  I2C 1 (SDA = GPIO 16 [RX2], SCL = GPIO 17 [TX2])
 *   - Power: 3.3V & GND to breadboard rails (connect VIN if regulator module requires 3.3V-5V)
 *
 * Outputs:
 *   - USB Serial at 115200 baud (Clean JSON events for DELTA Engine door_serial_bridge.py)
 *   - Onboard Blue LED on GPIO 2 blinks non-blockingly on crossing
 *
 * Serial Runtime Commands (optional, newline-terminated):
 *   - THRESH=<mm>   (e.g. THRESH=300 to tune detection distance between 80mm..1200mm)
 *   - RESET         (zeroes local ESP32 counters)
 *   - STATUS        (prints live sensor distances and status JSON)
 */

#include <Wire.h>
#include <Adafruit_VL53L0X.h>

// Default I2C Pin Definitions for ESP32
#define SENSOR1_SDA 21
#define SENSOR1_SCL 22
#define SENSOR2_SDA 16  // RX2 (Note: on WROVER PSRAM boards, wiring on 25/26 or 32/33 also auto-detects)
#define SENSOR2_SCL 17  // TX2

#define ONBOARD_LED 2

// Detection window: ignores close wire crosstalk (<35mm) up to threshold (default 250mm / 25cm)
#define MIN_DISTANCE_MM 35
#define DEFAULT_DISTANCE_THRESHOLD_MM 250
#define RANGING_PERIOD_MS 25
#define SAMPLE_STALE_MS 250

uint16_t distanceThresholdMm = DEFAULT_DISTANCE_THRESHOLD_MM;

// Two independent Adafruit_VL53L0X instances on separate ESP32 hardware I2C buses
Adafruit_VL53L0X sensor1 = Adafruit_VL53L0X();
Adafruit_VL53L0X sensor2 = Adafruit_VL53L0X();

// Directional State Machine
enum DirectionState {
  IDLE,
  ENTRY_STARTED,  // Sensor 1 triggered first
  EXIT_STARTED,   // Sensor 2 triggered first
  WAIT_CLEAR      // Wait until both beams are cleanly clear to prevent rebound double-triggers
};

DirectionState currentState = IDLE;
unsigned long stateStartTime = 0;
unsigned long bothClearSince = 0;
unsigned long clearStableSince = 0;

const unsigned long STATE_TIMEOUT_MS = 2500;       // Max time allowed to cross between Sensor 1 and Sensor 2
const unsigned long ABORT_CLEAR_GAP_MS = 350;      // Cancel half-wave if beam clears before triggering 2nd sensor
const unsigned long WAIT_CLEAR_SETTLE_MS = 110;    // Both beams clear continuously before next crossing
const unsigned long SINGLE_SENSOR_DEBOUNCE_MS = 350;
const unsigned long LED_BLINK_DURATION_MS = 100;

unsigned long singleCooldownUntil = 0;
unsigned long ledOffAt = 0;

int totalEntries = 0;
int totalExits = 0;
int netOccupancy = 0;
unsigned long eventSeq = 0;

bool sensor1Online = false;
bool sensor2Online = false;
int detectedSDA1 = -1, detectedSCL1 = -1;
int detectedSDA2 = -1, detectedSCL2 = -1;

uint16_t latestDist1 = 9999;
uint16_t latestDist2 = 9999;
unsigned long lastSample1At = 0;
unsigned long lastSample2At = 0;
uint8_t consecutiveErr1 = 0;
uint8_t consecutiveErr2 = 0;

bool testI2C(TwoWire &bus, int sda, int scl, uint8_t addr = 0x29) {
  bus.end();
  delay(2);
  pinMode(sda, INPUT_PULLUP);
  pinMode(scl, INPUT_PULLUP);
  delay(8);

  // If the line is shorted or unpowered (clamped to 0V), abort safely without I2C lockup
  if (digitalRead(sda) == LOW || digitalRead(scl) == LOW) {
    return false;
  }

  if (!bus.begin(sda, scl, 100000)) {
    bus.end();
    return false;
  }
  bus.setTimeOut(35);
  delay(4);
  bus.beginTransmission(addr);
  uint8_t err = bus.endTransmission();
  if (err != 0) {
    bus.end();
    return false;
  }
  return true;
}

bool initSingleSensor(Adafruit_VL53L0X &dev, TwoWire &bus, int sda, int scl) {
  bus.end();
  delay(5);
  if (!bus.begin(sda, scl, 100000)) {
    return false;
  }
  bus.setTimeOut(35);
  delay(40);

  for (int attempt = 1; attempt <= 3; attempt++) {
    if (dev.begin(0x29, false, &bus, Adafruit_VL53L0X::VL53L0X_SENSE_HIGH_SPEED)) {
      dev.startRangeContinuous(RANGING_PERIOD_MS);
      return true;
    }
    delay(60);
  }
  return false;
}

void triggerLedBlink() {
  digitalWrite(ONBOARD_LED, HIGH);
  ledOffAt = millis() + LED_BLINK_DURATION_MS;
}

void updateLedBlink(unsigned long now) {
  if (ledOffAt != 0 && (long)(now - ledOffAt) >= 0) {
    digitalWrite(ONBOARD_LED, LOW);
    ledOffAt = 0;
  }
}

void printJsonStatus() {
  Serial.print(F("{\"status\":\"READY\",\"mode\":\""));
  if (sensor1Online && sensor2Online) Serial.print(F("DUAL_SENSOR"));
  else if (sensor1Online || sensor2Online) Serial.print(F("SINGLE_SENSOR"));
  else Serial.print(F("NO_SENSORS"));
  Serial.print(F("\",\"s1Online\":"));
  Serial.print(sensor1Online ? F("true") : F("false"));
  Serial.print(F(",\"s2Online\":"));
  Serial.print(sensor2Online ? F("true") : F("false"));
  Serial.print(F(",\"thresholdMm\":"));
  Serial.print(distanceThresholdMm);
  Serial.print(F(",\"dist1\":"));
  Serial.print(latestDist1);
  Serial.print(F(",\"dist2\":"));
  Serial.print(latestDist2);
  Serial.print(F(",\"netOccupancy\":"));
  Serial.print(netOccupancy);
  Serial.println(F("}"));
  Serial.flush();
}

void handleSerialCommands() {
  static String cmdBuf = "";
  while (Serial.available() > 0) {
    char c = (char)Serial.read();
    if (c == '\r') continue;
    if (c == '\n') {
      cmdBuf.trim();
      String upper = cmdBuf;
      upper.toUpperCase();
      if (upper.startsWith("THRESH=")) {
        int val = upper.substring(7).toInt();
        if (val >= 80 && val <= 1500) {
          distanceThresholdMm = (uint16_t)val;
        }
        printJsonStatus();
      } else if (upper == "RESET") {
        totalEntries = 0;
        totalExits = 0;
        netOccupancy = 0;
        currentState = IDLE;
        printJsonStatus();
      } else if (upper == "STATUS" || upper == "PING") {
        printJsonStatus();
      }
      cmdBuf = "";
    } else if (cmdBuf.length() < 48) {
      cmdBuf += c;
    }
  }
}

void sendEvent(const char* eventType, uint16_t d1, uint16_t d2) {
  eventSeq++;
  Serial.print(F("{\"event\":\""));
  Serial.print(eventType);
  Serial.print(F("\",\"hallId\":\"hall-1\",\"netOccupancy\":"));
  Serial.print(netOccupancy);
  Serial.print(F(",\"entries\":"));
  Serial.print(totalEntries);
  Serial.print(F(",\"exits\":"));
  Serial.print(totalExits);
  Serial.print(F(",\"dist1\":"));
  Serial.print(d1);
  Serial.print(F(",\"dist2\":"));
  Serial.print(d2);
  Serial.print(F(",\"seq\":"));
  Serial.print(eventSeq);
  Serial.println(F("}"));
  Serial.flush();
}

void setup() {
  Serial.begin(115200);
  pinMode(ONBOARD_LED, OUTPUT);
  digitalWrite(ONBOARD_LED, LOW);

  delay(400);
  Serial.println(F("\n=========================================="));
  Serial.println(F("DELTA ENGINE - IoT Door Passage Counter"));
  Serial.println(F("=========================================="));
  Serial.flush();

  struct PinPair { int sda; int scl; };

  // 1. Smart Auto-Detection for Sensor 2 (Exit) on Wire1
  Serial.println(F("Scanning pins for Sensor 2 (Exit)..."));
  PinPair pairs2[] = {
    {16, 17}, // Standard RX2 (GPIO 16) & TX2 (GPIO 17)
    {17, 16}, // Swapped TX2/RX2
    {25, 26}, // WROOM/WROVER safe I2C pair
    {26, 25},
    {32, 33}, // WROOM/WROVER safe I2C pair
    {33, 32},
    {4, 5},   // Alternative GPIO 4/5
    {18, 19}  // Alternative GPIO 18/19
  };

  for (auto &p : pairs2) {
    if (testI2C(Wire1, p.sda, p.scl, 0x29)) {
      detectedSDA2 = p.sda;
      detectedSCL2 = p.scl;
      break;
    }
  }

  if (detectedSDA2 != -1) {
    Serial.print(F("Sensor 2 detected on SDA=GPIO "));
    Serial.print(detectedSDA2);
    Serial.print(F(", SCL=GPIO "));
    Serial.println(detectedSCL2);
    sensor2Online = initSingleSensor(sensor2, Wire1, detectedSDA2, detectedSCL2);
    Serial.println(sensor2Online ? F("Sensor 2: ONLINE (Continuous High-Speed)") : F("Sensor 2: INIT FAILED (check VIN/3.3V & protective film)"));
  } else {
    Serial.println(F("Sensor 2: NOT FOUND on Wire1 pins."));
  }

  // 2. Smart Auto-Detection for Sensor 1 (Entry) on Wire
  Serial.println(F("Scanning pins for Sensor 1 (Entry)..."));
  PinPair pairs1[] = {
    {21, 22}, // Standard SENSOR1_SDA=21, SCL=22
    {22, 21}, // Swapped
    {21, 23},
    {23, 21},
    {22, 23},
    {23, 22}
  };

  for (auto &p : pairs1) {
    if (testI2C(Wire, p.sda, p.scl, 0x29)) {
      detectedSDA1 = p.sda;
      detectedSCL1 = p.scl;
      break;
    }
  }

  if (detectedSDA1 != -1) {
    Serial.print(F("Sensor 1 detected on SDA=GPIO "));
    Serial.print(detectedSDA1);
    Serial.print(F(", SCL=GPIO "));
    Serial.println(detectedSCL1);
    sensor1Online = initSingleSensor(sensor1, Wire, detectedSDA1, detectedSCL1);
    Serial.println(sensor1Online ? F("Sensor 1: ONLINE (Continuous High-Speed)") : F("Sensor 1: INIT FAILED (check VIN/3.3V & protective film)"));
  } else {
    Serial.println(F("Sensor 1: NOT FOUND on Wire pins."));
  }

  printJsonStatus();
}

void loop() {
  unsigned long now = millis();
  updateLedBlink(now);
  handleSerialCommands();

  // Poll Sensor 1 non-blockingly when continuous sample finishes
  if (sensor1Online) {
    if (sensor1.isRangeComplete()) {
      uint16_t raw1 = sensor1.readRangeResult();
      if (sensor1.Status != VL53L0X_ERROR_NONE) {
        consecutiveErr1++;
        if (consecutiveErr1 >= 10) {
          consecutiveErr1 = 0;
          sensor1.stopRangeContinuous();
          sensor1Online = initSingleSensor(sensor1, Wire, detectedSDA1, detectedSCL1);
        }
      } else {
        consecutiveErr1 = 0;
        latestDist1 = (raw1 == 0xffff) ? 9999 : raw1;
        lastSample1At = now;
      }
    } else if (lastSample1At != 0 && (now - lastSample1At > SAMPLE_STALE_MS)) {
      latestDist1 = 9999;
    }
  }

  // Poll Sensor 2 non-blockingly when continuous sample finishes
  if (sensor2Online) {
    if (sensor2.isRangeComplete()) {
      uint16_t raw2 = sensor2.readRangeResult();
      if (sensor2.Status != VL53L0X_ERROR_NONE) {
        consecutiveErr2++;
        if (consecutiveErr2 >= 10) {
          consecutiveErr2 = 0;
          sensor2.stopRangeContinuous();
          sensor2Online = initSingleSensor(sensor2, Wire1, detectedSDA2, detectedSCL2);
        }
      } else {
        consecutiveErr2 = 0;
        latestDist2 = (raw2 == 0xffff) ? 9999 : raw2;
        lastSample2At = now;
      }
    } else if (lastSample2At != 0 && (now - lastSample2At > SAMPLE_STALE_MS)) {
      latestDist2 = 9999;
    }
  }

  uint16_t dist1 = latestDist1;
  uint16_t dist2 = latestDist2;
  bool triggered1 = sensor1Online && (dist1 <= distanceThresholdMm && dist1 >= MIN_DISTANCE_MM);
  bool triggered2 = sensor2Online && (dist2 <= distanceThresholdMm && dist2 >= MIN_DISTANCE_MM);

  // If no sensors detected, retry bus scan periodically every 3s cleanly
  if (!sensor1Online && !sensor2Online) {
    static unsigned long lastRescanAt = 0;
    if (now - lastRescanAt > 3000) {
      lastRescanAt = now;
      if (detectedSDA1 != -1 || testI2C(Wire, SENSOR1_SDA, SENSOR1_SCL, 0x29)) {
        if (detectedSDA1 == -1) { detectedSDA1 = SENSOR1_SDA; detectedSCL1 = SENSOR1_SCL; }
        sensor1Online = initSingleSensor(sensor1, Wire, detectedSDA1, detectedSCL1);
      }
      if (detectedSDA2 != -1 || testI2C(Wire1, SENSOR2_SDA, SENSOR2_SCL, 0x29)) {
        if (detectedSDA2 == -1) { detectedSDA2 = SENSOR2_SDA; detectedSCL2 = SENSOR2_SCL; }
        sensor2Online = initSingleSensor(sensor2, Wire1, detectedSDA2, detectedSCL2);
      }
      if (sensor1Online || sensor2Online) printJsonStatus();
    }
    delay(20);
    return;
  }

  // Single-sensor fallback mode (either Sensor 1 OR Sensor 2 online)
  if (!sensor1Online || !sensor2Online) {
    static bool singleBlocked = false;
    bool trig = sensor1Online ? triggered1 : triggered2;
    if (trig && !singleBlocked && (long)(now - singleCooldownUntil) >= 0) {
      singleBlocked = true;
      singleCooldownUntil = now + SINGLE_SENSOR_DEBOUNCE_MS;
      totalEntries++;
      netOccupancy++;
      sendEvent("DOOR_TRIGGER", sensor1Online ? dist1 : 0, sensor2Online ? dist2 : 0);
      triggerLedBlink();
    } else if (!trig && singleBlocked && (long)(now - singleCooldownUntil) >= 0) {
      singleBlocked = false;
    }
    delay(5);
    return;
  }

  // Dual-sensor directional state machine
  switch (currentState) {
    case IDLE:
      bothClearSince = 0;
      clearStableSince = 0;
      if (triggered1 && !triggered2) {
        currentState = ENTRY_STARTED;
        stateStartTime = now;
      } else if (triggered2 && !triggered1) {
        currentState = EXIT_STARTED;
        stateStartTime = now;
      } else if (triggered1 && triggered2) {
        // Both obstructed simultaneously before ordered sequence: wait for clear
        currentState = WAIT_CLEAR;
        stateStartTime = now;
      }
      break;

    case ENTRY_STARTED:
      if (triggered2) {
        totalEntries++;
        netOccupancy++;
        sendEvent("ENTRY", dist1, dist2);
        triggerLedBlink();
        currentState = WAIT_CLEAR;
        stateStartTime = now;
        clearStableSince = 0;
        bothClearSince = 0;
      } else if (!triggered1) {
        if (bothClearSince == 0) bothClearSince = now;
        if (now - bothClearSince > ABORT_CLEAR_GAP_MS) {
          currentState = IDLE;
          bothClearSince = 0;
        }
      } else {
        bothClearSince = 0;
        if (now - stateStartTime > STATE_TIMEOUT_MS) {
          currentState = IDLE;
        }
      }
      break;

    case EXIT_STARTED:
      if (triggered1) {
        totalExits++;
        if (netOccupancy > 0) netOccupancy--;
        sendEvent("EXIT", dist1, dist2);
        triggerLedBlink();
        currentState = WAIT_CLEAR;
        stateStartTime = now;
        clearStableSince = 0;
        bothClearSince = 0;
      } else if (!triggered2) {
        if (bothClearSince == 0) bothClearSince = now;
        if (now - bothClearSince > ABORT_CLEAR_GAP_MS) {
          currentState = IDLE;
          bothClearSince = 0;
        }
      } else {
        bothClearSince = 0;
        if (now - stateStartTime > STATE_TIMEOUT_MS) {
          currentState = IDLE;
        }
      }
      break;

    case WAIT_CLEAR:
      if (!triggered1 && !triggered2) {
        if (clearStableSince == 0) clearStableSince = now;
        if (now - clearStableSince >= WAIT_CLEAR_SETTLE_MS) {
          currentState = IDLE;
          clearStableSince = 0;
        }
      } else {
        clearStableSince = 0;
      }
      break;
  }

  delay(5);
}
