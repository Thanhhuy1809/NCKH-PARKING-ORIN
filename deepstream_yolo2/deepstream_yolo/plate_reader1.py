#!/usr/bin/env python3
"""
License Plate Detection + OCR (All-in-One)
==========================================
Dùng TensorRT load best.engine (YOLOv8) + OpenCV đọc RTSP cam
+ PaddleOCR đọc biển số. KHÔNG cần pyds / DeepStream Python bindings.

Setup trên Jetson Orin:
    pip3 install opencv-python-headless paddleocr paddlepaddle numpy

Chạy:
    python3 plate_reader.py
    python3 plate_reader.py --source rtsp://user:pass@ip/path
    python3 plate_reader.py --source video.mp4
    python3 plate_reader.py --no-display
    python3 plate_reader.py --engine /path/to/best.engine
"""

import sys
import os
import time
import argparse
import re
import csv
import threading
import configparser
from datetime import datetime
from collections import deque
from urllib.parse import unquote

import numpy as np
import cv2

# ==============================================================================
# TensorRT
# ==============================================================================
try:
    import tensorrt as trt
    import pycuda.driver as cuda
    import pycuda.autoinit  # noqa: F401
    HAS_TRT = True
except ImportError:
    HAS_TRT = False
    print("[WARN] TensorRT / PyCUDA not found.")
    print("       Cài PyCUDA: pip3 install pycuda")
    print("       Hoặc: sudo apt-get install python3-pycuda")
    print("       TensorRT thường có sẵn trên Jetson, thử: python3 -c 'import tensorrt'")

try:
    import onnxruntime as ort
    HAS_ORT = True
except ImportError:
    HAS_ORT = False

# ==============================================================================
# PaddleOCR
# ==============================================================================
try:
    from paddleocr import PaddleOCR
    HAS_PADDLE = True
except ImportError:
    HAS_PADDLE = False
    print("[WARN] PaddleOCR not found. Crop-only mode (no OCR).")
    print("       Install: pip3 install paddleocr paddlepaddle")

# ==============================================================================
# Config
# ==============================================================================
NUM_CLASSES = 2
LABELS = ["BSD", "BSV"]
INPUT_SIZE = 640
CONF_THRESHOLD = 0.25
NMS_IOU_THRESHOLD = 0.45
MIN_BOX_W = 50
MIN_BOX_H = 20
SKIP_INTERVAL_SEC = 2
OUTPUT_FOLDER = "plates"

# ==============================================================================
# YOLOv8 TensorRT Engine (hỗ trợ cả TRT 8.x và 10.x)
# ==============================================================================

def _trt_version():
    """Return TensorRT major version."""
    ver = getattr(trt, "__version__", "0.0.0")
    return int(ver.split(".")[0])


def _np_dtype(trt_dtype):
    """Convert TensorRT dtype to numpy dtype (works on TRT 8 & 10)."""
    try:
        return trt.nptype(trt_dtype)
    except Exception:
        _map = {
            trt.float32: np.float32,
            trt.float16: np.float16,
            trt.int32: np.int32,
            trt.int8: np.int8,
            trt.bool: np.bool_,
        }
        return _map.get(trt_dtype, np.float32)


class YoloV8TRT:
    """Load best.engine (TensorRT) và chạy inference YOLOv8.
    Tự detect TRT 8.x (binding API) hay TRT 10.x (tensor API)."""

    def __init__(self, engine_path):
        if not HAS_TRT:
            raise RuntimeError("TensorRT not available")
        if not os.path.exists(engine_path):
            raise FileNotFoundError(f"Engine not found: {engine_path}")

        self.trt_ver = _trt_version()
        self.logger = trt.Logger(trt.Logger.WARNING)
        print(f"[TRT] TensorRT {trt.__version__} (major={self.trt_ver})")
        print(f"[TRT] Loading engine: {engine_path}")

        with open(engine_path, "rb") as f:
            runtime = trt.Runtime(self.logger)
            self.engine = runtime.deserialize_cuda_engine(f.read())

        if self.engine is None:
            raise RuntimeError("Failed to load TRT engine")

        self.context = self.engine.create_execution_context()

        # Allocate buffers
        self.inputs = []
        self.outputs = []
        self.bindings = []   # only used for TRT 8.x
        self.stream = cuda.Stream()

        if self.trt_ver >= 10:
            self._setup_trt10()
        else:
            self._setup_trt8()

        print("[TRT] Engine ready.")

    # ---------- TRT 10.x (tensor API) ----------
    def _setup_trt10(self):
        num_io = self.engine.num_io_tensors
        for i in range(num_io):
            name = self.engine.get_tensor_name(i)
            dtype = _np_dtype(self.engine.get_tensor_dtype(name))
            shape = tuple(self.engine.get_tensor_shape(name))
            size = int(np.prod(shape))
            host_mem = cuda.pagelocked_empty(size, dtype)
            device_mem = cuda.mem_alloc(host_mem.nbytes)

            # TRT 10: set address on context
            self.context.set_tensor_address(name, int(device_mem))

            mode = self.engine.get_tensor_mode(name)
            if mode == trt.TensorIOMode.INPUT:
                self.inputs.append({"host": host_mem, "device": device_mem,
                                    "shape": shape, "name": name})
                print(f"[TRT] Input  '{name}': {shape} {dtype.__name__}")
            else:
                self.outputs.append({"host": host_mem, "device": device_mem,
                                     "shape": shape, "name": name})
                print(f"[TRT] Output '{name}': {shape} {dtype.__name__}")

    # ---------- TRT 8.x (binding API) ----------
    def _setup_trt8(self):
        for i in range(self.engine.num_bindings):
            name = self.engine.get_binding_name(i)
            dtype = _np_dtype(self.engine.get_binding_dtype(i))
            shape = tuple(self.engine.get_binding_shape(i))
            size = int(np.prod(shape))
            host_mem = cuda.pagelocked_empty(size, dtype)
            device_mem = cuda.mem_alloc(host_mem.nbytes)
            self.bindings.append(int(device_mem))

            if self.engine.binding_is_input(i):
                self.inputs.append({"host": host_mem, "device": device_mem,
                                    "shape": shape, "name": name})
                print(f"[TRT] Input  '{name}': {shape} {dtype.__name__}")
            else:
                self.outputs.append({"host": host_mem, "device": device_mem,
                                     "shape": shape, "name": name})
                print(f"[TRT] Output '{name}': {shape} {dtype.__name__}")

    def infer(self, img_preprocessed):
        """
        Chạy inference.
        img_preprocessed: numpy array [1, 3, 640, 640] float32
        Returns: raw output numpy array
        """
        np.copyto(self.inputs[0]["host"], img_preprocessed.ravel())
        cuda.memcpy_htod_async(self.inputs[0]["device"],
                               self.inputs[0]["host"], self.stream)

        if self.trt_ver >= 10:
            self.context.execute_async_v3(stream_handle=self.stream.handle)
        else:
            self.context.execute_async_v2(bindings=self.bindings,
                                          stream_handle=self.stream.handle)

        for out in self.outputs:
            cuda.memcpy_dtoh_async(out["host"], out["device"], self.stream)
        self.stream.synchronize()

        return self.outputs[0]["host"].reshape(self.outputs[0]["shape"])


# ==============================================================================
# YOLOv8 Preprocessing & Postprocessing (khớp với C++ parser)
# ==============================================================================
def preprocess(frame, input_size=640):
    """
    Letterbox resize + normalize.
    Giống deepstream: maintain-aspect-ratio=1, symmetric-padding=1
    net-scale-factor=0.00392156862745098 (= 1/255)
    """
    h, w = frame.shape[:2]
    scale = min(input_size / w, input_size / h)
    nw = int(w * scale)
    nh = int(h * scale)

    resized = cv2.resize(frame, (nw, nh), interpolation=cv2.INTER_LINEAR)

    # Pad (symmetric)
    pad_w = (input_size - nw) // 2
    pad_h = (input_size - nh) // 2
    padded = np.full((input_size, input_size, 3), 114, dtype=np.uint8)
    padded[pad_h:pad_h + nh, pad_w:pad_w + nw] = resized

    # Normalize: BGR -> RGB, /255, NCHW
    blob = padded[:, :, ::-1].astype(np.float32) / 255.0
    blob = blob.transpose(2, 0, 1)[np.newaxis, ...]  # [1, 3, 640, 640]

    return blob, scale, pad_w, pad_h


def postprocess(output, scale, pad_w, pad_h, orig_w, orig_h,
                conf_thresh=CONF_THRESHOLD, iou_thresh=NMS_IOU_THRESHOLD):
    """
    Parse YOLOv8 output [1, 6, 8400] → list of (x1, y1, x2, y2, conf, class_id)
    Logic 100% giống C++ parser NvDsInferParseYoloV8.
    """
    # Output shape: [1, 4+num_classes, num_boxes] hoặc [1, num_boxes, 4+num_classes]
    if len(output.shape) == 3:
        output = output[0]  # [6, 8400] hoặc [8400, 6]

    dim0, dim1 = output.shape
    if dim0 == 4 + NUM_CLASSES:
        # [6, 8400] — transposed format
        num_boxes = dim1
        # cx, cy, w, h = output[0], output[1], output[2], output[3]
        # class scores = output[4:6]
        boxes_cxcywh = output[:4, :]  # [4, 8400]
        class_scores = output[4:, :]  # [2, 8400]
    elif dim1 == 4 + NUM_CLASSES:
        # [8400, 6] — normal format
        num_boxes = dim0
        boxes_cxcywh = output[:, :4].T  # [4, 8400]
        class_scores = output[:, 4:].T  # [2, 8400]
    else:
        # Guess
        num_boxes = dim1
        boxes_cxcywh = output[:4, :]
        class_scores = output[4:, :]

    # Best class per box
    class_ids = np.argmax(class_scores, axis=0)  # [8400]
    confidences = np.max(class_scores, axis=0)    # [8400]

    # Filter by confidence
    mask = confidences >= conf_thresh
    if not np.any(mask):
        return []

    boxes_cxcywh = boxes_cxcywh[:, mask]
    class_ids = class_ids[mask]
    confidences = confidences[mask]

    # Convert cx,cy,w,h → x1,y1,x2,y2 (in 640x640 space)
    cx = boxes_cxcywh[0]
    cy = boxes_cxcywh[1]
    w = boxes_cxcywh[2]
    h = boxes_cxcywh[3]

    # Check if normalized (all <= 1.0)
    if np.all(cx <= 1.0) and np.all(cy <= 1.0):
        cx = cx * INPUT_SIZE
        cy = cy * INPUT_SIZE
        w = w * INPUT_SIZE
        h = h * INPUT_SIZE

    x1 = cx - w / 2
    y1 = cy - h / 2
    x2 = cx + w / 2
    y2 = cy + h / 2

    # Scale back to original image coordinates
    x1 = (x1 - pad_w) / scale
    y1 = (y1 - pad_h) / scale
    x2 = (x2 - pad_w) / scale
    y2 = (y2 - pad_h) / scale

    # Clip
    x1 = np.clip(x1, 0, orig_w)
    y1 = np.clip(y1, 0, orig_h)
    x2 = np.clip(x2, 0, orig_w)
    y2 = np.clip(y2, 0, orig_h)

    # NMS
    boxes_for_nms = np.stack([x1, y1, x2 - x1, y2 - y1], axis=1).tolist()
    confidences_list = confidences.tolist()

    indices = cv2.dnn.NMSBoxes(boxes_for_nms, confidences_list,
                                conf_thresh, iou_thresh)

    results = []
    if len(indices) > 0:
        if isinstance(indices[0], (list, np.ndarray)):
            indices = [i[0] for i in indices]
        for idx in indices:
            bx1 = int(x1[idx])
            by1 = int(y1[idx])
            bx2 = int(x2[idx])
            by2 = int(y2[idx])
            bw = bx2 - bx1
            bh = by2 - by1
            if bw >= MIN_BOX_W and bh >= MIN_BOX_H:
                results.append({
                    "x1": bx1, "y1": by1, "x2": bx2, "y2": by2,
                    "confidence": float(confidences[idx]),
                    "class_id": int(class_ids[idx]),
                    "label": LABELS[int(class_ids[idx])] if int(class_ids[idx]) < len(LABELS) else f"cls{int(class_ids[idx])}"
                })

    return results


# ==============================================================================
# Simple Tracker (IoU-based, thay NvDCF — đơn giản nhưng đủ dùng)
# ==============================================================================
class SimpleTracker:
    """Tracker đơn giản dựa trên IoU để gán ID cho mỗi biển số."""

    def __init__(self, iou_threshold=0.3, max_age=30):
        self.tracks = {}  # id -> {"bbox": (x1,y1,x2,y2), "age": int}
        self.next_id = 0
        self.iou_threshold = iou_threshold
        self.max_age = max_age

    def update(self, detections):
        """
        detections: list of {"x1","y1","x2","y2","confidence","class_id","label"}
        Returns: same list but with "tracker_id" added.
        """
        if not detections:
            # Age all tracks
            to_del = []
            for tid in self.tracks:
                self.tracks[tid]["age"] += 1
                if self.tracks[tid]["age"] > self.max_age:
                    to_del.append(tid)
            for tid in to_del:
                del self.tracks[tid]
            return detections

        det_boxes = [(d["x1"], d["y1"], d["x2"], d["y2"]) for d in detections]
        track_ids = list(self.tracks.keys())
        track_boxes = [self.tracks[t]["bbox"] for t in track_ids]

        matched_det = set()
        matched_trk = set()

        if track_boxes:
            iou_matrix = self._compute_iou_matrix(det_boxes, track_boxes)

            for _ in range(min(len(det_boxes), len(track_boxes))):
                max_val = iou_matrix.max()
                if max_val < self.iou_threshold:
                    break
                di, ti = np.unravel_index(iou_matrix.argmax(), iou_matrix.shape)
                detections[di]["tracker_id"] = track_ids[ti]
                self.tracks[track_ids[ti]]["bbox"] = det_boxes[di]
                self.tracks[track_ids[ti]]["age"] = 0
                matched_det.add(di)
                matched_trk.add(ti)
                iou_matrix[di, :] = -1
                iou_matrix[:, ti] = -1

        # Unmatched detections → new tracks
        for di in range(len(detections)):
            if di not in matched_det:
                tid = self.next_id
                self.next_id += 1
                detections[di]["tracker_id"] = tid
                self.tracks[tid] = {"bbox": det_boxes[di], "age": 0}

        # Age unmatched tracks
        to_del = []
        for ti_idx, tid in enumerate(track_ids):
            if ti_idx not in matched_trk:
                self.tracks[tid]["age"] += 1
                if self.tracks[tid]["age"] > self.max_age:
                    to_del.append(tid)
        for tid in to_del:
            del self.tracks[tid]

        return detections

    @staticmethod
    def _compute_iou_matrix(boxes_a, boxes_b):
        a = np.array(boxes_a, dtype=np.float32)
        b = np.array(boxes_b, dtype=np.float32)
        m, n = len(a), len(b)
        iou = np.zeros((m, n), dtype=np.float32)
        for i in range(m):
            for j in range(n):
                xi1 = max(a[i, 0], b[j, 0])
                yi1 = max(a[i, 1], b[j, 1])
                xi2 = min(a[i, 2], b[j, 2])
                yi2 = min(a[i, 3], b[j, 3])
                inter = max(0, xi2 - xi1) * max(0, yi2 - yi1)
                area_a = (a[i, 2] - a[i, 0]) * (a[i, 3] - a[i, 1])
                area_b = (b[j, 2] - b[j, 0]) * (b[j, 3] - b[j, 1])
                union = area_a + area_b - inter
                iou[i, j] = inter / union if union > 0 else 0
        return iou


# ==============================================================================
# OCR — PaddleOCR
# ==============================================================================
VN_PLATE_PATTERN = re.compile(
    r"(\d{2}[A-Z]\d?)"
    r"[-.\s]?"
    r"(\d{3,5})"
    r"[.\s]?"
    r"(\d{0,2})"
)

CHAR_FIXES = {
    "O": "0", "o": "0", "I": "1", "l": "1", "|": "1",
    "S": "5", "s": "5", "G": "6", "g": "9", "D": "0",
    "B": "8",
}


def clean_plate_text(raw_text):
    text = raw_text.strip().upper()
    text = re.sub(r"\s+", " ", text)

    # Tách phần chữ cái và phần số
    # Biển số VN: phần đầu có chữ cái (29A, 30E1), phần sau toàn số
    # Chỉ fix ký tự ở phần số, giữ nguyên chữ cái
    fixed = ""
    for ch in text:
        if ch in CHAR_FIXES and not ch.isalpha():
            fixed += CHAR_FIXES[ch]
        else:
            fixed += ch

    # Thử xoá hết ký tự thừa rồi match
    stripped = re.sub(r"[^A-Z0-9]", "", fixed)
    match = VN_PLATE_PATTERN.search(stripped)
    if match:
        parts = [p for p in match.groups() if p]
        plate = "-".join(parts[:2])
        if len(parts) > 2 and parts[2]:
            plate += "." + parts[2]
        return plate, text

    cleaned = re.sub(r"[^A-Z0-9\-.]", "", fixed)
    return cleaned if cleaned else text, text


class PlateOCR:
    def __init__(self, use_gpu=True, lang="en"):
        if not HAS_PADDLE:
            self.ocr = None
            return
        print(f"[OCR] Initializing PaddleOCR (GPU={use_gpu}, lang={lang})...")
        self.ocr = PaddleOCR(
            use_angle_cls=True, lang=lang, use_gpu=use_gpu, show_log=False
        )
        print("[OCR] PaddleOCR ready.")

    def read_plate(self, image):
        """
        Đọc biển số từ ảnh (numpy BGR hoặc path).
        Returns: {"plate": str, "confidence": float, "raw": str}
        """
        if self.ocr is None:
            return {"plate": "", "confidence": 0, "raw": ""}

        try:
            result = self.ocr.ocr(image, cls=True)
        except Exception as e:
            print(f"[OCR] Error: {e}")
            return {"plate": "", "confidence": 0, "raw": ""}

        if not result or not result[0]:
            return {"plate": "", "confidence": 0, "raw": ""}

        texts = []
        total_conf = 0
        for line in result[0]:
            texts.append(line[1][0])
            total_conf += line[1][1]

        raw = " ".join(texts)
        plate, _ = clean_plate_text(raw)
        avg_conf = total_conf / len(result[0])

        return {"plate": plate, "confidence": avg_conf, "raw": raw}

    def read_plate_enhanced(self, image):
        """Đọc + tiền xử lý ảnh cho chất lượng tốt hơn."""
        if self.ocr is None:
            return {"plate": "", "confidence": 0, "raw": ""}

        if isinstance(image, str):
            img = cv2.imread(image)
        else:
            img = image.copy()

        if img is None:
            return self.read_plate(image)

        h, w = img.shape[:2]

        # Resize nếu quá nhỏ
        if w < 100 or h < 30:
            scale = max(100 / w, 30 / h, 2.0)
            img = cv2.resize(img, None, fx=scale, fy=scale,
                             interpolation=cv2.INTER_CUBIC)

        # Thử ảnh gốc trước
        result_orig = self.read_plate(img)

        # Thử ảnh enhanced
        gray = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY)
        clahe = cv2.createCLAHE(clipLimit=2.0, tileGridSize=(8, 8))
        enhanced = clahe.apply(gray)
        enhanced_bgr = cv2.cvtColor(enhanced, cv2.COLOR_GRAY2BGR)
        result_enh = self.read_plate(enhanced_bgr)

        # Chọn kết quả tốt hơn
        if (result_enh["confidence"] > result_orig["confidence"]
                and len(result_enh["plate"]) >= len(result_orig["plate"])):
            return result_enh
        return result_orig


# ==============================================================================
# RTSP Reader (OpenCV GStreamer backend on Jetson)
# ==============================================================================
class RTSPReader:
    """Đọc RTSP stream bằng OpenCV (GStreamer trên Jetson, FFMPEG trên PC)."""

    def __init__(self, uri, width=1280, height=720):
        self.uri = uri
        self.width = width
        self.height = height
        self.cap = None
        self.frame = None
        self.running = False
        self.lock = threading.Lock()

    def start(self):
        # Thử GStreamer pipeline (Jetson)
        gst_str = (
            f"rtspsrc location={self.uri} latency=200 drop-on-latency=true ! "
            f"rtph264depay ! h264parse ! nvv4l2decoder ! "
            f"nvvidconv ! video/x-raw,format=BGRx,width={self.width},height={self.height} ! "
            f"videoconvert ! video/x-raw,format=BGR ! appsink drop=1"
        )
        print(f"[CAM] Trying GStreamer: {gst_str[:80]}...")
        self.cap = cv2.VideoCapture(gst_str, cv2.CAP_GSTREAMER)

        if not self.cap.isOpened():
            # Fallback: GStreamer software decode
            gst_str2 = (
                f"rtspsrc location={self.uri} latency=200 ! "
                f"rtph264depay ! avdec_h264 ! videoconvert ! "
                f"video/x-raw,format=BGR ! appsink drop=1"
            )
            print(f"[CAM] GStreamer HW failed, trying SW decode...")
            self.cap = cv2.VideoCapture(gst_str2, cv2.CAP_GSTREAMER)

        if not self.cap.isOpened():
            # Fallback: FFMPEG
            print(f"[CAM] GStreamer failed, trying FFMPEG...")
            self.cap = cv2.VideoCapture(self.uri, cv2.CAP_FFMPEG)

        if not self.cap.isOpened():
            # Last resort: auto
            print(f"[CAM] FFMPEG failed, trying auto...")
            self.cap = cv2.VideoCapture(self.uri)

        if not self.cap.isOpened():
            sys.exit(f"[ERROR] Cannot open: {self.uri}")

        print(f"[CAM] Connected: {self.uri}")
        self.running = True

        # Thread đọc frame liên tục (tránh buffer lag)
        self.thread = threading.Thread(target=self._reader_loop, daemon=True)
        self.thread.start()

    def _reader_loop(self):
        while self.running:
            ret, frame = self.cap.read()
            if not ret:
                print("[CAM] Stream interrupted, reconnecting in 3s...")
                time.sleep(3)
                self.cap.open(self.uri)
                continue
            with self.lock:
                self.frame = frame

    def read(self):
        with self.lock:
            return self.frame.copy() if self.frame is not None else None

    def stop(self):
        self.running = False
        if self.cap:
            self.cap.release()


# ==============================================================================
# CSV Logger
# ==============================================================================
class CSVLogger:
    def __init__(self, path):
        self.path = path
        if not os.path.exists(path):
            with open(path, "w", newline="", encoding="utf-8") as f:
                csv.writer(f).writerow([
                    "timestamp", "image_file", "plate_number", "confidence",
                    "raw_ocr", "class", "tracker_id", "det_confidence"
                ])

    def log(self, fname, plate, ocr_conf, raw, label, tracker_id, det_conf):
        with open(self.path, "a", newline="", encoding="utf-8") as f:
            csv.writer(f).writerow([
                datetime.now().isoformat(), fname, plate,
                f"{ocr_conf:.4f}", raw, label, tracker_id, f"{det_conf:.4f}"
            ])


# ==============================================================================
# Main Loop
# ==============================================================================
def parse_app_config(config_path):
    """Đọc deepstream_app_config.txt lấy URI và settings."""
    if not os.path.exists(config_path):
        return {}
    # RawConfigParser: không xử lý % interpolation (RTSP URI có %40 v.v.)
    cfg = configparser.RawConfigParser()
    cfg.read(config_path)
    s = {}
    if cfg.has_section("source0"):
        s["uri"] = cfg.get("source0", "uri", fallback="")
    if cfg.has_section("img-save"):
        s["output_folder"] = cfg.get("img-save", "output-folder-path", fallback="plates")
        s["skip_sec"] = cfg.getint("img-save", "second-to-skip-interval", fallback=2)
        s["min_conf"] = cfg.getfloat("img-save", "min-confidence", fallback=0.3)
        s["min_w"] = cfg.getint("img-save", "min-box-width", fallback=50)
        s["min_h"] = cfg.getint("img-save", "min-box-height", fallback=20)
    return s


def main():
    parser = argparse.ArgumentParser(description="License Plate Detection + OCR (TensorRT)")
    parser.add_argument("-c", "--config", default="deepstream_app_config.txt",
                        help="Path to deepstream_app_config.txt (đọc URI, settings)")
    parser.add_argument("--engine", default="best.engine",
                        help="Path to TensorRT engine file")
    parser.add_argument("--source", default=None,
                        help="RTSP URI hoặc video file (override config)")
    parser.add_argument("--no-display", action="store_true",
                        help="Không hiển thị (headless)")
    parser.add_argument("--no-ocr", action="store_true",
                        help="Chỉ crop, không chạy OCR")
    parser.add_argument("--cpu-ocr", action="store_true",
                        help="Chạy OCR trên CPU")
    parser.add_argument("--output-dir", default=None,
                        help="Output folder cho ảnh crop")
    parser.add_argument("--csv", default="plates_log.csv",
                        help="CSV log file")
    parser.add_argument("--skip-sec", type=int, default=None,
                        help="Skip interval giữa 2 lần crop cùng tracker_id")
    parser.add_argument("--conf", type=float, default=None,
                        help="Confidence threshold")
    args = parser.parse_args()

    # Resolve paths relative to script dir
    script_dir = os.path.dirname(os.path.abspath(__file__))
    os.chdir(script_dir)

    # Parse config
    cfg = parse_app_config(args.config)

    # Source
    source = args.source or cfg.get("uri", "")
    if not source:
        sys.exit("[ERROR] Không có source! Dùng --source rtsp://... hoặc sửa config.")

    # Settings
    output_dir = args.output_dir or cfg.get("output_folder", OUTPUT_FOLDER)
    skip_sec = args.skip_sec if args.skip_sec is not None else cfg.get("skip_sec", SKIP_INTERVAL_SEC)
    conf_thresh = args.conf if args.conf is not None else cfg.get("min_conf", CONF_THRESHOLD)
    min_w = cfg.get("min_w", MIN_BOX_W)
    min_h = cfg.get("min_h", MIN_BOX_H)

    os.makedirs(output_dir, exist_ok=True)

    # Engine path
    engine_path = args.engine
    if not os.path.isabs(engine_path):
        engine_path = os.path.join(script_dir, engine_path)

    print("=" * 60)
    print("  License Plate Detection + OCR")
    print("  TensorRT + OpenCV + PaddleOCR")
    print("=" * 60)
    print(f"  Source     : {source}")
    print(f"  Engine     : {engine_path}")
    print(f"  Classes    : {LABELS}")
    print(f"  Conf       : {conf_thresh}")
    print(f"  Output     : {output_dir}")
    print(f"  Skip sec   : {skip_sec}")
    print(f"  OCR        : {'OFF' if args.no_ocr else 'ON'}")
    print(f"  Display    : {'OFF' if args.no_display else 'ON'}")
    print("=" * 60)

    # Init detector
    if HAS_TRT:
        detector = YoloV8TRT(engine_path)
    else:
        sys.exit("[ERROR] TensorRT required. Chạy trên Jetson Orin có TensorRT.")

    # Init OCR
    ocr_engine = None
    if not args.no_ocr and HAS_PADDLE:
        ocr_engine = PlateOCR(use_gpu=not args.cpu_ocr)

    # Init tracker
    tracker = SimpleTracker(iou_threshold=0.3, max_age=30)

    # Init CSV logger
    csv_logger = CSVLogger(os.path.join(script_dir, args.csv))

    # Anti-spam crop
    last_crop_time = {}  # tracker_id -> time

    # Init camera
    cam = RTSPReader(source, width=1280, height=720)
    cam.start()
    time.sleep(2)  # Chờ kết nối

    print("[INFO] Running... Press 'q' to quit (nếu có display), Ctrl+C nếu headless.")
    print()

    frame_count = 0
    total_plates = 0
    fps_start = time.time()

    try:
        while True:
            frame = cam.read()
            if frame is None:
                time.sleep(0.01)
                continue

            frame_count += 1
            orig_h, orig_w = frame.shape[:2]

            # ---- Preprocess ----
            blob, scale, pad_w, pad_h = preprocess(frame, INPUT_SIZE)

            # ---- Inference ----
            output = detector.infer(blob)

            # ---- Postprocess ----
            detections = postprocess(output, scale, pad_w, pad_h,
                                     orig_w, orig_h, conf_thresh, NMS_IOU_THRESHOLD)

            # ---- Track ----
            detections = tracker.update(detections)

            # ---- Crop + OCR ----
            for det in detections:
                tid = det.get("tracker_id", -1)
                now = time.time()
                last = last_crop_time.get(tid, 0)

                if now - last < skip_sec:
                    continue  # Skip spam
                last_crop_time[tid] = now

                x1, y1 = det["x1"], det["y1"]
                x2, y2 = det["x2"], det["y2"]
                conf = det["confidence"]
                label = det["label"]

                # Crop
                crop = frame[y1:y2, x1:x2]
                if crop.size == 0:
                    continue

                fname = (f"stream0_frame{frame_count}"
                         f"_id{tid}_{label}"
                         f"_conf{conf:.2f}.jpg")
                fpath = os.path.join(output_dir, fname)
                cv2.imwrite(fpath, crop)
                total_plates += 1

                # OCR
                plate_text = ""
                ocr_conf = 0.0
                raw_ocr = ""
                if ocr_engine:
                    ocr_result = ocr_engine.read_plate_enhanced(crop)
                    plate_text = ocr_result["plate"]
                    ocr_conf = ocr_result["confidence"]
                    raw_ocr = ocr_result["raw"]

                    # Ghi .txt
                    txt_path = os.path.splitext(fpath)[0] + ".txt"
                    with open(txt_path, "w", encoding="utf-8") as f:
                        f.write(f"plate: {plate_text}\n")
                        f.write(f"confidence: {ocr_conf:.4f}\n")
                        f.write(f"raw_ocr: {raw_ocr}\n")
                        f.write(f"class: {label}\n")
                        f.write(f"tracker_id: {tid}\n")
                        f.write(f"det_confidence: {conf:.4f}\n")
                        f.write(f"timestamp: {datetime.now().isoformat()}\n")

                # CSV log
                csv_logger.log(fname, plate_text, ocr_conf, raw_ocr,
                               label, tid, conf)

                status = f"✓ {plate_text}" if plate_text else "✗"
                print(f"  [{status}] {label} conf={conf:.2f} id={tid} | {fname}")

            # ---- Display ----
            if not args.no_display:
                disp = frame.copy()
                for det in detections:
                    x1, y1 = det["x1"], det["y1"]
                    x2, y2 = det["x2"], det["y2"]
                    label = det["label"]
                    conf = det["confidence"]
                    tid = det.get("tracker_id", -1)

                    color = (0, 255, 0) if label == "BSD" else (255, 0, 0)
                    cv2.rectangle(disp, (x1, y1), (x2, y2), color, 2)
                    text = f"{label} {conf:.2f} ID:{tid}"
                    cv2.putText(disp, text, (x1, y1 - 8),
                                cv2.FONT_HERSHEY_SIMPLEX, 0.6, color, 2)

                # FPS
                elapsed = time.time() - fps_start
                fps = frame_count / elapsed if elapsed > 0 else 0
                cv2.putText(disp, f"FPS: {fps:.1f} | Plates: {total_plates}",
                            (10, 30), cv2.FONT_HERSHEY_SIMPLEX, 0.8,
                            (0, 255, 255), 2)

                cv2.imshow("License Plate Detection", disp)
                key = cv2.waitKey(1)
                if key == ord("q") or key == 27:
                    break

            # Log FPS periodic
            if frame_count % 300 == 0:
                elapsed = time.time() - fps_start
                fps = frame_count / elapsed if elapsed > 0 else 0
                print(f"[INFO] Frame {frame_count} | FPS: {fps:.1f} | Total plates: {total_plates}")

    except KeyboardInterrupt:
        print("\n[INFO] Dừng bởi Ctrl+C")
    finally:
        cam.stop()
        if not args.no_display:
            cv2.destroyAllWindows()
        elapsed = time.time() - fps_start
        fps = frame_count / elapsed if elapsed > 0 else 0
        print(f"[INFO] Done. Frames: {frame_count} | FPS: {fps:.1f} | Plates: {total_plates}")
        print(f"[INFO] Xem kết quả: {os.path.abspath(output_dir)}/")
        print(f"[INFO] CSV log: {os.path.abspath(args.csv)}")


if __name__ == "__main__":
    main()
