#!/usr/bin/env python3
"""
DeepStream License Plate Recognition - Simple Version
Detect → Crop → OCR → Print result
"""

import sys
import os
from pathlib import Path

# Clean sys.path to avoid conflicts
script_dir = Path(__file__).resolve().parent
if str(script_dir) in sys.path:
    sys.path.remove(str(script_dir))

# Import GStreamer first
import gi
gi.require_version('Gst', '1.0')
from gi.repository import Gst, GLib

import cv2
import numpy as np

# Add DeepStream Python path and import pyds
sys.path.append('/opt/nvidia/deepstream/deepstream/lib')

try:
    import pyds
except:
    try:
        import pyds_ext as pyds
    except:
        print("ERROR: Cannot import pyds. Install with:")
        print("  python3.8 -m pip install pyds-ext")
        sys.exit(1)

# Import PaddleOCR
try:
    from paddleocr import PaddleOCR
    ocr = PaddleOCR(use_angle_cls=False, lang='en', use_gpu=True, show_log=False)
except:
    print("ERROR: Cannot import PaddleOCR. Install with:")
    print("  pip3 install paddleocr paddlepaddle-gpu")
    sys.exit(1)

# Config
RTSP_URL = "rtsp://admin:To%40200519@192.168.1.14:554/Streaming/Channels/102"
MODEL_ENGINE = "best.engine"
MODEL_CONFIG = "config_infer_primary_yoloV8.txt"
CONFIDENCE_THRESHOLD = 0.3
TRACKER_LIB = "/opt/nvidia/deepstream/deepstream-7.1/lib/libnvds_nvmultiobjecttracker.so"

# Global variables
frame_count = 0
last_ocr_time = {}  # track_id -> timestamp

def osd_sink_pad_buffer_probe(pad, info, u_data):
    """Probe function to get buffer and do OCR"""
    global frame_count, last_ocr_time
    
    gst_buffer = info.get_buffer()
    if not gst_buffer:
        return Gst.PadProbeReturn.OK

    # Get batch metadata
    batch_meta = pyds.gst_buffer_get_nvds_batch_meta(hash(gst_buffer))
    if not batch_meta:
        return Gst.PadProbeReturn.OK
    
    l_frame = batch_meta.frame_meta_list
    while l_frame is not None:
        try:
            frame_meta = pyds.NvDsFrameMeta.cast(l_frame.data)
        except StopIteration:
            break
            
        frame_count += 1
        
        # Get frame as numpy array
        try:
            frame_surface = pyds.get_nvds_buf_surface(hash(gst_buffer), frame_meta.batch_id)
        except:
            try:
                l_frame = l_frame.next
            except StopIteration:
                break
            continue
        
        # Process objects
        l_obj = frame_meta.obj_meta_list
        while l_obj is not None:
            try:
                obj_meta = pyds.NvDsObjectMeta.cast(l_obj.data)
            except StopIteration:
                break
            
            # Check confidence
            confidence = obj_meta.confidence if hasattr(obj_meta, 'confidence') else 0.0
            if confidence < CONFIDENCE_THRESHOLD:
                try:
                    l_obj = l_obj.next
                except StopIteration:
                    break
                continue
            
            # Get bounding box
            rect = obj_meta.rect_params
            x1 = int(rect.left)
            y1 = int(rect.top)
            x2 = int(rect.left + rect.width)
            y2 = int(rect.top + rect.height)
            
            # Clamp coordinates
            h, w = frame_surface.shape[:2]
            x1, y1 = max(0, x1), max(0, y1)
            x2, y2 = min(w, x2), min(h, y2)
            
            if x2 <= x1 or y2 <= y1:
                try:
                    l_obj = l_obj.next
                except StopIteration:
                    break
                continue
            
            # Crop plate region
            crop = frame_surface[y1:y2, x1:x2]
            crop_bgr = cv2.cvtColor(crop, cv2.COLOR_RGBA2BGR)
            
            # OCR with time throttling
            track_id = obj_meta.object_id
            import time
            now = time.time()
            
            # Only OCR once per 2 seconds per track
            if track_id not in last_ocr_time or (now - last_ocr_time[track_id]) > 2.0:
                try:
                    result = ocr.ocr(crop_bgr, det=False, rec=True, cls=False)
                    if result and result[0]:
                        text = ''.join([line[0] for line in result[0]])
                        print(f"[PLATE] Frame {frame_count} | Track {track_id} | Conf {confidence:.2f} | Text: {text}")
                        last_ocr_time[track_id] = now
                except Exception as e:
                    print(f"[ERROR] OCR failed: {e}")
            
            try:
                l_obj = l_obj.next
            except StopIteration:
                break
        
        try:
            l_frame = l_frame.next
        except StopIteration:
            break
    
    return Gst.PadProbeReturn.OK


def main():
    # Initialize GStreamer
    Gst.init(None)
    
    print("[INFO] Creating pipeline...")
    
    # Create pipeline
    pipeline = Gst.Pipeline()
    
    # Source
    source = Gst.ElementFactory.make("rtspsrc", "source")
    source.set_property("location", RTSP_URL)
    source.set_property("latency", 200)
    
    # Depayloader
    rtph264depay = Gst.ElementFactory.make("rtph264depay", "rtph264depay")
    h264parse = Gst.ElementFactory.make("h264parse", "h264parse")
    decoder = Gst.ElementFactory.make("nvv4l2decoder", "decoder")
    
    # Streammux
    streammux = Gst.ElementFactory.make("nvstreammux", "streammux")
    streammux.set_property("width", 1280)
    streammux.set_property("height", 720)
    streammux.set_property("batch-size", 1)
    streammux.set_property("live-source", 1)
    
    # Primary inference
    pgie = Gst.ElementFactory.make("nvinfer", "pgie")
    pgie.set_property("config-file-path", MODEL_CONFIG)
    if Path(MODEL_ENGINE).exists():
        pgie.set_property("model-engine-file", MODEL_ENGINE)
    
    # Tracker
    tracker = Gst.ElementFactory.make("nvtracker", "tracker")
    tracker.set_property("ll-lib-file", TRACKER_LIB)
    tracker.set_property("tracker-width", 640)
    tracker.set_property("tracker-height", 480)
    
    # Video converter
    nvvidconv = Gst.ElementFactory.make("nvvideoconvert", "nvvidconv")
    
    # Caps filter for RGBA
    caps = Gst.Caps.from_string("video/x-raw(memory:NVMM), format=RGBA")
    capsfilter = Gst.ElementFactory.make("capsfilter", "capsfilter")
    capsfilter.set_property("caps", caps)
    
    # OSD
    nvosd = Gst.ElementFactory.make("nvdsosd", "nvosd")
    
    # Sink (fakesink - no display needed)
    sink = Gst.ElementFactory.make("fakesink", "sink")
    
    # Add elements to pipeline
    pipeline.add(source)
    pipeline.add(rtph264depay)
    pipeline.add(h264parse)
    pipeline.add(decoder)
    pipeline.add(streammux)
    pipeline.add(pgie)
    pipeline.add(tracker)
    pipeline.add(nvvidconv)
    pipeline.add(capsfilter)
    pipeline.add(nvosd)
    pipeline.add(sink)
    
    # Link elements
    rtph264depay.link(h264parse)
    h264parse.link(decoder)
    
    # Link decoder to streammux (via pad)
    sinkpad = streammux.get_request_pad("sink_0")
    srcpad = decoder.get_static_pad("src")
    srcpad.link(sinkpad)
    
    # Link rest of pipeline
    streammux.link(pgie)
    pgie.link(tracker)
    tracker.link(nvvidconv)
    nvvidconv.link(capsfilter)
    capsfilter.link(nvosd)
    nvosd.link(sink)
    
    # Connect source pad-added
    def on_pad_added(src, pad):
        pad.link(rtph264depay.get_static_pad("sink"))
    
    source.connect("pad-added", on_pad_added)
    
    # Add probe to OSD sink pad
    osdsinkpad = nvosd.get_static_pad("sink")
    osdsinkpad.add_probe(Gst.PadProbeType.BUFFER, osd_sink_pad_buffer_probe, 0)
    
    # Create event loop and feed GStreamer bus messages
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
            print(f"[ERROR] {err}: {debug}")
            loop.quit()
        return True
    
    bus.connect("message", bus_call, loop)
    
    # Start pipeline
    print("[INFO] Starting pipeline...")
    print(f"[INFO] RTSP: {RTSP_URL}")
    print(f"[INFO] Model: {MODEL_ENGINE}")
    print(f"[INFO] Press Ctrl+C to stop")
    print("-" * 60)
    
    pipeline.set_state(Gst.State.PLAYING)
    
    try:
        loop.run()
    except KeyboardInterrupt:
        print("\n[INFO] Stopping...")
    
    # Cleanup
    pipeline.set_state(Gst.State.NULL)
    print("[INFO] Done")


if __name__ == '__main__':
    sys.exit(main())
