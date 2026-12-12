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

DEFAULT_PORT = "COM7"
BAUD_RATE = 115200
API_URL = "http://localhost:3000/api/sensors/door"

def parse_args():
    parser = argparse.ArgumentParser(description="DELTA Engine Multi-Gate Serial Bridge")
    parser.add_argument("--port", type=str, default=DEFAULT_PORT, help="Serial COM port (default: COM7)")
    parser.add_argument("--gate", type=str, default="gate-a", help="Gate ID (gate-a, gate-b, gate-c)")
    parser.add_argument("--hall", type=str, default="hall-1", help="Target Hall ID (default: hall-1)")
    parser.add_argument("--api", type=str, default=API_URL, help="Target DELTA server endpoint")
    parser.add_argument("--mesh-sim", action="store_true", help="Simulate multi-gate mesh sensor traffic across Gates A, B, and C")
    return parser.parse_args()

def find_esp32_port(preferred_port=DEFAULT_PORT):
    ports = serial.tools.list_ports.comports()
    for p in ports:
        if "CP210" in p.description or "UART" in p.description or preferred_port in p.device:
            return p.device
    return preferred_port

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
            ser = serial.Serial(port_name, BAUD_RATE, timeout=1)
            time.sleep(2)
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
                if ser.in_waiting > 0:
                    raw_line = ser.readline().decode('utf-8', errors='ignore').strip()
                    if not raw_line:
                        continue

                    if raw_line.startswith("{") and raw_line.endswith("}"):
                        try:
                            payload = json.loads(raw_line)
                            event = payload.get("event", "UNKNOWN")
                            occupancy = payload.get("netOccupancy", 0)
                            d1 = payload.get("dist1", 0)
                            d2 = payload.get("dist2", 0)

                            payload["gateId"] = args.gate
                            payload["gateName"] = gate_name
                            payload["hallId"] = args.hall
                            # Use delta tally when ESP32 boots at 0 mid-event so microcontroller reboots don't wipe server totals
                            if event in ("ENTRY", "EXIT") and "count" not in payload:
                                payload["count"] = 1
                            payload.pop("netOccupancy", None)

                            icon = "🟢 [ENTRY]" if event == "ENTRY" else "🔴 [EXIT]" if event == "EXIT" else "⚡ [DOOR TRIGGER]"
                            print(f"{icon} [{gate_name}] ESP32 Local Net: {occupancy} | Dist1: {d1}mm | Dist2: {d2}mm (Event: {event})")

                            data = post_with_outbox(session, args.api, payload, outbox)
                            if data and data.get("surgeTriggered"):
                                print(f"🔥 [DELTA AUTOPILOT TRIGGERED] Capacity overshoot detected from {gate_name}! Reallocating room...")

                        except json.JSONDecodeError:
                            pass
                    elif any(k in raw_line for k in ["TARGET DETECTED", "PASSAGE IN PROGRESS", "LED BLINK", "Passage registered"]):
                        print(f"⚡ [ESP32 PASSAGE REGISTERED] {raw_line} -> Forwarding to DELTA Engine Counter...")
                        post_with_outbox(session, args.api, {
                            "event": "DOOR_TRIGGER",
                            "hallId": args.hall,
                            "gateId": args.gate,
                            "gateName": gate_name,
                            "dist1": 80,
                            "dist2": 80
                        }, outbox)
                    else:
                        print(f"[ESP32 Debug]: {raw_line}")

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
