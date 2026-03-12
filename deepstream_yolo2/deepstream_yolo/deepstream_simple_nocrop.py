#!/usr/bin/env python3
"""
Simple DeepStream + OCR without pyds
Uses DeepStream to save detection results, then OCR processes saved files
"""

import sys
import os
import time
import subprocess
from pathlib import Path
import threading

import gi
gi.require_version('Gst', '1.0')
from gi.repository import Gst, GLib

# Import OCR
try:
    from paddleocr import PaddleOCR
    import cv2
    import numpy as np
    ocr = PaddleOCR(use_angle_cls=False, lang='en', use_gpu=False, show_log=False)
    print("[INFO] OCR initialized")
except Exception as e:
    print(f"[ERROR] OCR failed: {e}")
    print("Try: python3.10 -m pip install paddleocr paddlepaddle")
    sys.exit(1)

# Config
RTSP_URL = "rtsp://admin:To%40200519@192.168.1.13:554/Streaming/Channels/102"
OUTPUT_DIR = "plates"

def watch_and_ocr():
    """Watch output directory for new images and run OCR"""
    output_path = Path(OUTPUT_DIR)
    output_path.mkdir(exist_ok=True)
    
    processed = set()
    
    while True:
        try:
            # Find new image files
            for img_file in output_path.glob("*.jpg"):
                if img_file.name not in processed:
                    processed.add(img_file.name)
                    
                    # Run OCR
                    try:
                        img = cv2.imread(str(img_file))
                        if img is not None:
                            result = ocr.ocr(img, det=False, rec=True, cls=False)
                            if result and result[0]:
                                text = ''.join([line[0] for line in result[0]])
                                print(f"[PLATE] {img_file.name} → {text}")
                                
                                # Save result to text file
                                txt_file = img_file.with_suffix('.txt')
                                txt_file.write_text(text)
                    except Exception as e:
                        print(f"[ERROR] OCR failed for {img_file.name}: {e}")
            
            time.sleep(1)  # Check every second
            
        except KeyboardInterrupt:
            break
        except Exception as e:
            print(f"[ERROR] Watch failed: {e}")
            time.sleep(5)

def main():
    print("[INFO] DeepStream Simple Pipeline")
    
    # Start OCR watcher in background
    ocr_thread = threading.Thread(target=watch_and_ocr, daemon=True)
    ocr_thread.start()
    
    # Create output directory
    Path(OUTPUT_DIR).mkdir(exist_ok=True)
    
    print(f"[INFO] Starting DeepStream with deepstream-app...")
    print(f"[INFO] RTSP: {RTSP_URL}")
    print(f"[INFO] Output: {OUTPUT_DIR}/")
    print(f"[INFO] Press Ctrl+C to stop")
    print("-" * 70)
    
    try:
        # Run deepstream-app with modified config for image saving
        cmd = ["deepstream-app", "-c", "deepstream_app_config.txt"]
        process = subprocess.run(cmd, check=False)
        
    except KeyboardInterrupt:
        print("\n[INFO] Stopping...")
    except Exception as e:
        print(f"[ERROR] DeepStream failed: {e}")
        print("\nTrying alternative approach...")
        
        # Alternative: Use GStreamer pipeline directly
        try:
            run_gstreamer_pipeline()
        except Exception as e2:
            print(f"[ERROR] GStreamer pipeline failed: {e2}")

def run_gstreamer_pipeline():
    """Fallback: Simple GStreamer pipeline without DeepStream"""
    print("[INFO] Running simple GStreamer pipeline...")
    
    Gst.init(None)
    
    # Simple pipeline: RTSP → decode → save frames
    pipeline_str = f"""
    rtspsrc location={RTSP_URL} latency=200 ! 
    rtph264depay ! h264parse ! nvv4l2decoder ! 
    nvvideoconvert ! 
    video/x-raw,format=I420,width=640,height=480 ! 
    videorate max-rate=1 ! 
    jpegenc ! multifilesink location={OUTPUT_DIR}/frame_%05d.jpg
    """
    
    pipeline = Gst.parse_launch(pipeline_str)
    
    # Event loop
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
            print(f"[ERROR] {err}")
            loop.quit()
        return True
    
    bus.connect("message", bus_call, loop)
    
    # Start pipeline
    pipeline.set_state(Gst.State.PLAYING)
    print("[INFO] Saving frames to plates/ directory...")
    print("[INFO] OCR will process saved frames automatically")
    
    try:
        loop.run()
    except KeyboardInterrupt:
        print("\n[INFO] Stopping...")
    
    # Cleanup
    pipeline.set_state(Gst.State.NULL)


if __name__ == '__main__':
    main()
