#!/usr/bin/env python3
"""
DeepStream Python App - Detect & Crop License Plates (RTSP Camera)
===================================================================
Pipeline DeepStream chạy với cam RTSP (Hikvision), detect biển số bằng
YOLOv8 (custom parser NvDsInferParseYoloV8), crop ảnh biển số lưu vào plates/.

Config từ deepstream_app_config.txt:
  - [source0] type=4, uri=rtsp://admin:To%40200519@192.168.1.14:554/...
  - [primary-gie] config_infer_primary_yoloV8.txt + best.engine
  - [tracker] NvDCF tracker (DeepStream 7.1)
  - [img-save] crop settings

Sử dụng:
    python3 deepstream_crop_plates.py
    python3 deepstream_crop_plates.py -c deepstream_app_config.txt
    python3 deepstream_crop_plates.py --no-display
    python3 deepstream_crop_plates.py --source rtsp://user:pass@ip/path
"""

import sys
import os
import time
import argparse
import configparser
import numpy as np

import gi
gi.require_version("Gst", "1.0")
from gi.repository import Gst, GLib

try:
    import pyds
except ImportError:
    print("=" * 60)
    print("  LỖI: Không tìm thấy pyds (DeepStream Python bindings)")
    print("  Cài đặt DeepStream SDK xong cài python bindings:")
    print("  cd /opt/nvidia/deepstream/deepstream/lib")
    print("  pip install pyds-*.whl")
    print("=" * 60)
    sys.exit(1)

try:
    import cv2
except ImportError:
    print("LỖI: Thiếu opencv. Cài: pip install opencv-python-headless")
    sys.exit(1)


# ==============================================================================
# Defaults — sẽ bị override bởi deepstream_app_config.txt [img-save]
# ==============================================================================
OUTPUT_FOLDER = "plates"
MIN_CONFIDENCE = 0.3
MIN_BOX_WIDTH = 50
MIN_BOX_HEIGHT = 20
SKIP_INTERVAL_SEC = 2
LABELS = ["BSD", "BSV"]

# Anti-spam: tracker_id -> last crop time
_last_crop_time = {}
frame_counter = 0


def _should_crop(tracker_id):
    if SKIP_INTERVAL_SEC <= 0:
        return True
    now = time.time()
    last = _last_crop_time.get(tracker_id, 0)
    if now - last >= SKIP_INTERVAL_SEC:
        _last_crop_time[tracker_id] = now
        return True
    return False


# ==============================================================================
# Probe callback — chạy mỗi frame, crop biển số
# ==============================================================================
def osd_sink_pad_buffer_probe(pad, info, u_data):
    global frame_counter

    gst_buffer = info.get_buffer()
    if not gst_buffer:
        return Gst.PadProbeReturn.OK

    batch_meta = pyds.gst_buffer_get_nvds_batch_meta(hash(gst_buffer))
    if not batch_meta:
        return Gst.PadProbeReturn.OK

    l_frame = batch_meta.frame_meta_list
    while l_frame is not None:
        try:
            frame_meta = pyds.NvDsFrameMeta.cast(l_frame.data)
        except StopIteration:
            break

        frame_number = frame_meta.frame_num
        source_id = frame_meta.source_id

        # Lấy frame surface → numpy RGBA
        n_frame = pyds.get_nvds_buf_surface(hash(gst_buffer), frame_meta.batch_id)
        frame_image = np.array(n_frame, copy=True, order="C")

        l_obj = frame_meta.obj_meta_list
        while l_obj is not None:
            try:
                obj_meta = pyds.NvDsObjectMeta.cast(l_obj.data)
            except StopIteration:
                break

            confidence = obj_meta.confidence
            class_id = obj_meta.class_id
            tracker_id = obj_meta.object_id

            rect = obj_meta.rect_params
            left = int(rect.left)
            top = int(rect.top)
            width = int(rect.width)
            height = int(rect.height)

            if (confidence >= MIN_CONFIDENCE
                    and width >= MIN_BOX_WIDTH
                    and height >= MIN_BOX_HEIGHT
                    and _should_crop(tracker_id)):

                img_h, img_w = frame_image.shape[:2]
                x1 = max(0, left)
                y1 = max(0, top)
                x2 = min(img_w, left + width)
                y2 = min(img_h, top + height)

                if x2 > x1 and y2 > y1:
                    crop = frame_image[y1:y2, x1:x2]
                    if crop.shape[2] == 4:
                        crop_bgr = cv2.cvtColor(crop, cv2.COLOR_RGBA2BGR)
                    else:
                        crop_bgr = crop

                    label = LABELS[class_id] if class_id < len(LABELS) else f"cls{class_id}"
                    fname = (f"stream{source_id}_frame{frame_number}"
                             f"_id{tracker_id}_{label}"
                             f"_conf{confidence:.2f}.jpg")
                    fpath = os.path.join(OUTPUT_FOLDER, fname)
                    cv2.imwrite(fpath, crop_bgr)

            try:
                l_obj = l_obj.next
            except StopIteration:
                break

        frame_counter += 1
        if frame_counter % 100 == 0:
            n_files = len([f for f in os.listdir(OUTPUT_FOLDER) if f.endswith(".jpg")])
            print(f"[INFO] Frame {frame_counter} | Plates saved: {n_files}")

        try:
            l_frame = l_frame.next
        except StopIteration:
            break

    return Gst.PadProbeReturn.OK


# ==============================================================================
# Parse deepstream_app_config.txt
# ==============================================================================
def parse_config(config_path):
    cfg = configparser.ConfigParser()
    cfg.read(config_path)
    s = {}

    # [source0] — RTSP cam
    if cfg.has_section("source0"):
        s["source_type"] = cfg.getint("source0", "type", fallback=4)
        s["uri"] = cfg.get("source0", "uri", fallback="")
        s["latency"] = cfg.getint("source0", "latency", fallback=200)
        s["gpu_id"] = cfg.getint("source0", "gpu-id", fallback=0)

    # [streammux]
    if cfg.has_section("streammux"):
        s["mux_width"] = cfg.getint("streammux", "width", fallback=1280)
        s["mux_height"] = cfg.getint("streammux", "height", fallback=720)
        s["mux_batch"] = cfg.getint("streammux", "batch-size", fallback=1)
        s["live_source"] = cfg.getint("streammux", "live-source", fallback=1)
        s["mux_timeout"] = cfg.getint("streammux", "batched-push-timeout", fallback=40000)
        s["mux_gpu"] = cfg.getint("streammux", "gpu-id", fallback=0)

    # [primary-gie]
    if cfg.has_section("primary-gie"):
        s["gie_config"] = cfg.get("primary-gie", "config-file",
                                   fallback="config_infer_primary_yoloV8.txt")
        s["gie_engine"] = cfg.get("primary-gie", "model-engine-file", fallback="best.engine")
        s["gie_batch"] = cfg.getint("primary-gie", "batch-size", fallback=1)
        s["gie_gpu"] = cfg.getint("primary-gie", "gpu-id", fallback=0)

    # [tracker]
    if cfg.has_section("tracker"):
        s["tracker_enable"] = cfg.getboolean("tracker", "enable", fallback=True)
        s["tracker_w"] = cfg.getint("tracker", "tracker-width", fallback=640)
        s["tracker_h"] = cfg.getint("tracker", "tracker-height", fallback=480)
        s["tracker_lib"] = cfg.get("tracker", "ll-lib-file",
            fallback="/opt/nvidia/deepstream/deepstream-7.1/lib/libnvds_nvmultiobjecttracker.so")
        s["tracker_cfg"] = cfg.get("tracker", "ll-config-file", fallback="")

    # [sink0]
    if cfg.has_section("sink0"):
        s["sink_type"] = cfg.getint("sink0", "type", fallback=3)

    # [img-save] — crop settings
    if cfg.has_section("img-save"):
        s["crop_enable"] = cfg.getboolean("img-save", "enable", fallback=True)
        s["output_folder"] = cfg.get("img-save", "output-folder-path", fallback="plates")
        s["skip_sec"] = cfg.getint("img-save", "second-to-skip-interval", fallback=2)
        s["min_conf"] = cfg.getfloat("img-save", "min-confidence", fallback=0.3)
        s["min_w"] = cfg.getint("img-save", "min-box-width", fallback=50)
        s["min_h"] = cfg.getint("img-save", "min-box-height", fallback=20)

    return s


# ==============================================================================
# GStreamer helper
# ==============================================================================
def make_elm(factory, name):
    e = Gst.ElementFactory.make(factory, name)
    if not e:
        sys.exit(f"[ERROR] Không tạo được element: {factory} ({name})")
    return e


def cb_newpad(decodebin, decoder_src_pad, streammux):
    """Khi uridecodebin tạo pad video mới → link vào streammux sink_0."""
    caps = decoder_src_pad.get_current_caps()
    if not caps:
        return
    gststruct = caps.get_structure(0)
    gstname = gststruct.get_name()

    if gstname.find("video") != -1:
        sinkpad = streammux.get_request_pad("sink_0")
        if sinkpad and not sinkpad.is_linked():
            ret = decoder_src_pad.link(sinkpad)
            if ret == Gst.PadLinkReturn.OK:
                print(f"[INFO] Linked decoder → streammux ({gstname})")
            else:
                print(f"[ERROR] Link decoder → streammux FAILED: {ret}")
    else:
        print(f"[INFO] Ignoring non-video pad: {gstname}")


def cb_child_added(child_proxy, obj, name, latency):
    """Set latency trên rtspsrc bên trong uridecodebin."""
    if "rtspsrc" in name:
        print(f"[INFO] Set RTSP source latency={latency}ms trên {name}")
        obj.set_property("latency", latency)
        obj.set_property("drop-on-latency", True)


# ==============================================================================
# Build Pipeline — đúng cho RTSP camera Hikvision + YOLOv8 + NvDCF
# ==============================================================================
def build_pipeline(args, settings):
    global OUTPUT_FOLDER, MIN_CONFIDENCE, MIN_BOX_WIDTH, MIN_BOX_HEIGHT, SKIP_INTERVAL_SEC

    # Apply crop settings từ config
    OUTPUT_FOLDER = settings.get("output_folder", OUTPUT_FOLDER)
    MIN_CONFIDENCE = settings.get("min_conf", MIN_CONFIDENCE)
    MIN_BOX_WIDTH = settings.get("min_w", MIN_BOX_WIDTH)
    MIN_BOX_HEIGHT = settings.get("min_h", MIN_BOX_HEIGHT)
    SKIP_INTERVAL_SEC = settings.get("skip_sec", SKIP_INTERVAL_SEC)

    os.makedirs(OUTPUT_FOLDER, exist_ok=True)

    # Source URI (từ config hoặc CLI override)
    uri = args.source if args.source else settings.get("uri", "")
    if not uri:
        sys.exit("[ERROR] Không có source URI! Kiểm tra [source0] uri trong config.")

    latency = settings.get("latency", 200)
    is_live = uri.startswith("rtsp://")

    print(f"[INFO] Source: {uri}")
    print(f"[INFO] Live: {is_live}, Latency: {latency}ms")

    # ======== Init GStreamer ========
    Gst.init(None)
    pipeline = Gst.Pipeline()

    # ---- 1. Streammux ----
    streammux = make_elm("nvstreammux", "Stream-muxer")
    streammux.set_property("batch-size", settings.get("mux_batch", 1))
    streammux.set_property("width", settings.get("mux_width", 1280))
    streammux.set_property("height", settings.get("mux_height", 720))
    streammux.set_property("batched-push-timeout", settings.get("mux_timeout", 40000))
    streammux.set_property("gpu-id", settings.get("mux_gpu", 0))
    streammux.set_property("nvbuf-memory-type", 0)
    if is_live:
        streammux.set_property("live-source", 1)
    pipeline.add(streammux)

    # ---- 2. Source: uridecodebin (xử lý RTSP / file tự động) ----
    source = make_elm("uridecodebin", "uri-decode-bin")
    source.set_property("uri", uri)
    source.connect("pad-added", cb_newpad, streammux)
    source.connect("child-added", cb_child_added, latency)
    pipeline.add(source)

    # ---- 3. Primary GIE: nvinfer + YOLOv8 custom parser ----
    pgie = make_elm("nvinfer", "primary-nvinfer")
    gie_config = settings.get("gie_config", "config_infer_primary_yoloV8.txt")
    if not os.path.isabs(gie_config):
        gie_config = os.path.join(os.getcwd(), gie_config)
    if not os.path.exists(gie_config):
        sys.exit(f"[ERROR] GIE config không tồn tại: {gie_config}")
    pgie.set_property("config-file-path", gie_config)
    pgie.set_property("batch-size", settings.get("gie_batch", 1))

    engine = settings.get("gie_engine", "best.engine")
    if not os.path.isabs(engine):
        engine = os.path.join(os.getcwd(), engine)
    if os.path.exists(engine):
        pgie.set_property("model-engine-file", engine)
        print(f"[INFO] Engine: {engine}")
    else:
        print(f"[WARN] Engine không tìm thấy: {engine} — nvinfer sẽ tự build")
    pipeline.add(pgie)

    # ---- 4. Tracker: NvDCF (DeepStream 7.1) ----
    tracker = None
    if settings.get("tracker_enable", True):
        tracker = make_elm("nvtracker", "tracker")
        tracker.set_property("tracker-width", settings.get("tracker_w", 640))
        tracker.set_property("tracker-height", settings.get("tracker_h", 480))
        tracker.set_property("gpu-id", 0)

        tracker_lib = settings.get("tracker_lib", "")
        if tracker_lib and os.path.exists(tracker_lib):
            tracker.set_property("ll-lib-file", tracker_lib)
        else:
            # Auto-detect DeepStream version
            for ver in ["deepstream-7.1", "deepstream-7.0", "deepstream-6.4", "deepstream"]:
                path = f"/opt/nvidia/deepstream/{ver}/lib/libnvds_nvmultiobjecttracker.so"
                if os.path.exists(path):
                    tracker.set_property("ll-lib-file", path)
                    print(f"[INFO] Tracker lib: {path}")
                    break

        tracker_cfg = settings.get("tracker_cfg", "")
        if tracker_cfg and os.path.exists(tracker_cfg):
            tracker.set_property("ll-config-file", tracker_cfg)
        pipeline.add(tracker)

    # ---- 5. nvvideoconvert → RGBA (cần thiết cho pyds.get_nvds_buf_surface) ----
    nvvidconv = make_elm("nvvideoconvert", "convertor")
    nvvidconv.set_property("gpu-id", 0)
    pipeline.add(nvvidconv)

    capsfilter = make_elm("capsfilter", "caps-filter")
    caps = Gst.Caps.from_string("video/x-raw(memory:NVMM), format=RGBA")
    capsfilter.set_property("caps", caps)
    pipeline.add(capsfilter)

    # ---- 6. OSD ----
    nvosd = make_elm("nvdsosd", "onscreendisplay")
    nvosd.set_property("process-mode", 0)
    nvosd.set_property("display-text", 1)
    pipeline.add(nvosd)

    # ---- 7. Sink ----
    no_display = args.no_display
    if no_display:
        sink = make_elm("fakesink", "fakesink")
        print("[INFO] Headless mode — fakesink")
    else:
        try:
            sink = make_elm("nveglglessink", "nvvideo-renderer")
            print("[INFO] Display: nveglglessink (Jetson)")
        except SystemExit:
            print("[WARN] nveglglessink không có → dùng fakesink")
            sink = make_elm("fakesink", "fakesink")
            no_display = True
    sink.set_property("sync", 0)
    pipeline.add(sink)

    # ======== LINK ========
    # streammux → pgie → tracker → nvvidconv → capsfilter(RGBA) → nvosd → sink
    streammux.link(pgie)
    if tracker:
        pgie.link(tracker)
        tracker.link(nvvidconv)
    else:
        pgie.link(nvvidconv)
    nvvidconv.link(capsfilter)
    capsfilter.link(nvosd)
    nvosd.link(sink)

    # ======== Probe crop ========
    osdsinkpad = nvosd.get_static_pad("sink")
    if not osdsinkpad:
        sys.exit("[ERROR] Không lấy được OSD sink pad")
    osdsinkpad.add_probe(Gst.PadProbeType.BUFFER, osd_sink_pad_buffer_probe, 0)
    print("[INFO] Probe crop attached — biển số sẽ được crop tự động.")

    return pipeline


# ==============================================================================
# Main
# ==============================================================================
def bus_call(bus, message, loop):
    t = message.type
    if t == Gst.MessageType.EOS:
        print("[INFO] End-of-stream")
        loop.quit()
    elif t == Gst.MessageType.WARNING:
        err, debug = message.parse_warning()
        print(f"[WARN] {err}: {debug}")
    elif t == Gst.MessageType.ERROR:
        err, debug = message.parse_error()
        print(f"[ERROR] {err}: {debug}")
        loop.quit()
    return True


def main():
    parser = argparse.ArgumentParser(description="DeepStream Plate Detection + Crop (RTSP)")
    parser.add_argument("-c", "--config", default="deepstream_app_config.txt",
                        help="Path to deepstream_app_config.txt")
    parser.add_argument("--source", default=None,
                        help="Override source URI (rtsp://...)")
    parser.add_argument("--no-display", action="store_true",
                        help="Không hiển thị (headless)")
    parser.add_argument("--output-dir", default=None,
                        help="Override output folder")
    parser.add_argument("--skip-sec", type=int, default=None,
                        help="Giây giữa 2 lần crop cùng tracker_id")
    parser.add_argument("--min-conf", type=float, default=None,
                        help="Confidence tối thiểu")
    args = parser.parse_args()

    # Resolve config path
    if not os.path.isabs(args.config):
        args.config = os.path.join(os.path.dirname(os.path.abspath(__file__)), args.config)
    if not os.path.exists(args.config):
        sys.exit(f"[ERROR] Không tìm thấy: {args.config}")

    # cd vào thư mục config (để relative paths hoạt động)
    config_dir = os.path.dirname(os.path.abspath(args.config))
    os.chdir(config_dir)
    print(f"[INFO] Working dir: {config_dir}")

    # Parse config
    settings = parse_config(args.config)

    # CLI overrides
    if args.output_dir:
        settings["output_folder"] = args.output_dir
    if args.skip_sec is not None:
        settings["skip_sec"] = args.skip_sec
    if args.min_conf is not None:
        settings["min_conf"] = args.min_conf

    uri = args.source or settings.get("uri", "N/A")

    print("=" * 60)
    print("  DeepStream License Plate Detection + Crop")
    print("=" * 60)
    print(f"  RTSP cam  : {uri}")
    print(f"  GIE config: {settings.get('gie_config')}")
    print(f"  Engine    : {settings.get('gie_engine')}")
    print(f"  Parser    : NvDsInferParseYoloV8 (custom)")
    print(f"  Classes   : {LABELS}")
    print(f"  Tracker   : NvDCF ({'ON' if settings.get('tracker_enable') else 'OFF'})")
    print(f"  Mux       : {settings.get('mux_width')}x{settings.get('mux_height')}")
    print(f"  Output    : {settings.get('output_folder', OUTPUT_FOLDER)}")
    print(f"  Min conf  : {settings.get('min_conf', MIN_CONFIDENCE)}")
    print(f"  Skip sec  : {settings.get('skip_sec', SKIP_INTERVAL_SEC)}")
    print(f"  Display   : {'OFF' if args.no_display else 'ON'}")
    print("=" * 60)

    pipeline = build_pipeline(args, settings)

    loop = GLib.MainLoop()
    bus = pipeline.get_bus()
    bus.add_signal_watch()
    bus.connect("message", bus_call, loop)

    print("[INFO] Starting pipeline ...")
    pipeline.set_state(Gst.State.PLAYING)

    try:
        loop.run()
    except KeyboardInterrupt:
        print("\n[INFO] Dừng bởi Ctrl+C")
    finally:
        pipeline.set_state(Gst.State.NULL)
        print("[INFO] Pipeline stopped.")
        try:
            n = len([f for f in os.listdir(OUTPUT_FOLDER) if f.endswith(".jpg")])
            print(f"[INFO] Tổng ảnh biển số: {n}")
        except:
            pass


if __name__ == "__main__":
    main()
