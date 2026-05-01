#!/usr/bin/env python3
"""
DeepStream Crop Biển Số - 2 Model (Vehicle + Plate)
===================================================
Pipeline 2-stage: PGIE detect xe → SGIE detect biển số.
Sử dụng bouding box matching để gắn Tracker ID của xe cho biển số (khắc phục lỗi mất ID trên Jetson).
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
PLATE_LABELS = ["BSD", "BSV"]
# COCO class IDs -> backend vehicle_type string
# Class IDs: 2=car, 3=motorcycle, 5=bus, 7=truck
VEHICLE_CLASSES = {2: "car", 3: "motorcycle", 5: "bus", 7: "truck"}

# SGIE chỉ detect trên class IDs: 2,3,5,7 (car, motorcycle, bus, truck)
# Xe đạp (class 1) đã bỏ, không detect nữa

DEFAULT_BACKEND_URL = "http://192.168.1.9:5000"
BACKEND_URL = os.getenv("PARKING_BACKEND_URL", DEFAULT_BACKEND_URL).rstrip("/")
DEFAULT_EVENT = os.getenv("PARKING_EVENT", "entry").strip().lower()
DEFAULT_CAMERA_ID = os.getenv("PARKING_CAMERA_ID", "")
OUTPUT_FOLDER = "plates"
MIN_CONFIDENCE = 0.3
MIN_BOX_W = 40
MIN_BOX_H = 15
BESTSHOT_BUFFER_SEC = 1.5
GLOBAL_PLATE_COOLDOWN = 300
MAX_CROPS_PER_TRACKER = 2

# Gate mode: chỉ lưu 1 ảnh best-shot khi biển rời frame
GATE_MAX_CROPS = 1
GATE_BESTSHOT_SEC = 0
GATE_MISSING_FRAMES = 15

MUXER_BATCH_TIMEOUT_USEC = 40000
MUXER_OUTPUT_WIDTH = 1280
MUXER_OUTPUT_HEIGHT = 720

# ==============================================================================
# PaddleOCR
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
    n_frame = pyds.get_nvds_buf_surface(hash(gst_buffer), frame_meta.batch_id)
    frame = np.array(n_frame, copy=True)
    return cv2.cvtColor(frame, cv2.COLOR_RGBA2BGR)


class AsyncWebSender:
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
        import base64
        while not self.stop_event.is_set() or not self.queue.empty():
            try:
                item = self.queue.get(timeout=0.2)
            except queue.Empty:
                continue

            sid = item["source_id"]
            event_name = item["event_name"]
            plate_text = item["plate_text"]

            try:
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
                        detail = j.get("error") or j.get("message") or ""
                    except:
                        detail = (resp.text or "").strip()[:180]
                    print(f"  [WEB][S{sid}] {event_name.upper()} -> {resp.status_code} '{plate_text}' | {detail}")
            except Exception as e:
                # Chỉ in thông báo lỗi kết nối ngắn gọn để tránh rác Terminal
                err_str = str(e)
                if "Max retries exceeded" in err_str:
                    print(f"  [WEB][S{sid}] Lỗi mạng: Không kết nối được tới {self.backend_url} (Timeout/Offline)")
                else:
                    print(f"  [WEB][S{sid}] Lỗi gửi API '{plate_text}': {err_str[:100]}")
            finally:
                self.queue.task_done()

    def stop(self):
        self.stop_event.set()
        self.worker.join(timeout=3)


class PlateOCRSimple:
    def __init__(self, use_gpu=True):
        if not HAS_PADDLE:
            self.ocr = None
            return
        print("[OCR] Initializing PaddleOCR...")
        self.ocr = PaddleOCR(use_angle_cls=True, lang="en", use_gpu=use_gpu, show_log=False)
        print("[OCR] Ready.")

    def read(self, img):
        if self.ocr is None:
            return "", 0
        try:
            result = self.ocr.ocr(img, cls=True)
        except:
            return "", 0
        if not result or not result[0]:
            return "", 0
            
        texts, total_conf = [], 0
        for line in result[0]:
            texts.append(line[1][0])
            total_conf += line[1][1]
            
        raw_text = " ".join(texts)
        avg_conf = total_conf / len(result[0])
        
        # Hậu xử lý format biển số: [Tỉnh][Chữ][Số] [3 số].[2 số]
        import re
        raw_clean = re.sub(r'[^A-Z0-9]', '', raw_text.upper())
        
        # 1. Sửa lỗi OCR hay gặp (Ký tự thứ 3 phải là CHỮ, 2 ký tự đầu phải là SỐ)
        chars = list(raw_clean)
        digit_to_char = {'0': 'D', '1': 'I', '2': 'Z', '3': 'B', '4': 'A', '5': 'S', '6': 'G', '7': 'T', '8': 'B'}
        char_to_digit = {'O': '0', 'D': '0', 'I': '1', 'Z': '2', 'B': '8', 'S': '5', 'G': '6', 'T': '7'}
        
        if len(chars) >= 7:
            if chars[0] in char_to_digit: chars[0] = char_to_digit[chars[0]]
            if chars[1] in char_to_digit: chars[1] = char_to_digit[chars[1]]
            if chars[2] in digit_to_char: chars[2] = digit_to_char[chars[2]]
            
        raw_clean = "".join(chars)
        formatted_text = raw_clean
        
        # Biển 5 số chuẩn (VD: 30A12345, 29C112345)
        m5 = re.match(r'^([0-9]{2}[A-Z]{1,2}[0-9]?)([0-9]{5})$', raw_clean)
        if m5:
            formatted_text = f"{m5.group(1)} {m5.group(2)[:3]}.{m5.group(2)[3:]}"
        else:
            # Biển 4 số chuẩn (VD: 30A1234)
            m4 = re.match(r'^([0-9]{2}[A-Z]{1,2}[0-9]?)([0-9]{4})$', raw_clean)
            if m4:
                formatted_text = f"{m4.group(1)} {m4.group(2)}"
            else:
                # Fallback khi OCR nhận sai chữ/số bị thiếu ký tự
                if len(raw_clean) >= 8:
                    formatted_text = f"{raw_clean[:-5]} {raw_clean[-5:-2]}.{raw_clean[-2:]}"
                elif len(raw_clean) == 7:
                    formatted_text = f"{raw_clean[:-4]} {raw_clean[-4:]}"
                elif len(raw_clean) > 0:
                    formatted_text = raw_clean
                else:
                    formatted_text = raw_text

        return formatted_text, avg_conf


# ==============================================================================
# Core logic: Spatial Matching (Xe chứa Biển)
# ==============================================================================
def make_osd_probe(output_dir, min_conf, min_w, min_h,
                   bestshot_sec, cooldown_sec, max_per_tracker,
                   ocr_engine=None, no_display=False, gate_mode=False,
                   event="entry", camera_id="CAM_ENTRY_01",
                   event_by_source=None, camera_id_by_source=None, web_sender=None):

    if event_by_source is None: event_by_source = {0: event}
    if camera_id_by_source is None: camera_id_by_source = {0: camera_id}

    event_by_source = {int(k): ("exit" if str(v).strip().lower() == "exit" else "entry") for k, v in event_by_source.items()}
    camera_id_by_source = {int(k): str(v).strip() for k, v in camera_id_by_source.items()}
    default_event = event_by_source.get(0, "entry")
    default_camera_id = camera_id_by_source.get(0, camera_id)

    def event_for_source(sid): return event_by_source.get(sid, default_event)
    def camera_for_source(sid): return camera_id_by_source.get(sid, default_camera_id)

    bestshot_buffer = {}   # key: (sid, tid)
    plate_seen = {}
    tracker_saved = {}
    frame_count = [0]
    total_crops = [0]
    fps_start = [time.time()]
    missing_frames = {}

    def get_center(box):
        return box["x1"] + (box["x2"] - box["x1"])/2, box["y1"] + (box["y2"] - box["y1"])/2

    def osd_sink_pad_buffer_probe(pad, info, u_data):
        gst_buffer = info.get_buffer()
        if not gst_buffer: return Gst.PadProbeReturn.OK

        batch_meta = pyds.gst_buffer_get_nvds_batch_meta(hash(gst_buffer))
        l_frame = batch_meta.frame_meta_list

        while l_frame is not None:
            try: frame_meta = pyds.NvDsFrameMeta.cast(l_frame.data)
            except StopIteration: break

            source_id = int(frame_meta.source_id)
            frame_count[0] += 1
            now = time.time()
            need_frame = False

            vehicles = []
            plates = []

            # 1. Phân loại Object (Vehicle vs Plate)
            l_obj = frame_meta.obj_meta_list
            while l_obj is not None:
                try: obj_meta = pyds.NvDsObjectMeta.cast(l_obj.data)
                except StopIteration: break
                
                uid = obj_meta.unique_component_id
                cid = obj_meta.class_id
                conf = obj_meta.confidence
                rect = obj_meta.rect_params
                
                box = {
                    "x1": int(rect.left), "y1": int(rect.top),
                    "x2": int(rect.left + rect.width), "y2": int(rect.top + rect.height),
                    "conf": conf, "tid": obj_meta.object_id
                }

                if uid == 1 and cid in VEHICLE_CLASSES:
                    box["vtype"] = VEHICLE_CLASSES[cid]
                    vehicles.append(box)
                elif uid == 2 and cid < len(PLATE_LABELS):
                    if conf >= min_conf and rect.width >= min_w and rect.height >= min_h:
                        box["label"] = PLATE_LABELS[cid]
                        plates.append(box)
                        need_frame = True

                try: l_obj = l_obj.next
                except StopIteration: break

            # 2. Gắn Plate vào Vehicle (Spatial Matching) để lấy Tracker ID ổn định
            detections = []
            for p in plates:
                px, py = get_center(p)
                matched_vtid = -1
                matched_vtype = "car"
                matched_vx1, matched_vy1, matched_vx2, matched_vy2 = p["x1"], p["y1"], p["x2"], p["y2"]
                for v in vehicles:
                    if v["x1"] <= px <= v["x2"] and v["y1"] <= py <= v["y2"]:
                        matched_vtid = v["tid"]
                        matched_vtype = v["vtype"]
                        matched_vx1, matched_vy1, matched_vx2, matched_vy2 = v["x1"], v["y1"], v["x2"], v["y2"]
                        break
                
                # Nếu không nằm trong xe nào, dùng ID ảo dựa trên tọa độ để tránh trùng lặp
                if matched_vtid == -1:
                    matched_vtid = int(px) + int(py) * 10000

                p["tid"] = matched_vtid
                p["vtype"] = matched_vtype
                p["vx1"] = matched_vx1
                p["vy1"] = matched_vy1
                p["vx2"] = matched_vx2
                p["vy2"] = matched_vy2
                detections.append(p)

            # 3. Crop và lưu Best-shot
            frame = None
            if need_frame:
                try: frame = get_frame_from_buffer(gst_buffer, batch_meta, frame_meta)
                except: frame = None

            if frame is not None:
                for det in detections:
                    key = (source_id, det["tid"])
                    if tracker_saved.get(key, 0) >= max_per_tracker:
                        continue

                    # Cắt biển số cho OCR
                    px1, py1 = max(0, det["x1"]), max(0, det["y1"])
                    px2, py2 = min(frame.shape[1], det["x2"]), min(frame.shape[0], det["y2"])
                    plate_crop = frame[py1:py2, px1:px2]
                    
                    # Cắt toàn bộ xe để gửi web
                    vx1, vy1 = max(0, det["vx1"]), max(0, det["vy1"])
                    vx2, vy2 = min(frame.shape[1], det["vx2"]), min(frame.shape[0], det["vy2"])
                    vehicle_crop = frame[vy1:vy2, vx1:vx2]

                    if plate_crop.size == 0 or vehicle_crop.size == 0: continue

                    if key not in bestshot_buffer:
                        bestshot_buffer[key] = {
                            "plate_crop": plate_crop.copy(), 
                            "vehicle_crop": vehicle_crop.copy(),
                            "conf": det["conf"],
                            "label": det["label"], "vtype": det["vtype"], "t_start": now
                        }
                    elif det["conf"] > bestshot_buffer[key]["conf"]:
                        bestshot_buffer[key].update({
                            "plate_crop": plate_crop.copy(),
                            "vehicle_crop": vehicle_crop.copy(),
                            "conf": det["conf"],
                            "label": det["label"], "vtype": det["vtype"]
                        })

            # 4. Xả Buffer (Flush)
            active_keys = {(source_id, d["tid"]) for d in detections}
            flush_ids = []

            if gate_mode:
                for key in list(bestshot_buffer.keys()):
                    if key in active_keys:
                        missing_frames[key] = 0
                    else:
                        missing_frames[key] = missing_frames.get(key, 0) + 1
                        if missing_frames[key] >= GATE_MISSING_FRAMES:
                            flush_ids.append(key)
            else:
                for key, b in bestshot_buffer.items():
                    if now - b["t_start"] >= bestshot_sec:
                        flush_ids.append(key)
                for key in list(bestshot_buffer.keys()):
                    if key not in active_keys and key not in flush_ids:
                        flush_ids.append(key)

            for key in flush_ids:
                sid, tid = key
                b = bestshot_buffer.pop(key, None)
                missing_frames.pop(key, None)
                if not b: continue

                ev = event_for_source(sid)
                ep = "/api/ai/vehicle-exit" if ev == "exit" else "/api/ai/vehicle-entry"
                cam = camera_for_source(sid)

                ts = datetime.now().strftime("%Y%m%d_%H%M%S")
                fname = f"plate_{ts}_s{sid}_t{tid}_{b['label']}_{b['vtype']}_{b['conf']:.2f}.jpg"
                fpath = os.path.join(output_dir, fname)
                cv2.imwrite(fpath, b["vehicle_crop"])  # Lưu toàn bộ hình xe thay vì chỉ hình biển số
                total_crops[0] += 1
                tracker_saved[key] = tracker_saved.get(key, 0) + 1

                if ocr_engine:
                    text, ocr_conf = ocr_engine.read(b["plate_crop"]) # OCR đọc trên hình biển số
                    if text:
                        txt_path = os.path.splitext(fpath)[0] + ".txt"
                        with open(txt_path, "w") as f:
                            f.write(f"plate: {text}\nocr_conf: {ocr_conf:.4f}\ndet_conf: {b['conf']:.4f}\n")
                            f.write(f"class: {b['label']}\nvehicle: {b['vtype']}\ntracker_id: {tid}\n")
                        
                        print(f"  [READ][S{sid}] plate={text} ({ocr_conf:.0%}) vehicle={b['vtype']}")
                        
                        cd_key = f"{sid}:{ev}:{text}"
                        if cd_key not in plate_seen or (now - plate_seen[cd_key]) >= cooldown_sec:
                            plate_seen[cd_key] = now
                            payload = {
                                "license_plate": text, "vehicle_type": b["vtype"],
                                "camera_id": cam, "timestamp": datetime.now().astimezone().isoformat(),
                                "det_confidence": b["conf"], "ocr_confidence": ocr_conf,
                            }
                            if web_sender:
                                web_sender.submit(ep, payload, fpath, sid, ev, text)
                        else:
                            rem = cooldown_sec - (now - plate_seen[cd_key])
                            print(f"  [WEB][S{sid}] Skip '{text}' cooldown {rem:.0f}s")
                    else:
                        print(f"  [CROP][S{sid}] plate=UNKNOWN vehicle={b['vtype']} (no OCR text)")

            # 5. Dọn dẹp RAM
            if frame_count[0] % 1000 == 0:
                dead = [k for k in tracker_saved if k not in active_keys and k not in bestshot_buffer]
                for k in dead: del tracker_saved[k]

            if frame_count[0] % 300 == 0:
                el = time.time() - fps_start[0]
                fps = frame_count[0] / el if el > 0 else 0
                print(f"[INFO] Frame {frame_count[0]} | FPS: {fps:.1f} | Crops: {total_crops[0]}")

            try: l_frame = l_frame.next
            except StopIteration: break

        return Gst.PadProbeReturn.OK
    return osd_sink_pad_buffer_probe


# ==============================================================================
# Build Pipeline (Giữ nguyên cấu trúc mạnh mẽ)
# ==============================================================================
def build_pipeline(source_uris, config_infer_pgie, config_infer_sgie,
                   tracker_ll_lib, tracker_config, output_dir, min_conf, min_w, min_h,
                   bestshot_sec, cooldown_sec, max_per_tracker,
                   ocr_engine=None, no_display=False, gate_mode=False,
                   event="entry", camera_id="CAM_ENTRY_01",
                   event_by_source=None, camera_id_by_source=None, web_sender=None):

    Gst.init(None)
    pipeline = Gst.Pipeline()
    num_sources = len(source_uris)

    # 1. Sources & Streammux
    sources = []
    for idx, uri in enumerate(source_uris):
        src = Gst.ElementFactory.make("uridecodebin", f"uri-decode-bin-{idx}")
        src.set_property("uri", uri)
        sources.append(src)
        pipeline.add(src)

    streammux = Gst.ElementFactory.make("nvstreammux", "stream-muxer")
    streammux.set_property("batch-size", num_sources)
    streammux.set_property("width", MUXER_OUTPUT_WIDTH)
    streammux.set_property("height", MUXER_OUTPUT_HEIGHT)
    streammux.set_property("batched-push-timeout", MUXER_BATCH_TIMEOUT_USEC)
    streammux.set_property("live-source", 1)

    # 2. PGIE (Xe) -> Tracker -> SGIE (Biển số)
    pgie = Gst.ElementFactory.make("nvinfer", "primary-inference")
    pgie.set_property("config-file-path", config_infer_pgie)

    tracker = Gst.ElementFactory.make("nvtracker", "tracker")
    tracker.set_property("tracker-width", 640)
    tracker.set_property("tracker-height", 480)
    tracker.set_property("ll-lib-file", tracker_ll_lib)
    tracker.set_property("ll-config-file", tracker_config)

    sgie = Gst.ElementFactory.make("nvinfer", "secondary-inference")
    sgie.set_property("config-file-path", config_infer_sgie)

    # 3. Output convert & OSD
    nvvidconv = Gst.ElementFactory.make("nvvideoconvert", "convertor")
    capsfilter = Gst.ElementFactory.make("capsfilter", "caps-filter")
    capsfilter.set_property("caps", Gst.Caps.from_string("video/x-raw(memory:NVMM), format=RGBA"))
    nvosd = Gst.ElementFactory.make("nvdsosd", "onscreendisplay")

    # 4. Sink (FakeSink để ẩn màn hình)
    sink = Gst.ElementFactory.make("fakesink", "fakesink")
    sink.set_property("sync", 0)

    # Add & Link
    for el in [streammux, pgie, tracker, sgie, nvvidconv, capsfilter, nvosd, sink]:
        pipeline.add(el)

    streammux.link(pgie)
    pgie.link(tracker)
    tracker.link(sgie)
    sgie.link(nvvidconv)
    nvvidconv.link(capsfilter)
    capsfilter.link(nvosd)
    nvosd.link(sink)

    def decodebin_newpad(decodebin, pad, src_index):
        if pad.get_current_caps().get_structure(0).get_name().startswith("video/"):
            sinkpad = streammux.request_pad_simple(f"sink_{src_index}")
            if sinkpad and not sinkpad.is_linked():
                pad.link(sinkpad)

    for idx, src in enumerate(sources):
        src.connect("pad-added", decodebin_newpad, idx)

    # Gắn Probe lấy ảnh
    osdsinkpad = nvosd.get_static_pad("sink")
    probe_fn = make_osd_probe(
        output_dir, min_conf, min_w, min_h, bestshot_sec, cooldown_sec, max_per_tracker,
        ocr_engine, no_display, gate_mode, event, camera_id, event_by_source, camera_id_by_source, web_sender
    )
    osdsinkpad.add_probe(Gst.PadProbeType.BUFFER, probe_fn, 0)

    return pipeline


# ==============================================================================
# Main
# ==============================================================================
def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--source", default="rtsp://admin:To%40200519@192.168.1.14:554/Streaming/Channels/102")
    parser.add_argument("--source-exit", default="")
    parser.add_argument("--backend", default=DEFAULT_BACKEND_URL)
    parser.add_argument("--ocr", action="store_true")
    parser.add_argument("--cpu-ocr", action="store_true")
    parser.add_argument("--gate-mode", action="store_true")
    parser.add_argument("--no-display", action="store_true")
    args = parser.parse_args()

    os.makedirs(OUTPUT_FOLDER, exist_ok=True)
    source_uris = [args.source]
    event_map = {0: "entry"}
    cam_map = {0: "CAM_ENTRY_01"}

    if args.source_exit:
        source_uris.append(args.source_exit)
        event_map[1] = "exit"
        cam_map[1] = "CAM_EXIT_01"

    print("=" * 60)
    print("  DeepStream LPR (2-Model Spatial Matching)")
    print("=" * 60)

    ocr_engine = PlateOCRSimple(use_gpu=not args.cpu_ocr) if args.ocr else None
    web_sender = AsyncWebSender(args.backend)

    pipeline = build_pipeline(
        source_uris=source_uris,
        config_infer_pgie="config_infer_primary_vehicle.txt",
        config_infer_sgie="config_infer_secondary_plate.txt",
        tracker_ll_lib="/opt/nvidia/deepstream/deepstream-7.1/lib/libnvds_nvmultiobjecttracker.so",
        tracker_config="/opt/nvidia/deepstream/deepstream-7.1/samples/configs/deepstream-app/config_tracker_NvDCF_perf.yml",
        output_dir=OUTPUT_FOLDER,
        min_conf=MIN_CONFIDENCE, min_w=MIN_BOX_W, min_h=MIN_BOX_H,
        bestshot_sec=GATE_BESTSHOT_SEC if args.gate_mode else BESTSHOT_BUFFER_SEC,
        cooldown_sec=GLOBAL_PLATE_COOLDOWN,
        max_per_tracker=GATE_MAX_CROPS if args.gate_mode else MAX_CROPS_PER_TRACKER,
        ocr_engine=ocr_engine,
        no_display=True, # Luôn tắt màn hình để tránh lỗi OpenCV headless
        gate_mode=args.gate_mode,
        event_by_source=event_map,
        camera_id_by_source=cam_map,
        web_sender=web_sender
    )

    pipeline.set_state(Gst.State.PLAYING)
    loop = GLib.MainLoop()
    
    bus = pipeline.get_bus()
    bus.add_signal_watch()
    def bus_call(bus, message, loop):
        if message.type == Gst.MessageType.EOS: loop.quit()
        elif message.type == Gst.MessageType.ERROR:
            err, debug = message.parse_error()
            print(f"[ERROR] {err}")
            loop.quit()
        return True
    bus.connect("message", bus_call, loop)

    print("[INFO] Pipeline Running... Ctrl+C to stop")
    try: loop.run()
    except KeyboardInterrupt: print("\n[INFO] Stopped by user")
    
    pipeline.set_state(Gst.State.NULL)
    web_sender.stop()

if __name__ == "__main__":
    main()
