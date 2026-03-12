#!/usr/bin/env python3
"""
DeepStream License Plate Recognition with PaddleOCR
Real-time detection + OCR for parking lot system
"""

import sys
import gi
gi.require_version('Gst', '1.0')
from gi.repository import Gst, GLib
import numpy as np
import cv2
from datetime import datetime

# PaddleOCR - sẽ import sau khi cài
try:
    from paddleocr import PaddleOCR
    ocr = PaddleOCR(use_angle_cls=True, lang='en', use_gpu=True, show_log=False)
    print("✅ PaddleOCR loaded successfully")
except ImportError:
    ocr = None
    print("⚠️ PaddleOCR not installed. Run: pip install paddleocr")

import pyds

# Config
PGIE_CONFIG_FILE = "config_infer_primary_yoloV8.txt"
RTSP_URI = "rtsp://admin:To%40200519@192.168.1.32:554/Streaming/Channels/102"
MUXER_WIDTH = 1280
MUXER_HEIGHT = 720

# Lưu biển số đã đọc (tránh đọc trùng)
detected_plates = {}
PLATE_COOLDOWN = 5  # Không đọc lại biển số trong 5 giây


def ocr_plate(plate_image):
    """Đọc text từ ảnh biển số bằng PaddleOCR"""
    if ocr is None:
        return None
    
    try:
        result = ocr.ocr(plate_image, cls=True)
        if result and result[0]:
            texts = [line[1][0] for line in result[0]]
            plate_text = ''.join(texts).replace(' ', '').upper()
            return plate_text
    except Exception as e:
        print(f"OCR Error: {e}")
    return None


def osd_sink_pad_buffer_probe(pad, info, u_data):
    """
    Probe function - được gọi mỗi frame
    Lấy bbox biển số → Crop → OCR → Hiển thị
    """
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

        l_obj = frame_meta.obj_meta_list
        
        while l_obj is not None:
            try:
                obj_meta = pyds.NvDsObjectMeta.cast(l_obj.data)
            except StopIteration:
                break

            # Lấy bbox
            rect = obj_meta.rect_params
            left = int(rect.left)
            top = int(rect.top)
            width = int(rect.width)
            height = int(rect.height)
            confidence = obj_meta.confidence
            class_id = obj_meta.class_id

            # Crop biển số từ frame
            # Cần lấy frame data từ buffer
            n_frame = pyds.get_nvds_buf_surface(hash(gst_buffer), frame_meta.batch_id)
            
            if n_frame is not None:
                # Crop vùng biển số
                plate_crop = n_frame[top:top+height, left:left+width]
                
                if plate_crop.size > 0:
                    # Chuyển BGR -> RGB cho PaddleOCR
                    plate_rgb = cv2.cvtColor(plate_crop, cv2.COLOR_RGBA2RGB)
                    
                    # OCR
                    plate_text = ocr_plate(plate_rgb)
                    
                    if plate_text and len(plate_text) >= 4:
                        current_time = datetime.now()
                        
                        # Kiểm tra đã đọc biển này chưa (cooldown)
                        if plate_text not in detected_plates or \
                           (current_time - detected_plates[plate_text]).seconds > PLATE_COOLDOWN:
                            
                            detected_plates[plate_text] = current_time
                            
                            # In ra terminal
                            print(f"\n{'='*50}")
                            print(f"🚗 BIỂN SỐ DETECTED: {plate_text}")
                            print(f"   Time: {current_time.strftime('%Y-%m-%d %H:%M:%S')}")
                            print(f"   Confidence: {confidence:.2f}")
                            print(f"   Class: {'BSD' if class_id == 0 else 'BSV'}")
                            print(f"{'='*50}\n")
                            
                            # Lưu vào file log
                            with open("plates_log.txt", "a") as f:
                                f.write(f"{current_time},{plate_text},{confidence:.2f}\n")
                            
                            # Lưu ảnh crop
                            cv2.imwrite(f"crops/{plate_text}_{current_time.strftime('%H%M%S')}.jpg", plate_rgb)
                        
                        # Hiển thị text lên video
                        display_meta = pyds.nvds_acquire_display_meta_from_pool(batch_meta)
                        display_meta.num_labels = 1
                        py_nvosd_text_params = display_meta.text_params[0]
                        
                        py_nvosd_text_params.display_text = plate_text
                        py_nvosd_text_params.x_offset = left
                        py_nvosd_text_params.y_offset = max(0, top - 30)
                        py_nvosd_text_params.font_params.font_name = "Serif"
                        py_nvosd_text_params.font_params.font_size = 15
                        py_nvosd_text_params.font_params.font_color.set(1.0, 1.0, 0.0, 1.0)  # Vàng
                        py_nvosd_text_params.set_bg_clr = 1
                        py_nvosd_text_params.text_bg_clr.set(0.0, 0.0, 0.0, 0.7)  # Đen trong suốt
                        
                        pyds.nvds_add_display_meta_to_frame(frame_meta, display_meta)

            try:
                l_obj = l_obj.next
            except StopIteration:
                break

        try:
            l_frame = l_frame.next
        except StopIteration:
            break

    return Gst.PadProbeReturn.OK


def bus_call(bus, message, loop):
    """Xử lý message từ pipeline"""
    t = message.type
    if t == Gst.MessageType.EOS:
        print("End of stream")
        loop.quit()
    elif t == Gst.MessageType.ERROR:
        err, debug = message.parse_error()
        print(f"Error: {err}, {debug}")
        loop.quit()
    return True


def main():
    # Tạo folder crops nếu chưa có
    import os
    os.makedirs("crops", exist_ok=True)

    # Init GStreamer
    Gst.init(None)

    print("="*60)
    print("🚗 DEEPSTREAM LICENSE PLATE RECOGNITION")
    print("   Parking Lot System - Real-time OCR")
    print("="*60)

    # Tạo pipeline
    pipeline = Gst.Pipeline()
    if not pipeline:
        print("Failed to create pipeline")
        return

    # Source - RTSP
    source = Gst.ElementFactory.make("rtspsrc", "rtsp-source")
    source.set_property('location', RTSP_URI)
    source.set_property('latency', 200)

    # Depay + Decode
    depay = Gst.ElementFactory.make("rtph264depay", "depay")
    decoder = Gst.ElementFactory.make("nvv4l2decoder", "decoder")

    # Streammux
    streammux = Gst.ElementFactory.make("nvstreammux", "streammux")
    streammux.set_property('width', MUXER_WIDTH)
    streammux.set_property('height', MUXER_HEIGHT)
    streammux.set_property('batch-size', 1)
    streammux.set_property('batched-push-timeout', 40000)
    streammux.set_property('live-source', 1)

    # Primary GIE (YOLOv8 detect)
    pgie = Gst.ElementFactory.make("nvinfer", "primary-gie")
    pgie.set_property('config-file-path', PGIE_CONFIG_FILE)

    # Tracker (optional)
    tracker = Gst.ElementFactory.make("nvtracker", "tracker")
    tracker.set_property('ll-lib-file', '/opt/nvidia/deepstream/deepstream-7.1/lib/libnvds_nvmultiobjecttracker.so')
    tracker.set_property('ll-config-file', '/opt/nvidia/deepstream/deepstream-7.1/samples/configs/deepstream-app/config_tracker_NvDCF_perf.yml')
    tracker.set_property('tracker-width', 640)
    tracker.set_property('tracker-height', 480)

    # Converter
    nvvidconv = Gst.ElementFactory.make("nvvideoconvert", "converter")

    # OSD
    nvosd = Gst.ElementFactory.make("nvdsosd", "osd")

    # Sink - EGL (hiển thị màn hình)
    sink = Gst.ElementFactory.make("nveglglessink", "sink")
    sink.set_property('sync', 0)

    # Thêm elements vào pipeline
    pipeline.add(source)
    pipeline.add(depay)
    pipeline.add(decoder)
    pipeline.add(streammux)
    pipeline.add(pgie)
    pipeline.add(tracker)
    pipeline.add(nvvidconv)
    pipeline.add(nvosd)
    pipeline.add(sink)

    # Link RTSP source -> depay (dynamic pad)
    def on_pad_added(src, pad, depay):
        caps = pad.get_current_caps()
        if caps:
            struct = caps.get_structure(0)
            if struct.get_name().startswith("application/x-rtp"):
                pad.link(depay.get_static_pad("sink"))
    
    source.connect("pad-added", on_pad_added, depay)

    # Link elements
    depay.link(decoder)
    
    # Decoder -> Streammux (sink_0)
    srcpad = decoder.get_static_pad("src")
    sinkpad = streammux.get_request_pad("sink_0")
    srcpad.link(sinkpad)

    streammux.link(pgie)
    pgie.link(tracker)
    tracker.link(nvvidconv)
    nvvidconv.link(nvosd)
    nvosd.link(sink)

    # Thêm probe để xử lý OCR
    osdsinkpad = nvosd.get_static_pad("sink")
    osdsinkpad.add_probe(Gst.PadProbeType.BUFFER, osd_sink_pad_buffer_probe, 0)

    # Main loop
    loop = GLib.MainLoop()
    bus = pipeline.get_bus()
    bus.add_signal_watch()
    bus.connect("message", bus_call, loop)

    # Start pipeline
    print("\n🎥 Starting pipeline...")
    print(f"   RTSP: {RTSP_URI}")
    print("   Press Ctrl+C to quit\n")
    
    pipeline.set_state(Gst.State.PLAYING)

    try:
        loop.run()
    except KeyboardInterrupt:
        print("\n👋 Stopping...")
    
    pipeline.set_state(Gst.State.NULL)
    print("✅ Done!")


if __name__ == '__main__':
    main()

