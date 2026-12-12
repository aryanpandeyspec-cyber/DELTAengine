"""
DELTA ENGINE - CCTV Room Occupancy & Density Perception Agent
Hardware: Zebronics ZEB-CRYSTAL PRO 480p USB Web Camera
Calculates % of Room Occupied vs % of Room Empty in real time.
Streams telemetry to DELTA Engine Server (http://localhost:3000/api/sensors/camera)
and alerts coordinators & volunteers when room is FULL or EMPTY.
"""

import sys
import os
import re
import time
import shutil
import subprocess
import hashlib
import statistics
from collections import deque
import random
import argparse
import requests

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
REPO_ROOT = os.path.dirname(SCRIPT_DIR)
YUNET_MODEL_PATH = os.path.join(SCRIPT_DIR, "models", "face_detection_yunet_2023mar.onnx")

def build_device_headers():
    ts = str(int(time.time() * 1000))
    nonce = f"camvis-{ts}-{random.randint(100000, 999999)}"
    key = os.environ.get("SENSOR_API_KEY") or os.environ.get("DEVICE_SECRET") or os.environ.get("DELTA_DEVICE_KEY") or "delta-sensor-device-key-2026"
    return {
        "x-device-token": key,
        "x-timestamp": ts,
        "x-nonce": nonce,
    }
import cv2
import numpy as np

DEFAULT_API_URL = "http://localhost:3000/api/sensors/camera"
DEFAULT_CAPACITY = 25  # Configurable capacity for room / demo stage
DEFAULT_HALL_ID = "hall-1"
DEFAULT_HALL_NAME = "Turing Hall"

def parse_args():
    parser = argparse.ArgumentParser(description="DELTA Engine CCTV Room Density Perception")
    parser.add_argument("--camera", type=str, default="auto", help="Camera index (0, 1, ...), 'auto' (prefers external), or 'external'")
    parser.add_argument("--camera-name", type=str, default="", help="Select camera by friendly name substring (e.g. 'HD camera', 'Logitech', 'DroidCam')")
    parser.add_argument("--source", type=str, default="", help="Explicit video source (rtsp://..., http://.../video, video file path, or camera index)")
    parser.add_argument("--prefer-external", action="store_true", help="Prefer external USB / bridge camera over built-in laptop webcam")
    parser.add_argument("--list-cameras", action="store_true", help="List detected cameras and exit")
    parser.add_argument("--camera-id", type=str, default="", help="Logical camera identifier for cross-camera path corroboration")
    parser.add_argument("--edge-zone", type=str, default="SOUTH", help="Mounting wall / doorway orientation (NORTH|SOUTH|EAST|WEST|DOOR)")
    parser.add_argument("--calibration-walk", action="store_true", help="Enable pre-event calibration walk transition matching")
    parser.add_argument("--capacity", type=int, default=DEFAULT_CAPACITY, help="Room seat capacity (default: 25)")
    parser.add_argument("--hall", type=str, default=DEFAULT_HALL_ID, help="Hall ID (default: hall-1)")
    parser.add_argument("--api", type=str, default=DEFAULT_API_URL, help="Target DELTA server endpoint")
    parser.add_argument("--demo", action="store_true", help="Force synthetic demo test mode")
    parser.add_argument("--headless", action="store_true", help="Run without OpenCV GUI window (for headless/automated verification)")
    parser.add_argument("--frames", type=int, default=0, help="Stop cleanly after processing N frames (0 = continuous)")
    parser.add_argument("--conf", type=float, default=0.60, help="Detection confidence threshold (default: 0.60)")
    return parser.parse_args()

def init_detector(score_threshold=0.60):
    """Initializes neural YuNet (OpenCV 5.0+ compatible) with safe Haar Cascade fallback."""
    detectors = {'mode': 'none', 'yunet': None, 'frontal': None, 'alt': None, 'profile': None}

    # 1. Primary: YuNet Neural Face Detector (works cleanly on OpenCV 4.8+ and 5.0+)
    if hasattr(cv2, 'FaceDetectorYN') and os.path.exists(YUNET_MODEL_PATH):
        try:
            detectors['yunet'] = cv2.FaceDetectorYN.create(
                YUNET_MODEL_PATH, "", (640, 480), float(score_threshold), 0.30, 500
            )
            detectors['mode'] = 'yunet-neural'
            return detectors
        except Exception as e:
            print(f"⚠️ YuNet initialization fallback: {e}")

    # 2. Safe Haar Cascade fallback (only when cv2.CascadeClassifier & XML files exist)
    cascade_cls = getattr(cv2, 'CascadeClassifier', None)
    cascades_dir = getattr(getattr(cv2, 'data', None), 'haarcascades', '')
    if cascade_cls is not None and cascades_dir and os.path.isdir(cascades_dir):
        def safe_load(xml_name):
            p = os.path.join(cascades_dir, xml_name)
            if os.path.exists(p):
                c = cascade_cls(p)
                if c is not None and not c.empty():
                    return c
            return None
        detectors['frontal'] = safe_load('haarcascade_frontalface_default.xml')
        detectors['alt'] = safe_load('haarcascade_frontalface_alt2.xml')
        detectors['profile'] = safe_load('haarcascade_profileface.xml')
        if any([detectors['frontal'], detectors['alt'], detectors['profile']]):
            detectors['mode'] = 'haar-cascade'
            return detectors

    # 3. Edge Fallback: MOG2 foreground person silhouette detector
    detectors['bg'] = cv2.createBackgroundSubtractorMOG2(history=300, varThreshold=32, detectShadows=True)
    detectors['mode'] = 'mog2-silhouette'
    return detectors

def compute_iou(boxA, boxB):
    xA = max(boxA[0], boxB[0])
    yA = max(boxA[1], boxB[1])
    xB = min(boxA[0] + boxA[2], boxB[0] + boxB[2])
    yB = min(boxA[1] + boxA[3], boxB[1] + boxB[3])
    inter = max(0, xB - xA) * max(0, yB - yA)
    union = (boxA[2] * boxA[3]) + (boxB[2] * boxB[3]) - inter
    return inter / float(union) if union > 0 else 0.0

def nms_boxes(boxes, scores, iou_thresh=0.30):
    if not boxes:
        return []
    idxs = sorted(range(len(scores)), key=lambda i: scores[i], reverse=True)
    keep = []
    while idxs:
        current = idxs.pop(0)
        keep.append(current)
        idxs = [i for i in idxs if compute_iou(boxes[current], boxes[i]) < iou_thresh]
    return [boxes[i] for i in keep]

def detect_heads(frame, detectors):
    """Detects faces/heads cleanly using YuNet neural inference, safe Haar fallback, or MOG2 silhouettes."""
    h_img, w_img = frame.shape[:2]
    gray = cv2.cvtColor(frame, cv2.COLOR_BGR2GRAY)
    mean_lum = float(np.mean(gray))
    # Lens covered / complete blackout or flash saturation guard
    if mean_lum < 10.0 or mean_lum > 248.0:
        return [], [], True

    mode = detectors.get('mode', 'none')
    raw_boxes = []
    scores = []

    if mode == 'yunet-neural' and detectors.get('yunet') is not None:
        det = detectors['yunet']
        det.setInputSize((w_img, h_img))
        ok, faces = det.detect(frame)
        if ok and faces is not None:
            for face in faces:
                bx, by, bw, bh = int(face[0]), int(face[1]), int(face[2]), int(face[3])
                conf = float(face[-1])
                if bw >= 16 and bh >= 16:
                    raw_boxes.append((max(0, bx), max(0, by), min(w_img - max(0, bx), bw), min(h_img - max(0, by), bh)))
                    scores.append(conf)
        return raw_boxes, scores, False

    if mode == 'haar-cascade':
        if detectors.get('frontal') is not None:
            for (x, y, w, h) in detectors['frontal'].detectMultiScale(gray, scaleFactor=1.06, minNeighbors=4, minSize=(22, 22), maxSize=(260, 260)):
                raw_boxes.append((int(x), int(y), int(w), int(h)))
                scores.append(0.85)
        if detectors.get('alt') is not None:
            for (x, y, w, h) in detectors['alt'].detectMultiScale(gray, scaleFactor=1.06, minNeighbors=4, minSize=(22, 22), maxSize=(260, 260)):
                raw_boxes.append((int(x), int(y), int(w), int(h)))
                scores.append(0.95)
        if detectors.get('profile') is not None:
            for (x, y, w, h) in detectors['profile'].detectMultiScale(gray, scaleFactor=1.08, minNeighbors=4, minSize=(24, 24), maxSize=(260, 260)):
                raw_boxes.append((int(x), int(y), int(w), int(h)))
                scores.append(0.80)
        if not raw_boxes:
            return [], [], False
        filtered = nms_boxes(raw_boxes, scores, iou_thresh=0.30)
        return [(max(0, x), max(0, y - int(w * 0.08)), w, int(w * 1.20)) for (x, y, w, h) in filtered], scores[:len(filtered)], False

    if mode == 'mog2-silhouette' and detectors.get('bg') is not None:
        fg = detectors['bg'].apply(frame)
        _, thresh = cv2.threshold(fg, 210, 255, cv2.THRESH_BINARY)
        kernel = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (5, 5))
        cleaned = cv2.morphologyEx(cv2.morphologyEx(thresh, cv2.MORPH_OPEN, kernel), cv2.MORPH_DILATE, kernel)
        contours, _ = cv2.findContours(cleaned, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
        for cnt in contours:
            area = cv2.contourArea(cnt)
            if 900 < area < (w_img * h_img * 0.65):
                x, y, w, h = cv2.boundingRect(cnt)
                raw_boxes.append((x, y, w, h))
                scores.append(0.65)
        return raw_boxes, scores, False

    return [], [], False

def compute_edge_zone(cx, cy, frame_w, frame_h, fallback="DOOR"):
    nx = cx / float(max(1, frame_w))
    ny = cy / float(max(1, frame_h))
    if nx <= 0.20:
        return "WEST"
    if nx >= 0.80:
        return "EAST"
    if ny <= 0.22:
        return "NORTH"
    if ny >= 0.78:
        return "SOUTH"
    return fallback

def extract_anonymous_signature(frame, box, session_salt="delta-local-salt"):
    """
    Computes an ephemeral, non-reversible 8-bin quantized torso appearance vector
    plus salted SHA-256 track token for offline multi-camera transition matching.
    Zero face crops or raw pixel images leave this device.
    """
    h_img, w_img = frame.shape[:2]
    x, y, w, h = [int(v) for v in box]
    # Sample region just below head bounding box (upper torso clothing region)
    ty1 = max(0, min(h_img - 2, y + int(h * 1.05)))
    ty2 = max(ty1 + 2, min(h_img, y + int(h * 2.55)))
    tx1 = max(0, x - int(w * 0.25))
    tx2 = max(tx1 + 2, min(w_img, x + w + int(w * 0.25)))
    roi = frame[ty1:ty2, tx1:tx2]
    if roi is None or roi.size == 0:
        roi = frame[max(0, y):max(2, min(h_img, y + h)), max(0, x):max(2, min(w_img, x + w))]
    if roi is None or roi.size == 0:
        return None, [0.125] * 8

    hsv = cv2.cvtColor(roi, cv2.COLOR_BGR2HSV)
    hist_h = cv2.calcHist([hsv], [0], None, [6], [0, 180]).flatten()
    hist_s = cv2.calcHist([hsv], [1], None, [2], [0, 256]).flatten()
    vec = np.concatenate([hist_h, hist_s]).astype(np.float32)
    norm = float(np.linalg.norm(vec))
    if norm > 1e-6:
        vec = vec / norm
    else:
        vec = np.full(8, 1.0 / np.sqrt(8.0), dtype=np.float32)
    quant = [round(float(v), 4) for v in vec]
    quant_bytes = ",".join(f"{int(v * 20)}" for v in quant)
    tok = "reid_" + hashlib.sha256(f"{session_salt}:{quant_bytes}".encode("utf-8")).hexdigest()[:12]
    return tok, quant

class HeadCentroidTracker:
    def __init__(self, max_lost=4):
        self.tracks = {} # track_id -> {'box': [x,y,w,h], 'lost': 0, 'seen': 1, 'token': str, 'vec': list}
        self.next_id = 1
        self.max_lost = max_lost

    def update(self, detected_boxes):
        if not detected_boxes:
            # Decay existing tracks across short blinks before releasing count cleanly to 0
            kept = {}
            for tid, track in self.tracks.items():
                track['lost'] += 1
                if track['lost'] <= self.max_lost:
                    kept[tid] = track
            self.tracks = kept
            return [t['box'] for t in self.tracks.values() if t['seen'] >= 2 and t['lost'] <= 2]

        updated = {}
        unmatched = list(range(len(detected_boxes)))

        for tid, track in list(self.tracks.items()):
            tx, ty, tw, th = track['box']
            tcx, tcy = tx + tw / 2.0, ty + th / 2.0
            best_dist = 80.0
            best_idx = -1

            for idx in unmatched:
                bx, by, bw, bh = detected_boxes[idx]
                bcx, bcy = bx + bw / 2.0, by + bh / 2.0
                dist = np.hypot(tcx - bcx, tcy - bcy)
                if dist < best_dist:
                    best_dist = dist
                    best_idx = idx

            if best_idx != -1:
                unmatched.remove(best_idx)
                bx, by, bw, bh = detected_boxes[best_idx]
                # Exponential smoothing
                nx = int(tx * 0.65 + bx * 0.35)
                ny = int(ty * 0.65 + by * 0.35)
                nw = int(tw * 0.65 + bw * 0.35)
                nh = int(th * 0.65 + bh * 0.35)
                updated[tid] = {'box': (nx, ny, nw, nh), 'lost': 0, 'seen': track['seen'] + 1}
            else:
                track['lost'] += 1
                if track['lost'] <= self.max_lost:
                    updated[tid] = track

        for idx in unmatched:
            updated[self.next_id] = {'box': detected_boxes[idx], 'lost': 0, 'seen': 1}
            self.next_id += 1

        self.tracks = updated
        return [t['box'] for t in self.tracks.values() if t['seen'] >= 2 or (t['seen'] >= 1 and len(detected_boxes) > 0 and t['lost'] == 0)]

def draw_hud(frame, people_count, capacity, occupied_pct, empty_pct, status, source_name):
    """Draws rich Neubrutalist HUD with % Occupied and % Empty metrics directly on frame."""
    h, w = frame.shape[:2]

    # Top overlay header banner
    cv2.rectangle(frame, (0, 0), (w, 85), (17, 24, 39), -1) # Dark charcoal background
    cv2.rectangle(frame, (0, 83), (w, 87), (37, 99, 235), -1) # Blue accent line

    # Title & source
    cv2.putText(frame, "DELTA ENGINE - CCTV ROOM OCCUPANCY", (16, 26),
                cv2.FONT_HERSHEY_DUPLEX, 0.72, (255, 255, 255), 2, cv2.LINE_AA)
    cv2.putText(frame, f"CAM: {source_name} (480p) | VENUE: Turing Hall", (16, 48),
                cv2.FONT_HERSHEY_SIMPLEX, 0.44, (156, 163, 175), 1, cv2.LINE_AA)

    # Status color logic
    if status == "ROOM_FULL":
        status_color = (68, 68, 239)     # Red
        status_bg = (30, 20, 180)
        badge_text = "CRITICAL: ROOM FULL (100%)"
    elif status == "NEAR_CAPACITY":
        status_color = (11, 158, 245)    # Amber/Yellow
        status_bg = (20, 100, 180)
        badge_text = f"WARNING: NEAR FULL ({occupied_pct}%)"
    elif status == "EMPTY":
        status_color = (200, 200, 200)   # Light Gray
        status_bg = (60, 60, 60)
        badge_text = "NOTICE: ROOM EMPTY (0%)"
    else:
        status_color = (129, 185, 16)    # Green
        status_bg = (20, 120, 30)
        badge_text = f"OPTIMAL: {occupied_pct}% OCCUPIED"

    # Status badge pill top-right
    badge_x = w - 260
    cv2.rectangle(frame, (badge_x, 14), (w - 16, 46), status_color, -1)
    cv2.putText(frame, badge_text, (badge_x + 10, 35),
                cv2.FONT_HERSHEY_DUPLEX, 0.42, (255, 255, 255), 1, cv2.LINE_AA)

    # Bottom HUD panel for % Occupied vs % Empty bars
    panel_y = h - 90
    cv2.rectangle(frame, (0, panel_y), (w, h), (17, 24, 39), -1)
    cv2.rectangle(frame, (0, panel_y), (w, panel_y + 3), (245, 158, 11), -1)

    # Metrics text
    cv2.putText(frame, f"HEADCOUNT: {people_count} / {capacity} PAX", (16, panel_y + 26),
                cv2.FONT_HERSHEY_DUPLEX, 0.55, (255, 255, 255), 1, cv2.LINE_AA)
    
    cv2.putText(frame, f"OCCUPIED: {occupied_pct}%", (240, panel_y + 26),
                cv2.FONT_HERSHEY_DUPLEX, 0.55, status_color, 2, cv2.LINE_AA)

    cv2.putText(frame, f"EMPTY: {empty_pct}%", (410, panel_y + 26),
                cv2.FONT_HERSHEY_DUPLEX, 0.55, (230, 200, 100), 2, cv2.LINE_AA)

    # Dual Occupancy Bar
    bar_x = 16
    bar_y = panel_y + 44
    bar_w = w - 32
    bar_h = 16

    # Empty background bar
    cv2.rectangle(frame, (bar_x, bar_y), (bar_x + bar_w, bar_y + bar_h), (55, 65, 81), -1)

    # Occupied segment
    fill_w = int(bar_w * (occupied_pct / 100.0))
    if fill_w > 0:
        cv2.rectangle(frame, (bar_x, bar_y), (bar_x + fill_w, bar_y + bar_h), status_color, -1)

    # Outer border
    cv2.rectangle(frame, (bar_x, bar_y), (bar_x + bar_w, bar_y + bar_h), (255, 255, 255), 1)

    # Hotkey hint
    cv2.putText(frame, "Hotkeys: [+] Increase Cap | [-] Decrease Cap | [T] Inject Attendee | [Q] Quit",
                (16, h - 10), cv2.FONT_HERSHEY_SIMPLEX, 0.38, (156, 163, 175), 1, cv2.LINE_AA)

    return frame

def _classify_camera_name(name):
    """Classifies camera names so external USB cameras take priority over integrated webcams."""
    lower = (name or "").lower()
    if any(k in lower for k in ("720p hd camera", "integrated", "internal", "built-in", "built in", "facetime", "front camera", "hp truevision", "ir camera")):
        return "integrated", 0
    if any(k in lower for k in ("obs", "virtual", "snap camera", "manycam")):
        return "virtual", 1
    if any(k in lower for k in ("droidcam", "iriun", "camo", "epoccam", "ndi")):
        return "bridge", 2
    if name:
        return "external", 3
    return "unknown", 1


def list_dshow_video_devices():
    """Returns Windows DirectShow video device names in enumeration order when ffmpeg is present."""
    if sys.platform != "win32":
        return []
    ffmpeg_exe = shutil.which("ffmpeg")
    if not ffmpeg_exe:
        try:
            import imageio_ffmpeg
            ffmpeg_exe = imageio_ffmpeg.get_ffmpeg_exe()
        except Exception:
            ffmpeg_exe = None
    if not ffmpeg_exe:
        return []
    try:
        proc = subprocess.run(
            [ffmpeg_exe, "-hide_banner", "-list_devices", "true", "-f", "dshow", "-i", "dummy"],
            capture_output=True, text=True, timeout=4
        )
        names = []
        in_video_section = False
        for line in (proc.stderr or "").splitlines():
            if "DirectShow video devices" in line:
                in_video_section = True
                continue
            if "DirectShow audio devices" in line:
                in_video_section = False
                continue
            # Modern ffmpeg marks each entry with "(video)"; older builds group under section header
            m = re.search(r'"([^"]+)"\s*\((video)\)', line)
            if m:
                names.append(m.group(1))
                continue
            if in_video_section and "Alternative name" not in line and not line.strip().endswith("(none)"):
                m2 = re.search(r'"([^"]+)"', line)
                if m2:
                    names.append(m2.group(1))
        return names
    except Exception:
        return []


def _probe_opencv_capture(target, api_pref=None):
    """Opens an OpenCV VideoCapture and validates it actually delivers a live frame."""
    cap = None
    try:
        cap = cv2.VideoCapture(target) if api_pref is None else cv2.VideoCapture(target, api_pref)
        if not cap or not cap.isOpened():
            if cap:
                cap.release()
            return None
        if isinstance(target, int):
            cap.set(cv2.CAP_PROP_FRAME_WIDTH, 640)
            cap.set(cv2.CAP_PROP_FRAME_HEIGHT, 480)
        for _ in range(3):
            ret, frame = cap.read()
            if ret and frame is not None and frame.size > 0:
                return cap
            time.sleep(0.03)
        cap.release()
    except Exception:
        try:
            if cap:
                cap.release()
        except Exception:
            pass
    return None


def discover_cameras(max_index=4):
    """Discovers working OpenCV cameras and matches Windows friendly names when available."""
    dshow_names = list_dshow_video_devices()
    probe_limit = max(2, min(max_index + 1, max(2, len(dshow_names) + 1)))
    api_candidates = [("DSHOW", cv2.CAP_DSHOW), ("MSMF", cv2.CAP_MSMF)] if sys.platform == "win32" else [("ANY", cv2.CAP_ANY)]

    found = []
    seen_indices = set()
    for api_name, api_flag in api_candidates:
        for idx in range(probe_limit):
            if idx in seen_indices:
                continue
            cap = _probe_opencv_capture(idx, api_flag)
            if not cap:
                continue
            seen_indices.add(idx)
            w = int(cap.get(cv2.CAP_PROP_FRAME_WIDTH) or 640)
            h = int(cap.get(cv2.CAP_PROP_FRAME_HEIGHT) or 480)
            cap.release()

            label = dshow_names[idx] if api_name == "DSHOW" and idx < len(dshow_names) else ""
            kind, priority = _classify_camera_name(label)
            if not label and idx > 0:
                kind, priority = "external", 2
            found.append({
                "index": idx,
                "apiFlag": api_flag,
                "apiName": api_name,
                "name": label or f"Camera Index {idx}",
                "kind": kind,
                "priority": priority,
                "resolution": f"{w}x{h}"
            })
    return found


def open_camera_capture(args):
    """Opens the best matching camera (explicit source, name match, external USB preference, or index)."""
    source_arg = (getattr(args, "source", "") or "").strip()
    if source_arg:
        target = int(source_arg) if source_arg.isdigit() else source_arg
        cap = _probe_opencv_capture(target, cv2.CAP_DSHOW if (isinstance(target, int) and sys.platform == "win32") else cv2.CAP_ANY)
        if not cap and isinstance(target, int) and sys.platform == "win32":
            cap = _probe_opencv_capture(target, cv2.CAP_MSMF)
        if cap:
            label = f"USB Index {target}" if isinstance(target, int) else source_arg
            return cap, label, (str(target) if isinstance(target, int) else "ip-stream"), True
        return None, source_arg, "source-unavailable", False

    name_query = (getattr(args, "camera_name", "") or "").strip().lower()
    cam_arg = str(getattr(args, "camera", "auto") or "auto").strip().lower()
    prefer_ext = bool(getattr(args, "prefer_external", False)) or cam_arg in ("auto", "external")

    # Exact integer index explicitly passed (e.g., --camera 0 or --camera 1) unless overridden by --prefer-external/--camera-name
    if cam_arg.isdigit() and not prefer_ext and not name_query:
        idx = int(cam_arg)
        apis = [(cv2.CAP_DSHOW, "DSHOW"), (cv2.CAP_MSMF, "MSMF")] if sys.platform == "win32" else [(cv2.CAP_ANY, "ANY")]
        for api_flag, api_name in apis:
            cap = _probe_opencv_capture(idx, api_flag)
            if cap:
                label = f"USB Camera Index {idx}"
                return cap, label, str(idx), (idx > 0)

    cameras = discover_cameras()
    if name_query:
        matches = [c for c in cameras if name_query in c["name"].lower()]
        cameras = matches if matches else cameras

    if not cameras:
        return None, "Unavailable", str(cam_arg), False

    if prefer_ext or name_query:
        cameras.sort(key=lambda c: (-c["priority"], c["index"]))
    else:
        cameras.sort(key=lambda c: (c["index"], -c["priority"]))

    for cand in cameras:
        cap = _probe_opencv_capture(cand["index"], cand["apiFlag"])
        if cap:
            is_ext = cand["kind"] in ("external", "bridge") or cand["index"] > 0
            return cap, f"{cand['name']} (idx {cand['index']})", str(cand["index"]), is_ext

    return None, "Unavailable", str(cam_arg), False


def run_vision_loop():
    args = parse_args()
    if getattr(args, "list_cameras", False):
        cams = discover_cameras()
        print("Detected OpenCV Cameras:")
        if not cams:
            print("  (none detected)")
        for c in cams:
            print(f"  [{c['index']}] {c['name']} | kind={c['kind']} | api={c['apiName']} | {c['resolution']}")
        return

    capacity = args.capacity
    hall_id = args.hall
    api_url = args.api
    camera_sel = args.camera

    print("=================================================================")
    print("⚡ DELTA ENGINE — CCTV ROOM OCCUPANCY PERCEPTION")
    print(f"📹 Camera Selector: {args.source or args.camera_name or camera_sel} | Mode: {args.hall}")
    detectors = init_detector(args.conf)
    print(f"🧠 Vision Engine:   {detectors['mode']} (Conf >= {args.conf:.2f})")
    print(f"🎯 Target Venue: {DEFAULT_HALL_NAME} ({hall_id}) | Capacity: {capacity} pax")
    print(f"📡 API Endpoint: {api_url}")
    print("=================================================================\n")

    tracker = HeadCentroidTracker(max_lost=4)
    count_window = deque(maxlen=5)
    session = requests.Session()

    # Try opening requested or external camera
    cap = None
    active_source_label = "Synthetic Simulation"
    active_cam_slot = str(camera_sel)
    is_external_cam = False
    use_synthetic = args.demo

    if not use_synthetic:
        cap, active_source_label, active_cam_slot, is_external_cam = open_camera_capture(args)
        if cap is None:
            print("⚠️ No physical camera found yet. Starting Synthetic Simulation Mode while monitoring for external camera hotplug...")
            use_synthetic = True
        else:
            ext_tag = "External " if is_external_cam else ""
            print(f"✅ {ext_tag}Camera initialized: {active_source_label}")

    last_post_time = 0
    POST_INTERVAL_SEC = 1.0  # Heartbeat post interval
    HOTPLUG_PROBE_INTERVAL_SEC = 4.0
    last_hotplug_probe = time.time()
    consecutive_read_failures = 0
    simulated_attendees = 0
    last_status = None
    last_posted_count = -1
    last_warn_time = 0
    frame_counter = 0

    window_name = "DELTA ENGINE - CCTV Room Perception"
    if not args.headless:
        cv2.namedWindow(window_name, cv2.WINDOW_AUTOSIZE)

    try:
        while True:
            frame_counter += 1
            now_loop = time.time()

            # Automatically attach newly plugged USB/external camera when running in standby OR on integrated laptop webcam
            auto_upgrade_external = (
                (not use_synthetic)
                and (not is_external_cam)
                and (not args.source)
                and (str(camera_sel).lower() in ("auto", "external") or bool(args.prefer_external))
            )
            if (use_synthetic or auto_upgrade_external) and (not args.demo) and (now_loop - last_hotplug_probe >= HOTPLUG_PROBE_INTERVAL_SEC):
                last_hotplug_probe = now_loop
                should_switch = use_synthetic
                if auto_upgrade_external:
                    # Lightweight name scan avoids opening existing camera indices unnecessarily
                    has_ext_dshow = any(_classify_camera_name(n)[0] in ("external", "bridge") for n in list_dshow_video_devices())
                    should_switch = has_ext_dshow
                if should_switch:
                    if cap is not None:
                        try:
                            cap.release()
                        except Exception:
                            pass
                        cap = None
                    new_cap, new_label, new_slot, new_ext = open_camera_capture(args)
                    if new_cap is not None:
                        cap = new_cap
                        active_source_label = new_label
                        active_cam_slot = new_slot
                        is_external_cam = new_ext
                        use_synthetic = False
                        consecutive_read_failures = 0
                        print(f"🔌✅ External/Physical Camera Hotplugged: {active_source_label}")

            if not use_synthetic and cap and cap.isOpened():
                ret, frame = cap.read()
                if not ret or frame is None:
                    consecutive_read_failures += 1
                    if consecutive_read_failures >= 25:
                        print(f"⚠️ Camera signal lost ({active_source_label}) — switching to standby & hotplug scan...")
                        try:
                            cap.release()
                        except Exception:
                            pass
                        cap = None
                        use_synthetic = True
                        consecutive_read_failures = 0
                        last_hotplug_probe = now_loop
                    time.sleep(0.05)
                    continue
                consecutive_read_failures = 0
                frame = cv2.resize(frame, (640, 480))
            else:
                # Generate realistic simulation backdrop
                frame = np.zeros((480, 640, 3), dtype=np.uint8)
                frame[:] = (32, 28, 25)
                for row_y in range(120, 360, 50):
                    cv2.line(frame, (40, row_y), (600, row_y), (50, 45, 40), 2)
                    for col_x in range(60, 600, 60):
                        cv2.rectangle(frame, (col_x - 15, row_y - 20), (col_x + 15, row_y + 10), (70, 60, 50), 1)

            # High-accuracy head/face detection with lens blockage defense & median smoothing
            t_inf0 = time.perf_counter()
            raw_heads, conf_scores, lens_blocked = detect_heads(frame, detectors)
            inf_ms = (time.perf_counter() - t_inf0) * 1000.0
            if lens_blocked:
                tracker = HeadCentroidTracker(max_lost=4)
                tracked_boxes = []
                count_window.clear()
                stabilized_detected = 0
            else:
                tracked_boxes = tracker.update(raw_heads)
                count_window.append(len(tracked_boxes))
                stabilized_detected = int(round(statistics.median(count_window))) if count_window else 0

            total_people = stabilized_detected + simulated_attendees

            # Calculate exact metrics (plus bounded bar %)
            exact_occupied_pct = round((total_people / capacity) * 100.0, 1) if capacity > 0 else 0.0
            occupied_pct = min(100, int(round(exact_occupied_pct)))
            empty_pct = max(0, 100 - occupied_pct)

            if occupied_pct >= 95:
                status = "ROOM_FULL"
                box_color = (68, 68, 239)
            elif occupied_pct >= 80:
                status = "NEAR_CAPACITY"
                box_color = (11, 158, 245)
            elif occupied_pct <= 10:
                status = "EMPTY"
                box_color = (200, 200, 200)
            else:
                status = "OPTIMAL"
                box_color = (129, 185, 16)

            # Draw bounding boxes (strictly head/face area only)
            for idx, (x, y, w, h) in enumerate(tracked_boxes):
                cv2.rectangle(frame, (x, y), (x + w, y + h), box_color, 2)
                # Corner reticles
                c_len = min(12, int(w * 0.25))
                cv2.line(frame, (x, y), (x + c_len, y), box_color, 3)
                cv2.line(frame, (x, y), (x, y + c_len), box_color, 3)
                cv2.line(frame, (x + w, y), (x + w - c_len, y), box_color, 3)
                cv2.line(frame, (x + w, y), (x + w, y + c_len), box_color, 3)
                cv2.line(frame, (x, y + h), (x + c_len, y + h), box_color, 3)
                cv2.line(frame, (x, y + h), (x, y + h - c_len), box_color, 3)
                cv2.line(frame, (x + w, y + h), (x + w - c_len, y + h), box_color, 3)
                cv2.line(frame, (x + w, y + h), (x + w, y + h - c_len), box_color, 3)

                cv2.putText(frame, f"HEAD #{idx+1} [INSIDE]", (x, max(14, y - 6)),
                            cv2.FONT_HERSHEY_SIMPLEX, 0.42, box_color, 1, cv2.LINE_AA)

            # Render simulated attendee avatars if any
            if simulated_attendees > 0:
                for i in range(simulated_attendees):
                    sx = 80 + (i % 8) * 65
                    sy = 140 + (i // 8) * 60
                    cv2.circle(frame, (sx, sy), 18, box_color, -1)
                    cv2.circle(frame, (sx, sy + 30), 24, box_color, -1)
                    cv2.putText(frame, f"P#{i+1}", (sx - 12, sy + 5), cv2.FONT_HERSHEY_SIMPLEX, 0.38, (0, 0, 0), 1)

            # Draw HUD
            frame = draw_hud(frame, total_people, capacity, occupied_pct, empty_pct, status, active_source_label if not use_synthetic else "Standby Simulation")

            # Display frame (when GUI enabled)
            if not args.headless:
                cv2.imshow(window_name, frame)

            # Telemetry dispatch to DELTA Engine Server immediately on change or 1s heartbeat
            now = time.time()
            count_changed = (total_people != last_posted_count)
            if (count_changed and (now - last_post_time >= 0.35)) or (now - last_post_time >= POST_INTERVAL_SEC) or (status != last_status):
                last_post_time = now
                last_status = status
                last_posted_count = total_people

                # Build ephemeral anonymous Re-ID tracklets (max 12 per tick) for camera path corroboration
                fh, fw = frame.shape[:2]
                default_edge = getattr(args, "edge_zone", "SOUTH") or "SOUTH"
                tracklets = []
                for idx, box in enumerate(tracked_boxes[:12]):
                    bx, by, bw, bh = box
                    tok, sig_vec = extract_anonymous_signature(frame, box)
                    edge_z = compute_edge_zone(bx + bw / 2.0, by + bh / 2.0, fw, fh, fallback=default_edge)
                    tracklets.append({
                        "token": tok or f"anon_{hall_id}_{idx}",
                        "signatureVec": sig_vec,
                        "edgeZone": edge_z,
                        "state": "ACTIVE",
                        "ts": int(now * 1000)
                    })

                cam_logical_id = getattr(args, "camera_id", "") or f"pc-webcam-{active_cam_slot}"
                payload = {
                    "hallId": hall_id,
                    "cameraId": cam_logical_id,
                    "edgeZone": default_edge,
                    "calibrationWalk": bool(getattr(args, "calibration_walk", False)),
                    "tracklets": tracklets,
                    "peopleDetected": total_people,
                    "capacity": capacity,
                    "occupiedPercent": occupied_pct,
                    "exactOccupiedPercent": exact_occupied_pct,
                    "emptyPercent": empty_pct,
                    "status": status,
                    "detectionEngine": detectors['mode'],
                    "inferenceMs": round(inf_ms, 2),
                    "lensBlocked": lens_blocked,
                    "timestamp": int(now * 1000),
                    "physicalCamera": (not use_synthetic),
                    "externalCamera": bool(is_external_cam and not use_synthetic),
                    "isSimulatedFrame": bool(use_synthetic),
                    "source": (f"{'External ' if is_external_cam else ''}Camera: {active_source_label}" if not use_synthetic else "Synthetic Simulation Backdrop (No Physical Camera)")
                }
                try:
                    res = session.post(api_url, json=payload, headers=build_device_headers(), timeout=1.0)
                    if res.status_code == 200:
                        icon = "🔴" if status == "ROOM_FULL" else "⚪" if status == "EMPTY" else "🟢"
                        print(f"{icon} [CCTV {detectors['mode']}] {inf_ms:.1f}ms | Occupied: {exact_occupied_pct}% | Empty: {empty_pct}% | Count: {total_people}/{capacity} | {status}")
                    elif now - last_warn_time > 5.0:
                        last_warn_time = now
                        print(f"⚠️ [CCTV POST HTTP {res.status_code}] {res.text[:100]}")
                except Exception as e:
                    if now - last_warn_time > 5.0:
                        last_warn_time = now
                        print(f"⚠️ [CCTV POST Network] {e}")

            if args.frames > 0 and frame_counter >= args.frames:
                break

            if args.headless:
                time.sleep(0.05)
                continue

            # Key handling
            key = cv2.waitKey(15) & 0xFF
            if key == ord('q') or key == 27: # 'q' or ESC
                print("\nShutting down CCTV Perception Agent...")
                break
            elif key == ord('+') or key == ord('='):
                capacity += 5
                print(f"🔼 Room Capacity increased to: {capacity}")
            elif key == ord('-') or key == ord('_'):
                if capacity > 5:
                    capacity -= 5
                    print(f"🔽 Room Capacity decreased to: {capacity}")
            elif key == ord('t') or key == ord('T'):
                simulated_attendees += 1
                print(f"👤 Added attendee: Total count = {total_people + 1}")
            elif key == ord('c') or key == ord('C'):
                simulated_attendees = 0
                tracker = HeadCentroidTracker()
                print("🧹 Cleared simulated attendees & head tracks.")

    finally:
        try:
            session.close()
        except Exception:
            pass
        if cap and cap.isOpened():
            cap.release()
        if not args.headless:
            cv2.destroyAllWindows()
        print("CCTV agent exited cleanly.")

if __name__ == "__main__":
    run_vision_loop()
