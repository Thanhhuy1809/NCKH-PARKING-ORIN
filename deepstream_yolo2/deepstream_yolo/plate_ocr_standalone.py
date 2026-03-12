#!/usr/bin/env python3
"""
License Plate Detection + OCR - Standalone Python Script
Đọc trực tiếp từ RTSP, detect bằng TensorRT, OCR bằng PaddleOCR
Không cần DeepStream
"""

import cv2
import numpy as np
import time
import json
import os
from datetime import datetime

# ==================== CẤU HÌNH ====================
RTSP_URL = "rtsp://admin:To%40200519@192.168.1.32:554/Streaming/Channels/102"
ENGINE_PATH = "/home/jetson/deepstream_yolo/best.engine"

# Ngưỡng detect
CONF_THRESHOLD = 0.25
NMS_THRESHOLD = 0.45

# Model input size
INPUT_WIDTH = 640
INPUT_HEIGHT = 640

# Classes
CLASS_NAMES = ["BSD", "BSV"]  # Biển sáng dài, Biển sáng vuông

# Gửi server
SEND_TO_SERVER = False
WEB_SERVER_URL = "http://your-server:5000/api/plate"

# Thời gian chờ giữa các lần OCR cùng 1 biển (giây)
OCR_COOLDOWN = 3.0

# Hiển thị video
SHOW_VIDEO = True

# ==================== LOAD YOLO ====================
YOLO_AVAILABLE = False
YOLO_MODEL = None

try:
    from ultralytics import YOLO
    YOLO_AVAILABLE = True
    print("[INFO] Ultralytics YOLO available")
except ImportError:
    print("[WARNING] Ultralytics not installed. Run: pip3 install ultralytics")

# ==================== LOAD PADDLEOCR ====================
try:
    from paddleocr import PaddleOCR
    ocr_engine = PaddleOCR(
        use_angle_cls=True,
        lang='en',
        use_gpu=True,
        show_log=False,
        det_db_thresh=0.3,
        det_db_box_thresh=0.5,
        rec_batch_num=1
    )
    print("[INFO] PaddleOCR loaded")
except Exception as e:
    print(f"[ERROR] Cannot load PaddleOCR: {e}")
    ocr_engine = None

# ==================== YOLO DETECTOR (Simple) ====================
class YOLODetector:
    def __init__(self, model_path):
        print(f"[INFO] Loading YOLO model: {model_path}")
        self.model = YOLO(model_path)
        print("[INFO] Model loaded successfully")
    
    def detect(self, frame):
        """Run detection and return list of (box, conf, class_id)"""
        results = self.model.predict(frame, conf=CONF_THRESHOLD, verbose=False)
        
        detections = []
        for r in results:
            if r.boxes is not None:
                for box in r.boxes:
                    x1, y1, x2, y2 = box.xyxy[0].cpu().numpy()
                    conf = float(box.conf[0])
                    class_id = int(box.cls[0])
                    
                    # Convert to x, y, w, h format
                    x, y = int(x1), int(y1)
                    w, h = int(x2 - x1), int(y2 - y1)
                    
                    detections.append(([x, y, w, h], conf, class_id))
        
        return detections

# ==================== OCR FUNCTIONS ====================
def clean_plate_text(text):
    """Làm sạch text biển số"""
    # Loại bỏ ký tự đặc biệt, giữ lại chữ và số
    import re
    text = text.upper().strip()
    text = re.sub(r'[^A-Z0-9\-\.]', '', text)
    return text

def do_ocr(image):
    """Chạy OCR trên ảnh biển số"""
    if ocr_engine is None:
        return ""
    
    try:
        result = ocr_engine.ocr(image, cls=True)
        
        if result and result[0]:
            texts = []
            for line in result[0]:
                if line and len(line) > 1:
                    text = line[1][0]
                    conf = line[1][1]
                    if conf > 0.5:
                        texts.append(text)
            
            full_text = ' '.join(texts)
            return clean_plate_text(full_text)
    except Exception as e:
        print(f"[OCR ERROR] {e}")
    
    return ""

# ==================== MAIN ====================
def main():
    print("=" * 60)
    print("LICENSE PLATE DETECTION + OCR")
    print("=" * 60)
    
    # Check YOLO
    if not YOLO_AVAILABLE:
        print("[ERROR] Ultralytics not installed!")
        print("        Run: pip3 install ultralytics")
        return
    
    # Check engine file exists
    if not os.path.exists(ENGINE_PATH):
        print(f"[ERROR] Cannot find model: {ENGINE_PATH}")
        print("        Check the ENGINE_PATH in script")
        return
    
    # Load YOLO model
    try:
        detector = YOLODetector(ENGINE_PATH)
    except Exception as e:
        print(f"[ERROR] Cannot load model: {e}")
        return
    
    # Open RTSP stream
    print(f"[INFO] Connecting to: {RTSP_URL}")
    cap = cv2.VideoCapture(RTSP_URL)
    
    if not cap.isOpened():
        print("[ERROR] Cannot open RTSP stream")
        return
    
    print("[INFO] Stream opened successfully")
    print("[INFO] Press 'q' to quit")
    print("=" * 60)
    
    # Track plates to avoid duplicate OCR
    recent_plates = {}  # {plate_text: last_time}
    
    frame_count = 0
    fps_start = time.time()
    
    while True:
        ret, frame = cap.read()
        if not ret:
            print("[WARNING] Frame read failed, reconnecting...")
            cap.release()
            time.sleep(1)
            cap = cv2.VideoCapture(RTSP_URL)
            continue
        
        frame_count += 1
        
        # Skip frames for performance (process every 3rd frame)
        if frame_count % 3 != 0:
            continue
        
        # Detect plates
        detections = detector.detect(frame)
        
        # Process each detection
        for (box, conf, class_id) in detections:
            x, y, w, h = box
            
            # Crop license plate with padding
            pad_x = int(w * 0.05)
            pad_y = int(h * 0.05)
            x1 = max(0, x - pad_x)
            y1 = max(0, y - pad_y)
            x2 = min(frame.shape[1], x + w + pad_x)
            y2 = min(frame.shape[0], y + h + pad_y)
            
            plate_img = frame[y1:y2, x1:x2]
            
            if plate_img.size == 0:
                continue
            
            # OCR
            plate_text = do_ocr(plate_img)
            
            if plate_text and len(plate_text) >= 4:
                current_time = time.time()
                
                # Check cooldown
                if plate_text in recent_plates:
                    if current_time - recent_plates[plate_text] < OCR_COOLDOWN:
                        continue
                
                recent_plates[plate_text] = current_time
                
                # Output result
                timestamp = datetime.now().strftime("%Y-%m-%d %H:%M:%S")
                class_name = CLASS_NAMES[class_id] if class_id < len(CLASS_NAMES) else "Unknown"
                
                result = {
                    "timestamp": timestamp,
                    "plate_number": plate_text,
                    "plate_type": class_name,
                    "confidence": round(conf, 3)
                }
                
                print("\n" + "=" * 50)
                print(f"🚗 BIỂN SỐ: {plate_text}")
                print(f"   Loại: {class_name}")
                print(f"   Độ tin cậy: {conf:.2%}")
                print(f"   Thời gian: {timestamp}")
                print("=" * 50)
                print(f"JSON: {json.dumps(result, ensure_ascii=False)}")
                
                # Send to server if enabled
                if SEND_TO_SERVER and WEB_SERVER_URL:
                    try:
                        import requests
                        response = requests.post(WEB_SERVER_URL, json=result, timeout=5)
                        print(f"[SERVER] Sent: {response.status_code}")
                    except Exception as e:
                        print(f"[SERVER ERROR] {e}")
            
            # Draw on frame
            if SHOW_VIDEO:
                color = (0, 255, 0)
                cv2.rectangle(frame, (x, y), (x + w, y + h), color, 2)
                
                label = f"{CLASS_NAMES[class_id]}: {conf:.2f}"
                if plate_text:
                    label += f" | {plate_text}"
                
                cv2.putText(frame, label, (x, y - 10), 
                           cv2.FONT_HERSHEY_SIMPLEX, 0.6, color, 2)
        
        # Show FPS
        if frame_count % 30 == 0:
            fps = 30 / (time.time() - fps_start)
            fps_start = time.time()
            if SHOW_VIDEO:
                cv2.putText(frame, f"FPS: {fps:.1f}", (10, 30),
                           cv2.FONT_HERSHEY_SIMPLEX, 1, (0, 255, 0), 2)
        
        # Display
        if SHOW_VIDEO:
            cv2.imshow("License Plate Detection", frame)
            
            key = cv2.waitKey(1) & 0xFF
            if key == ord('q'):
                break
    
    cap.release()
    cv2.destroyAllWindows()
    print("\n[INFO] Done")

if __name__ == "__main__":
    main()

