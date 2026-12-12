"""
DELTA ENGINE - IoT Edge Room Perception Bridge (Multi-Gate Mesh Fusion)
Listens to ESP32 on USB Serial (e.g. COM7) or simulates multi-gate mesh passages
across Gate A (Main), Gate B (Emergency), Gate C (VIP), forwarding events
directly into the DELTA Engine server (http://localhost:3000/api/sensors/door).
"""

import sys
import os
import json
import time
import argparse
import random
from collections import deque
import requests
import serial
import serial.tools.list_ports

def build_device_headers():
    ts = str(int(time.time() * 1000))
    nonce = f"door-{ts}-{random.randint(100000, 999999)}"
    key = os.environ.get("SENSOR_API_KEY") or os.environ.get("DEVICE_SECRET") or os.environ.get("DELTA_DEVICE_KEY") or "delta-sensor-device-key-2026"
    return {
        "x-device-token": key,
        "x-timestamp": ts,
        "x-nonce": nonce,
    }

def post_with_outbox(session, api_url, payload, outbox):
    """Posts door passage event reliably; buffers temporarily if server is restarting/unreachable."""
    try:
        res = session.post(api_url, json=payload, headers=build_device_headers(), timeout=2.0)
        if res.status_code == 200:
            # Flush any buffered offline events in chronological order
            while outbox:
                queued = outbox[0]
                queued["timestamp"] = int(time.time() * 1000)
                queued["nonce"] = f"door-flush-{queued['timestamp']}-{random.randint(1000, 9999)}"
                try:
                    f_res = session.post(api_url, json=queued, headers=build_device_headers(), timeout=2.0)
                    if f_res.status_code == 200:
                        outbox.popleft()
                    else:
                        break
                except Exception:
                    break
            return res.json()
        else:
            outbox.append(payload)
            print(f"⚠️ Server returned HTTP {res.status_code}; event buffered ({len(outbox)} queued)")
    except Exception as req_err:
        outbox.append(payload)
        print(f"⚠️ Server offline/unreachable ({req_err}); buffered ({len(outbox)} queued)")
    return None

if hasattr(sys.stdout, 'reconfigure'):
    sys.stdout.reconfigure(encoding='utf-8', errors='replace')
if hasattr(sys.stderr, 'reconfigure'):
    sys.stderr.reconfigure(encoding='utf-8', errors='replace')

DEFAULT_PORT = "AUTO"
BAUD_RATE = 115200
API_URL = "http://localhost:3000/api/sensors/door"

USB_UART_KEYWORDS = ("CP210", "CH340", "CH910", "FTDI", "USB-SERIAL", "USB SERIAL", "UART", "JTAG", "ESP32")
ACTIONABLE_EVENTS = {"ENTRY", "EXIT", "DOOR_TRIGGER", "EMERGENCY_RELEASE"}


def parse_args():
    parser = argparse.ArgumentParser(description="DELTA Engine Multi-Gate Serial Bridge")
    parser.add_argument("--port", type=str, default=DEFAULT_PORT, help="Serial COM port or AUTO (default: AUTO)")
    parser.add_argument("--gate", type=str, default="gate-a", help="Gate ID (gate-a, gate-b, gate-c)")
    parser.add_argument("--hall", type=str, default="hall-1", help="Target Hall ID (default: hall-1)")
    parser.add_argument("--api", type=str, default=API_URL, help="Target DELTA server endpoint")
    parser.add_argument("--mesh-sim", action="store_true", help="Simulate multi-gate mesh sensor traffic across Gates A, B, and C")
    return parser.parse_args()


def find_esp32_port(preferred_port=DEFAULT_PORT):
    ports = list(serial.tools.list_ports.comports())
    pref_upper = str(preferred_port or "").strip().upper()
    if pref_upper and pref_upper != "AUTO":
        for p in ports:
            if p.device.upper() == pref_upper:
                return p.device

    for p in ports:
        desc = f"{p.description or ''} {p.manufacturer or ''} {p.hwid or ''}".upper()
        if "BLUETOOTH" in desc:
            continue
        if any(k in desc for k in USB_UART_KEYWORDS):
            return p.device

    return preferred_port if (pref_upper and pref_upper != "AUTO") else "COM6"


def parse_serial_line(raw_line, gate_id, gate_name, hall_id):
    """
    Parses a single line from ESP32 USB Serial.
    Returns (event_kind, payload_dict, summary_tuple) or (None, None, None) for non-event logs.
    Never triggers duplicate crossings on human-readable status/debug banners.
    """
    if not raw_line:
        return None, None, None

    line = raw_line.strip()
    if not (line.startswith("{") and line.endswith("}")):
        return "LOG", None, line

    try:
        raw = json.loads(line)
    except json.JSONDecodeError:
        return "LOG", None, line

    if not isinstance(raw, dict):
        return None, None, None

    # Boot / status diagnostics JSON (e.g. {"status":"READY", ...}) -> display only
    if "status" in raw and "event" not in raw:
        return "STATUS", None, raw

    event = str(raw.get("event", "")).strip().upper()
    if event not in ACTIONABLE_EVENTS:
        return None, None, None

    local_net = raw.get("netOccupancy", 0)
    local_entries = raw.get("entries", 0)
    local_exits = raw.get("exits", 0)
    d1 = raw.get("dist1", 0)
    d2 = raw.get("dist2", 0)

    payload = {
        "event": event,
        "hallId": hall_id,
        "gateId": gate_id,
        "gateName": gate_name,
        "dist1": d1,
        "dist2": d2,
    }
    if raw.get("action"):
        payload["action"] = raw["action"]
    if raw.get("pressurePsi") is not None:
        payload["pressurePsi"] = raw["pressurePsi"]
    if event in ("ENTRY", "EXIT", "DOOR_TRIGGER"):
        # Always forward incremental count=1 instead of local cumulative counters so ESP32 reboots cannot overwrite server totals
        payload["count"] = max(1, int(raw.get("count", 1) or 1))

    return event, payload, (local_net, local_entries, local_exits, d1, d2)

def run_mesh_simulation(api_url, hall_id):
    """Simulates realistic high-throughput multi-gate mesh sensor readings (Kumbh Mela / Large Hall)."""
    gates = [
        {"id": "gate-a", "name": "Gate A (Main Entrance)", "bias": 0.8},   # 80% entries
        {"id": "gate-b", "name": "Gate B (Emergency Egress)", "bias": 0.1}, # 90% exits
        {"id": "gate-c", "name": "Gate C (VIP Passage)", "bias": 0.5}       # balanced
    ]
    net_sim = 45
    session = requests.Session()
    outbox = deque(maxlen=2000)

    print(f"\n=======================================================")
    print(f"🛰️ DELTA ENGINE - Multi-Gate Mesh Simulator Active")
    print(f"🏛️ Monitoring Hall: {hall_id}")
    print(f"🚪 Active Gates: Gate A (Main), Gate B (Egress), Gate C (VIP)")
    print(f"🎯 Target Server: {api_url}")
    print(f"=======================================================\n")

    try:
        while True:
            chosen_gate = random.choice(gates)
            is_entry = random.random() < chosen_gate["bias"]
            event_type = "ENTRY" if is_entry else "EXIT"
            if is_entry:
                net_sim += 1
            else:
                net_sim = max(0, net_sim - 1)

            payload = {
                "event": event_type,
                "hallId": hall_id,
                "gateId": chosen_gate["id"],
                "gateName": chosen_gate["name"],
                "netOccupancy": net_sim,
                "dist1": random.randint(30, 90),
                "dist2": random.randint(30, 90)
            }

            icon = "🟢" if event_type == "ENTRY" else "🔴"
            print(f"{icon} [{chosen_gate['name']}] {event_type} | Hall Net: {net_sim} Pax")

            data = post_with_outbox(session, api_url, payload, outbox)
            if data and data.get("surgeTriggered"):
                print(f"🔥 [DELTA AUTOPILOT TRIGGERED] Capacity overshoot detected from {chosen_gate['name']}! Auto-reallocating...")

            time.sleep(random.uniform(1.2, 3.5))
    except KeyboardInterrupt:
        print("\nMesh simulation terminated.")

def run_bridge():
    args = parse_args()
    if args.mesh_sim:
        run_mesh_simulation(args.api, args.hall)
        return

    gate_names = {
        "gate-a": "Gate A (Main Entrance)",
        "gate-b": "Gate B (Emergency Egress)",
        "gate-c": "Gate C (VIP Passage)"
    }
    gate_name = gate_names.get(args.gate, f"Gate ({args.gate})")

    session = requests.Session()
    outbox = deque(maxlen=2000)
    while True:
        port_name = find_esp32_port(args.port)
        print(f"\n=======================================================")
        print(f"⚡ DELTA ENGINE - IoT Multi-Gate Serial Bridge")
        print(f"📡 Connecting to ESP32 on: {port_name} at {BAUD_RATE} baud")
        print(f"🚪 Gate: {gate_name} ({args.gate}) | Hall: {args.hall}")
        print(f"🎯 Target Server: {args.api}")
        print(f"=======================================================\n")

        try:
            ser = serial.Serial(port_name, BAUD_RATE, timeout=0.5)
            time.sleep(1.5)
            print(f"✅ Serial connection established on {port_name}! Listening for door crossings...\n")
        except PermissionError:
            print(f"⚠️ Port {port_name} is currently locked (Likely open in Arduino IDE Serial Monitor).")
            print("👉 Close the Serial Monitor in Arduino IDE to grant access to the bridge!")
            print("🔄 Retrying in 2 seconds...")
            time.sleep(2)
            continue
        except Exception as e:
            print(f"❌ Waiting for port {port_name}: {e}")
            time.sleep(3)
            continue

        try:
            while True:
                raw_bytes = ser.readline()
                if not raw_bytes:
                    continue
                raw_line = raw_bytes.decode('utf-8', errors='ignore').strip()
                if not raw_line:
                    continue

                kind, payload, meta = parse_serial_line(raw_line, args.gate, gate_name, args.hall)
                if kind in ACTIONABLE_EVENTS and payload is not None:
                    local_net, local_entries, local_exits, d1, d2 = meta
                    icon = "🟢 [ENTRY]" if kind == "ENTRY" else "🔴 [EXIT]" if kind == "EXIT" else "⚡ [DOOR TRIGGER]"
                    print(f"{icon} [{gate_name}] ESP32 Local Net={local_net} (In={local_entries}, Out={local_exits}) | Dist1={d1}mm Dist2={d2}mm")

                    data = post_with_outbox(session, args.api, payload, outbox)
                    if data and data.get("surgeTriggered"):
                        print(f"🔥 [DELTA AUTOPILOT TRIGGERED] Capacity overshoot detected from {gate_name}! Reallocating room...")
                elif kind == "STATUS":
                    print(f"🩺 [ESP32 Status]: {json.dumps(meta)}")
                elif kind == "LOG":
                    print(f"[ESP32 Debug]: {meta}")

        except KeyboardInterrupt:
            print("\nBridge stopped by user.")
            break
        except Exception as loop_err:
            print(f"Serial disconnected or error: {loop_err}. Reconnecting...")
            try:
                ser.close()
            except Exception:
                pass
            time.sleep(2)

if __name__ == "__main__":
    run_bridge()
