#!/usr/bin/env python3
"""
DeepStream Crop Biển Số
=======================
Dùng DeepStream pipeline (HW decode, nvinfer, NvDCF tracker) → crop biển số → lưu ảnh.
Realtime trên Jetson Orin, không delay.

Chạy:
    python3.10 deepstream_crop.py
    python3.10 deepstream_crop.py --source rtsp://admin:To%40200519@192.168.1.13:554/Streaming/Channels/102
    python3.10 deepstream_crop.py --no-display
    python3.10 deepstream_crop.py --ocr          # Thêm PaddleOCR đọc biển
    python3.10 deepstream_crop.py --event exit --camera-id CAM_EXIT_01 --source rtsp://admin:Zxc18102004%40@192.168.1.35:554/Streaming/Channels/102
    python3.10 deepstream_crop.py --source rtsp://...cam_vao... --source-exit rtsp://...cam_ra... --ocr
"""

import sys
import os
import time
import argparse
import configparser
import queue
from datetime import datetime
import threading
import requests

import gi
gi.require_version("Gst", "1.0")
from gi.repository import Gst, GLib

import pyds
import numpy as np
import cv2

# ==============================================================================
# Config
# ==============================================================================
LABELS = ["BSD", "BSV"]
DEFAULT_BACKEND_URL = "http://192.168.1.31:5000"  # IP laptop chạy backend
BACKEND_URL = os.getenv("PARKING_BACKEND_URL", DEFAULT_BACKEND_URL).rstrip("/")
DEFAULT_EVENT = os.getenv("PARKING_EVENT", "entry").strip().lower()
DEFAULT_CAMERA_ID = os.getenv("PARKING_CAMERA_ID", "")
OUTPUT_FOLDER = "plates"
MIN_CONFIDENCE = 0.3
MIN_BOX_W = 50
MIN_BOX_H = 20
BESTSHOT_BUFFER_SEC = 1.5
GLOBAL_PLATE_COOLDOWN = 300
MAX_CROPS_PER_TRACKER = 2

# Gate mode: chỉ lưu 1 ảnh best-shot khi biển rời frame
GATE_MAX_CROPS = 1
GATE_BESTSHOT_SEC = 0       # 0 = chỉ flush khi mất tracker
GATE_MISSING_FRAMES = 15    # Sau 15 frame không thấy → coi như đã đi

MUXER_BATCH_TIMEOUT_USEC = 40000
MUXER_OUTPUT_WIDTH = 1280
MUXER_OUTPUT_HEIGHT = 720

# ==============================================================================
# PaddleOCR (optional)
# ==============================================================================
try:
    from paddleocr import PaddleOCR
    HAS_PADDLE = True
except ImportError:
    HAS_PADDLE = False

# ==============================================================================
# Helpers
# ==============================================================================

def get_frame_from_buffer(gst_buffer, batch_meta, frame_meta):
    """Lấy numpy frame từ GstBuffer qua pyds (zero-copy trên Jetson)."""
    n_frame = pyds.get_nvds_buf_surface(hash(gst_buffer), frame_meta.batch_id)
    # n_frame là numpy array (HxWx4 RGBA)
    frame = np.array(n_frame, copy=True)
    frame = cv2.cvtColor(frame, cv2.COLOR_RGBA2BGR)
    return frame


class AsyncWebSender:
    """Gửi dữ liệu lên backend ở luồng nền để không block pipeline thread."""

    def __init__(self, backend_url, timeout_sec=3.0, max_queue=512):
        self.backend_url = str(backend_url or "").rstrip("/")
        self.timeout_sec = timeout_sec
        self.queue = queue.Queue(maxsize=max_queue)
        self.stop_event = threading.Event()
        self.worker = threading.Thread(target=self._run, daemon=True)
        self.worker.start()

    def submit(self, endpoint_path, payload, image_path, source_id, event_name, plate_text):
        item = {
            "endpoint_path": endpoint_path,
            "payload": payload,
            "image_path": image_path,
            "source_id": source_id,
            "event_name": event_name,
            "plate_text": plate_text,
        }
        try:
            self.queue.put_nowait(item)
            return True
        except queue.Full:
            print(f"  [WEB][S{source_id}] DROP queue full '{plate_text}'")
            return False

    def _run(self):
        while not self.stop_event.is_set() or not self.queue.empty():
            try:
                item = self.queue.get(timeout=0.2)
            except queue.Empty:
                continue

            sid = item["source_id"]
            event_name = item["event_name"]
            plate_text = item["plate_text"]

            try:
                import base64

                with open(item["image_path"], "rb") as img_f:
                    img_b64 = base64.b64encode(img_f.read()).decode("utf-8")

                body = dict(item["payload"])
                body["image_base64"] = img_b64

                resp = requests.post(
                    f"{self.backend_url}{item['endpoint_path']}",
                    json=body,
                    timeout=self.timeout_sec,
                )
                if 200 <= resp.status_code < 300:
                    print(f"  [WEB][S{sid}] {event_name.upper()} -> {resp.status_code} '{plate_text}'")
                else:
                    detail = ""
                    try:
                        j = resp.json()
                        if isinstance(j, dict):
                            detail = j.get("error") or j.get("message") or ""
                    except Exception:
                        detail = (resp.text or "").strip()[:180]
                    print(
                        f"  [WEB][S{sid}] {event_name.upper()} -> {resp.status_code} '{plate_text}'"
                        + (f" | {detail}" if detail else "")
                    )
            except Exception as e:
                print(f"  [WEB][S{sid}] Failed '{plate_text}': {e}")
            finally:
                self.queue.task_done()

    def stop(self):
        self.stop_event.set()
        self.worker.join(timeout=3)


class PlateOCRSimple:
    """PaddleOCR wrapper đơn giản."""
    def __init__(self, use_gpu=True):
        if not HAS_PADDLE:
            self.ocr = None
            return
        print("[OCR] Initializing PaddleOCR...")
        self.ocr = PaddleOCR(use_angle_cls=True, lang="en",
                              use_gpu=use_gpu, show_log=False)
        print("[OCR] Ready.")

    def read(self, img):
        if self.ocr is None:
            return "", 0
        try:
            result = self.ocr.ocr(img, cls=True)
        except Exception:
            return "", 0
        if not result or not result[0]:
            return "", 0
        texts, total_conf = [], 0
        for line in result[0]:
            texts.append(line[1][0])
            total_conf += line[1][1]
        raw = " ".join(texts)
        avg_conf = total_conf / len(result[0])
        return raw, avg_conf


# ==============================================================================
# OSD Probe — nơi crop biển số
# ==============================================================================
def make_osd_probe(output_dir, min_conf, min_w, min_h,
                   bestshot_sec, cooldown_sec, max_per_tracker,
                   ocr_engine=None, no_display=False, gate_mode=False,
                   event="entry", camera_id="CAM_ENTRY_01",
                   event_by_source=None, camera_id_by_source=None,
                   web_sender=None):
    """Tạo probe function gắn vào OSD sink pad."""

    if event_by_source is None:
        event_by_source = {0: event}
    if camera_id_by_source is None:
        camera_id_by_source = {0: camera_id}

    event_by_source = {
        int(k): ("exit" if str(v).strip().lower() == "exit" else "entry")
        for k, v in event_by_source.items()
    }
    camera_id_by_source = {int(k): str(v).strip() for k, v in camera_id_by_source.items()}

    default_event = event_by_source.get(0, "entry")
    default_camera_id = camera_id_by_source.get(0, camera_id)

    def event_for_source(source_id):
        return event_by_source.get(source_id, default_event)

    def camera_for_source(source_id):
        return camera_id_by_source.get(source_id, default_camera_id)

    bestshot_buffer = {}   # tid → {crop, conf, label, t_start, last_seen_frame}
    plate_seen = {}
    tracker_saved = {}
    frame_count = [0]
    total_crops = [0]
    fps_start = [time.time()]
    missing_frames = {}    # tid → số frame liên tiếp không thấy

    def osd_sink_pad_buffer_probe(pad, info, u_data):
        gst_buffer = info.get_buffer()
        if not gst_buffer:
            return Gst.PadProbeReturn.OK

        batch_meta = pyds.gst_buffer_get_nvds_batch_meta(hash(gst_buffer))
        l_frame = batch_meta.frame_meta_list

        while l_frame is not None:
            try:
                frame_meta = pyds.NvDsFrameMeta.cast(l_frame.data)
            except StopIteration:
                break

            source_id = int(frame_meta.source_id)
            frame_count[0] += 1
            now = time.time()

            # Lấy frame (chỉ khi cần crop)
            frame = None
            need_frame = False

            l_obj = frame_meta.obj_meta_list
            detections = []

            while l_obj is not None:
                try:
                    obj_meta = pyds.NvDsObjectMeta.cast(l_obj.data)
                except StopIteration:
                    break

                conf = obj_meta.confidence
                class_id = obj_meta.class_id
                tracker_id = obj_meta.object_id

                rect = obj_meta.rect_params
                x1 = int(rect.left)
                y1 = int(rect.top)
                w = int(rect.width)
                h = int(rect.height)
                x2 = x1 + w
                y2 = y1 + h

                if conf >= min_conf and w >= min_w and h >= min_h:
                    label = LABELS[class_id] if class_id < len(LABELS) else f"cls{class_id}"
                    detections.append({
                        "sid": source_id,
                        "x1": x1, "y1": y1, "x2": x2, "y2": y2,
                        "conf": conf, "class_id": class_id,
                        "label": label, "tid": tracker_id
                    })
                    need_frame = True

                try:
                    l_obj = l_obj.next
                except StopIteration:
                    break

            # Lấy frame nếu cần crop
            if need_frame and frame is None:
                try:
                    frame = get_frame_from_buffer(gst_buffer, batch_meta, frame_meta)
                except Exception as e:
                    print(f"[WARN] Cannot get frame: {e}")
                    frame = None

            # Best-shot buffer
            if frame is not None:
                for det in detections:
                    sid = det["sid"]
                    tid = det["tid"]
                    key = (sid, tid)
                    conf = det["conf"]
                    label = det["label"]

                    if tracker_saved.get(key, 0) >= max_per_tracker:
                        continue

                    x1 = max(0, det["x1"])
                    y1 = max(0, det["y1"])
                    x2 = min(frame.shape[1], det["x2"])
                    y2 = min(frame.shape[0], det["y2"])

                    crop = frame[y1:y2, x1:x2]
                    if crop.size == 0:
                        continue

                    if key not in bestshot_buffer:
                        bestshot_buffer[key] = {
                            "crop": crop.copy(), "conf": conf,
                            "label": label, "t_start": now
                        }
                    elif conf > bestshot_buffer[key]["conf"]:
                        bestshot_buffer[key].update({
                            "crop": crop.copy(), "conf": conf,
                            "label": label
                        })

            # Flush buffer
            active_keys = {(d["sid"], d["tid"]) for d in detections}
            flush_ids = []

            if gate_mode:
                # Gate mode: chỉ flush khi tracker biến mất đủ lâu
                for key in list(bestshot_buffer.keys()):
                    if key in active_keys:
                        missing_frames[key] = 0  # reset
                    else:
                        missing_frames[key] = missing_frames.get(key, 0) + 1
                        if missing_frames[key] >= GATE_MISSING_FRAMES:
                            flush_ids.append(key)
            else:
                # Normal mode: flush theo thời gian + khi mất tracker
                for key, buf in bestshot_buffer.items():
                    if now - buf["t_start"] >= bestshot_sec:
                        flush_ids.append(key)
                for key in list(bestshot_buffer.keys()):
                    if key not in active_keys and key not in flush_ids:
                        flush_ids.append(key)

            for key in flush_ids:
                sid, tid = key
                buf = bestshot_buffer.pop(key, None)
                missing_frames.pop(key, None)
                if buf is None:
                    continue

                crop = buf["crop"]
                conf = buf["conf"]
                label = buf["label"]
                current_event = event_for_source(sid)
                endpoint_path = "/api/ai/vehicle-exit" if current_event == "exit" else "/api/ai/vehicle-entry"
                current_camera_id = camera_for_source(sid)

                ts = datetime.now().strftime("%Y%m%d_%H%M%S")
                fname = f"plate_{ts}_src{sid}_id{tid}_{label}_{conf:.2f}.jpg"
                fpath = os.path.join(output_dir, fname)
                cv2.imwrite(fpath, crop)
                total_crops[0] += 1
                tracker_saved[key] = tracker_saved.get(key, 0) + 1

                # OCR (nếu có)
                if ocr_engine:
                    text, ocr_conf = ocr_engine.read(crop)
                    if text:
                        txt_path = os.path.splitext(fpath)[0] + ".txt"
                        with open(txt_path, "w") as f:
                            f.write(f"plate: {text}\n")
                            f.write(f"ocr_conf: {ocr_conf:.4f}\n")
                            f.write(f"det_conf: {conf:.4f}\n")
                            f.write(f"class: {label}\n")
                            f.write(f"tracker_id: {tid}\n")
                            f.write(f"timestamp: {datetime.now().isoformat()}\n")
                        print(f"  [OK] {text} ({ocr_conf:.0%}) {label} conf={conf:.2f}")
                        # Gửi thẳng lên backend — backend lo validate
                        cooldown_key = f"{sid}:{current_event}:{text}"
                        if cooldown_key not in plate_seen or (now - plate_seen[cooldown_key]) >= cooldown_sec:
                            plate_seen[cooldown_key] = now
                            payload = {
                                "license_plate": text,
                                "vehicle_type": "car",
                                "camera_id": current_camera_id,
                                "timestamp": datetime.now().astimezone().isoformat(),
                                "det_confidence": conf,
                                "ocr_confidence": ocr_conf,
                            }
                            if web_sender is not None:
                                web_sender.submit(
                                    endpoint_path=endpoint_path,
                                    payload=payload,
                                    image_path=fpath,
                                    source_id=sid,
                                    event_name=current_event,
                                    plate_text=text,
                                )
                            else:
                                try:
                                    import base64
                                    with open(fpath, 'rb') as img_f:
                                        img_b64 = base64.b64encode(img_f.read()).decode('utf-8')
                                    payload["image_base64"] = img_b64
                                    resp = requests.post(
                                        f"{BACKEND_URL}{endpoint_path}",
                                        json=payload, timeout=3
                                    )
                                    print(f"  [WEB][S{sid}] {current_event.upper()} -> {resp.status_code} '{text}'")
                                except Exception as e:
                                    print(f"  [WEB][S{sid}] Failed '{text}': {e}")
                        else:
                            remaining = cooldown_sec - (now - plate_seen[cooldown_key])
                            print(f"  [WEB][S{sid}] Skip '{text}' cooldown {remaining:.0f}s")
                    else:
                        print(f"  [CROP] {fname} (no OCR text)")
                else:
                    print(f"  [CROP] {fname}")

            # Dọn dẹp
            if frame_count[0] % 1000 == 0:
                dead = [k for k in tracker_saved
                    if k not in active_keys and k not in bestshot_buffer]
                for k in dead:
                    del tracker_saved[k]

            # FPS log
            if frame_count[0] % 300 == 0:
                elapsed = time.time() - fps_start[0]
                fps = frame_count[0] / elapsed if elapsed > 0 else 0
                print(f"[INFO] Frame {frame_count[0]} | FPS: {fps:.1f} | Crops: {total_crops[0]}")

            try:
                l_frame = l_frame.next
            except StopIteration:
                break

        return Gst.PadProbeReturn.OK

    return osd_sink_pad_buffer_probe


# ==============================================================================
# Build DeepStream Pipeline
# ==============================================================================
def build_pipeline(source_uris, config_infer, engine_path,
                   tracker_ll_lib, tracker_config,
                   output_dir, min_conf, min_w, min_h,
                   bestshot_sec, cooldown_sec, max_per_tracker,
                   ocr_engine=None, no_display=False, **kwargs):
    """Build GStreamer pipeline: multi-source → mux → infer → tracker → osd → (tiler) → sink"""

    Gst.init(None)
    pipeline = Gst.Pipeline()
    if not pipeline:
        sys.exit("[ERROR] Cannot create pipeline")

    if isinstance(source_uris, str):
        source_uris = [source_uris]
    source_uris = [u for u in source_uris if u]
    if not source_uris:
        sys.exit("[ERROR] No source URIs provided")

    num_sources = len(source_uris)

    # ---- Sources ----
    sources = []
    for idx, uri in enumerate(source_uris):
        src = Gst.ElementFactory.make("uridecodebin", f"uri-decode-bin-{idx}")
        if not src:
            sys.exit(f"[ERROR] Cannot create source {idx}")
        src.set_property("uri", uri)
        sources.append(src)
        pipeline.add(src)

    # ---- Streammux ----
    streammux = Gst.ElementFactory.make("nvstreammux", "stream-muxer")
    streammux.set_property("batch-size", num_sources)
    streammux.set_property("width", MUXER_OUTPUT_WIDTH)
    streammux.set_property("height", MUXER_OUTPUT_HEIGHT)
    streammux.set_property("batched-push-timeout", MUXER_BATCH_TIMEOUT_USEC)
    streammux.set_property("live-source", 1)

    # ---- nvinfer (YOLOv8) ----
    pgie = Gst.ElementFactory.make("nvinfer", "primary-inference")
    pgie.set_property("config-file-path", config_infer)
    if engine_path and os.path.exists(engine_path):
        pgie.set_property("model-engine-file", engine_path)

    # ---- Tracker ----
    tracker = Gst.ElementFactory.make("nvtracker", "tracker")
    tracker.set_property("tracker-width", 640)
    tracker.set_property("tracker-height", 480)
    tracker.set_property("ll-lib-file", tracker_ll_lib)
    tracker.set_property("ll-config-file", tracker_config)

    # ---- Video convert + RGBA caps + OSD ----
    nvvidconv = Gst.ElementFactory.make("nvvideoconvert", "convertor")
    # Capsfilter ép output RGBA để get_nvds_buf_surface() hoạt động
    capsfilter = Gst.ElementFactory.make("capsfilter", "caps-filter")
    caps = Gst.Caps.from_string("video/x-raw(memory:NVMM), format=RGBA")
    capsfilter.set_property("caps", caps)
    nvosd = Gst.ElementFactory.make("nvdsosd", "onscreendisplay")
    nvosd.set_property("process-mode", 1)  # GPU

    # ---- Tiler (for multi-cam display) ----
    use_tiler = (num_sources > 1) and (not no_display)
    tiler = None
    if use_tiler:
        tiler = Gst.ElementFactory.make("nvmultistreamtiler", "nv-tiler")
        rows = 1 if num_sources <= 2 else 2
        cols = 2 if num_sources >= 2 else 1
        tiler.set_property("rows", rows)
        tiler.set_property("columns", cols)
        tiler.set_property("width", MUXER_OUTPUT_WIDTH)
        tiler.set_property("height", MUXER_OUTPUT_HEIGHT)

    # ---- Sink ----
    if no_display:
        sink = Gst.ElementFactory.make("fakesink", "fakesink")
    else:
        # Thử nv3dsink (Jetson) → fallback nveglglessink → ximagesink
        sink = Gst.ElementFactory.make("nv3dsink", "nv3d-sink")
        if not sink:
            sink = Gst.ElementFactory.make("nveglglessink", "nvvideo-renderer")
        if not sink:
            # Cần thêm videoconvert cho ximagesink
            sink = Gst.ElementFactory.make("xvimagesink", "xv-sink")
    sink.set_property("sync", 0)  # Không sync → realtime

    # ---- Add to pipeline ----
    elems = [streammux, pgie, tracker, nvvidconv, capsfilter, nvosd]
    if use_tiler:
        elems.append(tiler)
    elems.append(sink)

    for el in elems:
        if not el:
            sys.exit(f"[ERROR] Cannot create element")
        pipeline.add(el)

    # ---- Link ----
    # streammux → pgie → tracker → nvvidconv → capsfilter → nvosd → (tiler) → sink
    streammux.link(pgie)
    pgie.link(tracker)
    tracker.link(nvvidconv)
    nvvidconv.link(capsfilter)
    capsfilter.link(nvosd)
    if use_tiler:
        nvosd.link(tiler)
        tiler.link(sink)
    else:
        nvosd.link(sink)

    # ---- uridecodebin pad-added callback per source ----
    def decodebin_newpad(decodebin, pad, src_index):
        caps = pad.get_current_caps()
        if not caps:
            return
        struct = caps.get_structure(0)
        name = struct.get_name()
        if name.startswith("video/"):
            sinkpad = streammux.request_pad_simple(f"sink_{src_index}")
            if sinkpad and not sinkpad.is_linked():
                pad.link(sinkpad)
                print(f"[PIPELINE] Source {src_index} linked: {name}")

    for idx, src in enumerate(sources):
        src.connect("pad-added", decodebin_newpad, idx)

    # ---- Probe trên OSD sink pad ----
    osdsinkpad = nvosd.get_static_pad("sink")
    probe_fn = make_osd_probe(
        output_dir, min_conf, min_w, min_h,
        bestshot_sec, cooldown_sec, max_per_tracker,
        ocr_engine=ocr_engine, no_display=no_display,
        gate_mode=kwargs.get("gate_mode", False),
        event=kwargs.get("event", "entry"),
        camera_id=kwargs.get("camera_id", "CAM_ENTRY_01"),
        event_by_source=kwargs.get("event_by_source"),
        camera_id_by_source=kwargs.get("camera_id_by_source"),
        web_sender=kwargs.get("web_sender"),
    )
    osdsinkpad.add_probe(Gst.PadProbeType.BUFFER, probe_fn, 0)

    return pipeline


# ==============================================================================
# Main
# ==============================================================================
def parse_app_config(config_path):
    if not os.path.exists(config_path):
        return {}
    cfg = configparser.RawConfigParser()
    cfg.read(config_path)
    s = {}
    if cfg.has_section("source0"):
        s["uri"] = cfg.get("source0", "uri", fallback="")
    if cfg.has_section("primary-gie"):
        s["config_infer"] = cfg.get("primary-gie", "config-file", fallback="")
        s["engine"] = cfg.get("primary-gie", "model-engine-file", fallback="")
    if cfg.has_section("tracker"):
        s["tracker_lib"] = cfg.get("tracker", "ll-lib-file", fallback="")
        s["tracker_config"] = cfg.get("tracker", "ll-config-file", fallback="")
    if cfg.has_section("img-save"):
        s["output_folder"] = cfg.get("img-save", "output-folder-path", fallback="plates")
        s["min_conf"] = cfg.getfloat("img-save", "min-confidence", fallback=0.3)
        s["min_w"] = cfg.getint("img-save", "min-box-width", fallback=50)
        s["min_h"] = cfg.getint("img-save", "min-box-height", fallback=20)
    return s


def main():
    global BACKEND_URL

    parser = argparse.ArgumentParser(description="DeepStream Crop Biển Số")
    parser.add_argument("-c", "--config", default="deepstream_app_config.txt")
    parser.add_argument("--source", default=None, help="RTSP URI (override config)")
    parser.add_argument("--source-exit", default=None, help="RTSP URI camera ra (source 2)")
    parser.add_argument(
        "--backend",
        default=os.getenv("PARKING_BACKEND_URL", DEFAULT_BACKEND_URL),
        help="Backend base URL (ví dụ: http://192.168.1.31:5000)",
    )
    parser.add_argument(
        "--event",
        choices=["entry", "exit"],
        default=DEFAULT_EVENT if DEFAULT_EVENT in ("entry", "exit") else "entry",
        help="Loại sự kiện gửi backend: entry (xe vào) hoặc exit (xe ra)",
    )
    parser.add_argument(
        "--camera-id",
        default=DEFAULT_CAMERA_ID,
        help="ID camera gửi về backend (vd: CAM_ENTRY_01 / CAM_EXIT_01)",
    )
    parser.add_argument(
        "--camera-id-exit",
        default=os.getenv("PARKING_CAMERA_ID_EXIT", "CAM_EXIT_01"),
        help="ID camera ra khi dùng --source-exit",
    )
    parser.add_argument("--no-display", action="store_true")
    parser.add_argument("--ocr", action="store_true", help="Thêm PaddleOCR đọc biển")
    parser.add_argument("--cpu-ocr", action="store_true", help="OCR trên CPU")
    parser.add_argument("--gate-mode", action="store_true", help="Gate mode (buffer ngắn)")
    args = parser.parse_args()

    script_dir = os.path.dirname(os.path.abspath(__file__))
    os.chdir(script_dir)

    cfg = parse_app_config(args.config)

    source = args.source or cfg.get("uri", "")
    if not source:
        sys.exit("[ERROR] Không có source! Dùng --source rtsp://...")

    source_exit = (args.source_exit or "").strip()
    has_source_exit = bool(source_exit)

    config_infer = cfg.get("config_infer", "config_infer_primary_yoloV8.txt")
    engine_path = cfg.get("engine", "best.engine")
    tracker_lib = cfg.get("tracker_lib",
        "/opt/nvidia/deepstream/deepstream-7.1/lib/libnvds_nvmultiobjecttracker.so")
    tracker_config = cfg.get("tracker_config",
        "/opt/nvidia/deepstream/deepstream-7.1/samples/configs/deepstream-app/config_tracker_NvDCF_perf.yml")
    output_dir = cfg.get("output_folder", OUTPUT_FOLDER)
    min_conf = cfg.get("min_conf", MIN_CONFIDENCE)
    min_w = cfg.get("min_w", MIN_BOX_W)
    min_h = cfg.get("min_h", MIN_BOX_H)
    BACKEND_URL = str(args.backend or DEFAULT_BACKEND_URL).rstrip("/")
    event = (args.event or "entry").strip().lower()
    camera_id = (args.camera_id or "").strip() or ("CAM_EXIT_01" if event == "exit" else "CAM_ENTRY_01")
    camera_id_exit = (args.camera_id_exit or "").strip() or "CAM_EXIT_01"

    source_uris = [source]
    event_by_source = {0: event}
    camera_id_by_source = {0: camera_id}

    # Khi có source-exit => chạy 2 camera chung 1 process
    if source_exit:
        source_uris.append(source_exit)
        event_by_source[1] = "exit"
        camera_id_by_source[1] = camera_id_exit

    if args.gate_mode:
        bestshot_sec = GATE_BESTSHOT_SEC
        cooldown_sec = 60
        max_per_tracker = GATE_MAX_CROPS
    else:
        bestshot_sec = BESTSHOT_BUFFER_SEC
        cooldown_sec = GLOBAL_PLATE_COOLDOWN
        max_per_tracker = MAX_CROPS_PER_TRACKER

    os.makedirs(output_dir, exist_ok=True)

    # Resolve paths
    if not os.path.isabs(config_infer):
        config_infer = os.path.join(script_dir, config_infer)
    if not os.path.isabs(engine_path):
        engine_path = os.path.join(script_dir, engine_path)

    print("=" * 60)
    print("  DeepStream Crop Biển Số (HW Decode + NvDCF Tracker)")
    print("=" * 60)
    print(f"  Source     : {source}")
    if source_exit:
        print(f"  Source Exit: {source_exit}")
    print(f"  Engine     : {engine_path}")
    print(f"  Infer cfg  : {config_infer}")
    print(f"  Output     : {output_dir}")
    print(f"  Min conf   : {min_conf}")
    print(f"  Gate mode  : {'ON' if args.gate_mode else 'OFF'}")
    print(f"  Buffer     : {bestshot_sec}s")
    print(f"  OCR        : {'ON' if args.ocr else 'OFF'}")
    print(f"  Event      : {event.upper()}")
    print(f"  Camera ID  : {camera_id}")
    if source_exit:
        print(f"  Event S1   : EXIT")
        print(f"  Camera S1  : {camera_id_exit}")
        print(f"  Display    : {'OFF' if args.no_display else 'ON (TILED 2 CAM)'}")
    else:
        print(f"  Display    : {'OFF' if args.no_display else 'ON'}")
    print(f"  Backend    : {BACKEND_URL}{'/api/ai/vehicle-exit' if event == 'exit' else '/api/ai/vehicle-entry'}")
    print("=" * 60)

    # OCR
    ocr_engine = None
    if args.ocr and HAS_PADDLE:
        ocr_engine = PlateOCRSimple(use_gpu=not args.cpu_ocr)
    elif args.ocr:
        print("[WARN] PaddleOCR not installed, OCR disabled")

    web_sender = AsyncWebSender(BACKEND_URL, timeout_sec=3.0, max_queue=512)

    # Build pipeline
    pipeline = build_pipeline(
        source_uris=source_uris,
        config_infer=config_infer,
        engine_path=engine_path,
        tracker_ll_lib=tracker_lib,
        tracker_config=tracker_config,
        output_dir=output_dir,
        min_conf=min_conf,
        min_w=min_w,
        min_h=min_h,
        bestshot_sec=bestshot_sec,
        cooldown_sec=cooldown_sec,
        max_per_tracker=max_per_tracker,
        ocr_engine=ocr_engine,
        no_display=args.no_display,
        gate_mode=args.gate_mode,
        event=event,
        camera_id=camera_id,
        event_by_source=event_by_source,
        camera_id_by_source=camera_id_by_source,
        web_sender=web_sender,
    )

    # Run
    print("[INFO] Starting pipeline...")
    pipeline.set_state(Gst.State.PLAYING)

    loop = GLib.MainLoop()

    bus = pipeline.get_bus()
    bus.add_signal_watch()

    def bus_call(bus, message, loop):
        t = message.type
        if t == Gst.MessageType.EOS:
            print("[INFO] End of stream")
            loop.quit()
        elif t == Gst.MessageType.ERROR:
            err, debug = message.parse_error()
            err_msg = str(err)
            dbg_msg = str(debug or "")
            if has_source_exit and "uri-decode-bin-1" in dbg_msg:
                print(f"[WARN] Secondary source error, continue with primary: {err}: {debug}")
                return True
            print(f"[ERROR] {err}: {debug}")
            loop.quit()
        elif t == Gst.MessageType.WARNING:
            err, debug = message.parse_warning()
            print(f"[WARN] {err}: {debug}")
        return True

    bus.connect("message", bus_call, loop)

    print("[INFO] Running... Ctrl+C to stop")
    try:
        loop.run()
    except KeyboardInterrupt:
        print("\n[INFO] Stopped by Ctrl+C")

    pipeline.set_state(Gst.State.NULL)
    web_sender.stop()
    print(f"[INFO] Output: {os.path.abspath(output_dir)}/")


if __name__ == "__main__":
    main()
