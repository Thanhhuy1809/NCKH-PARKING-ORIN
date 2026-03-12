#!/usr/bin/env python3
"""
License Plate Recognition GUI
Giao diện quản lý bãi đỗ xe
- Hiển thị video live từ camera
- Hiển thị ảnh biển số crop
- OCR và hiển thị text biển số
- Lịch sử xe ra vào
"""

import sys
import os
import cv2
import time
import threading
from datetime import datetime
from pathlib import Path

# GUI
from PyQt5.QtWidgets import (
    QApplication, QMainWindow, QWidget, QVBoxLayout, QHBoxLayout,
    QLabel, QPushButton, QTableWidget, QTableWidgetItem, QFrame,
    QGroupBox, QSizePolicy, QHeaderView
)
from PyQt5.QtCore import Qt, QTimer, pyqtSignal, QObject
from PyQt5.QtGui import QImage, QPixmap, QFont

# PaddleOCR
import os
os.environ['PADDLE_PDX_DISABLE_MODEL_SOURCE_CHECK'] = 'True'
try:
    from paddleocr import PaddleOCR
    ocr = PaddleOCR(use_textline_orientation=True, lang='en', device='gpu')
    print("✅ PaddleOCR loaded")
except Exception as e:
    print(f"⚠️ PaddleOCR failed: {e}")
    try:
        ocr = PaddleOCR(use_textline_orientation=True, lang='en', device='cpu')
        print("✅ PaddleOCR loaded (CPU)")
    except:
        ocr = None
        print("⚠️ PaddleOCR not available")

# ============ CONFIG ============
RTSP_URI = "rtsp://admin:To@200519@192.168.1.32:554/Streaming/Channels/102"
METADATA_FILE = "/tmp/plate_detections.txt"
CROPS_FOLDER = "crops"

# Scale: điều chỉnh nếu bbox không khớp
SCALE_X = 2.0  # 1280 / 640
SCALE_Y = 1.125  # 720 / 640
# ================================


class VideoThread(QObject):
    """Thread đọc video từ RTSP"""
    frame_ready = pyqtSignal(object)
    
    def __init__(self):
        super().__init__()
        self.running = False
        self.cap = None
    
    def start(self):
        self.running = True
        self.thread = threading.Thread(target=self._run, daemon=True)
        self.thread.start()
    
    def stop(self):
        self.running = False
        if self.cap:
            self.cap.release()
    
    def _run(self):
        self.cap = cv2.VideoCapture(RTSP_URI)
        while self.running:
            ret, frame = self.cap.read()
            if ret:
                self.frame_ready.emit(frame)
            else:
                time.sleep(0.1)
                self.cap.release()
                self.cap = cv2.VideoCapture(RTSP_URI)


class MainWindow(QMainWindow):
    def __init__(self):
        super().__init__()
        self.setWindowTitle("Hệ Thống Quản Lý Bãi Đỗ Xe")
        self.setGeometry(100, 100, 1200, 700)
        self.setStyleSheet("background-color: #1e1e1e; color: white;")
        
        # Data
        self.current_frame = None
        self.detected_plates = {}
        self.history = []
        
        # Setup UI
        self.setup_ui()
        
        # Start video thread
        self.video_thread = VideoThread()
        self.video_thread.frame_ready.connect(self.update_frame)
        self.video_thread.start()
        
        # Timer để check metadata và OCR
        self.timer = QTimer()
        self.timer.timeout.connect(self.process_detections)
        self.timer.start(200)  # Check mỗi 200ms
    
    def setup_ui(self):
        central = QWidget()
        self.setCentralWidget(central)
        main_layout = QVBoxLayout(central)
        main_layout.setSpacing(10)
        
        # === TOP: Video + Plate + Info ===
        top_layout = QHBoxLayout()
        
        # Video Live
        video_group = QGroupBox("📹 Camera Live")
        video_group.setStyleSheet("QGroupBox { font-size: 14px; font-weight: bold; }")
        video_layout = QVBoxLayout(video_group)
        self.video_label = QLabel()
        self.video_label.setMinimumSize(640, 360)
        self.video_label.setStyleSheet("background-color: #2d2d2d; border: 2px solid #444;")
        self.video_label.setAlignment(Qt.AlignCenter)
        video_layout.addWidget(self.video_label)
        top_layout.addWidget(video_group, 2)
        
        # Plate Crop
        plate_group = QGroupBox("🔍 Biển Số Detected")
        plate_group.setStyleSheet("QGroupBox { font-size: 14px; font-weight: bold; }")
        plate_layout = QVBoxLayout(plate_group)
        self.plate_label = QLabel("Chờ xe...")
        self.plate_label.setMinimumSize(300, 150)
        self.plate_label.setStyleSheet("background-color: #2d2d2d; border: 2px solid #444;")
        self.plate_label.setAlignment(Qt.AlignCenter)
        plate_layout.addWidget(self.plate_label)
        
        # Plate Text
        self.plate_text = QLabel("---")
        self.plate_text.setFont(QFont("Arial", 32, QFont.Bold))
        self.plate_text.setStyleSheet("color: #00ff00; padding: 10px;")
        self.plate_text.setAlignment(Qt.AlignCenter)
        plate_layout.addWidget(self.plate_text)
        
        # Time
        self.time_label = QLabel("")
        self.time_label.setFont(QFont("Arial", 12))
        self.time_label.setAlignment(Qt.AlignCenter)
        plate_layout.addWidget(self.time_label)
        
        # Status
        self.status_label = QLabel("")
        self.status_label.setFont(QFont("Arial", 14))
        self.status_label.setStyleSheet("color: #00ff00;")
        self.status_label.setAlignment(Qt.AlignCenter)
        plate_layout.addWidget(self.status_label)
        
        top_layout.addWidget(plate_group, 1)
        
        main_layout.addLayout(top_layout)
        
        # === BOTTOM: History Table ===
        history_group = QGroupBox("📋 Lịch Sử Xe Ra Vào")
        history_group.setStyleSheet("QGroupBox { font-size: 14px; font-weight: bold; }")
        history_layout = QVBoxLayout(history_group)
        
        self.history_table = QTableWidget()
        self.history_table.setColumnCount(5)
        self.history_table.setHorizontalHeaderLabels(["Thời Gian", "Biển Số", "Loại", "Độ Tin Cậy", "Trạng Thái"])
        self.history_table.horizontalHeader().setSectionResizeMode(QHeaderView.Stretch)
        self.history_table.setStyleSheet("""
            QTableWidget { background-color: #2d2d2d; gridline-color: #444; }
            QHeaderView::section { background-color: #3d3d3d; padding: 5px; }
        """)
        history_layout.addWidget(self.history_table)
        
        main_layout.addWidget(history_group)
        
        # === Status Bar ===
        self.statusBar().showMessage("✅ Hệ thống đang chạy | DeepStream: Active | OCR: Ready")
        self.statusBar().setStyleSheet("background-color: #2d2d2d;")
    
    def update_frame(self, frame):
        """Cập nhật video frame"""
        self.current_frame = frame
        
        # Convert to QImage
        rgb = cv2.cvtColor(frame, cv2.COLOR_BGR2RGB)
        h, w, ch = rgb.shape
        bytes_per_line = ch * w
        qt_image = QImage(rgb.data, w, h, bytes_per_line, QImage.Format_RGB888)
        
        # Scale to fit label
        pixmap = QPixmap.fromImage(qt_image)
        scaled = pixmap.scaled(self.video_label.size(), Qt.KeepAspectRatio, Qt.SmoothTransformation)
        self.video_label.setPixmap(scaled)
    
    def read_metadata(self):
        """Đọc metadata từ DeepStream"""
        detections = []
        
        if not os.path.exists(METADATA_FILE):
            return detections
        
        try:
            with open(METADATA_FILE, 'r') as f:
                lines = f.readlines()
            
            for line in lines[-5:]:
                parts = line.strip().split(',')
                if len(parts) == 7:
                    detections.append({
                        'timestamp': int(parts[0]),
                        'class_id': int(parts[1]),
                        'left': float(parts[2]),
                        'top': float(parts[3]),
                        'width': float(parts[4]),
                        'height': float(parts[5]),
                        'confidence': float(parts[6])
                    })
            
            # Clear file
            open(METADATA_FILE, 'w').close()
            
        except:
            pass
        
        return detections
    
    def ocr_plate(self, image):
        """OCR ảnh biển số"""
        if ocr is None:
            return None
        
        try:
            result = ocr.ocr(image, cls=True)
            if result and result[0]:
                texts = [line[1][0] for line in result[0]]
                plate_text = ''.join(texts).replace(' ', '').upper()
                plate_text = ''.join(c for c in plate_text if c.isalnum() or c == '-' or c == '.')
                return plate_text
        except Exception as e:
            print(f"OCR Error: {e}")
        return None
    
    def process_detections(self):
        """Xử lý detection từ DeepStream"""
        if self.current_frame is None:
            return
        
        detections = self.read_metadata()
        
        for det in detections:
            # Scale bbox
            left = int(det['left'] * SCALE_X)
            top = int(det['top'] * SCALE_Y)
            width = int(det['width'] * SCALE_X)
            height = int(det['height'] * SCALE_Y)
            
            # Clamp
            h, w = self.current_frame.shape[:2]
            left = max(0, min(left, w - 1))
            top = max(0, min(top, h - 1))
            width = min(width, w - left)
            height = min(height, h - top)
            
            if width <= 10 or height <= 10:
                continue
            
            # Crop
            plate_crop = self.current_frame[top:top+height, left:left+width]
            
            if plate_crop.size == 0:
                continue
            
            # OCR
            plate_text = self.ocr_plate(plate_crop)
            
            if plate_text and len(plate_text) >= 4:
                current_time = datetime.now()
                
                # Cooldown check
                if plate_text in self.detected_plates:
                    elapsed = (current_time - self.detected_plates[plate_text]).total_seconds()
                    if elapsed < 5:
                        continue
                
                self.detected_plates[plate_text] = current_time
                
                # Update UI
                self.show_plate(plate_crop, plate_text, det, current_time)
                
                # Add to history
                self.add_history(plate_text, det, current_time)
                
                # Save crop
                os.makedirs(CROPS_FOLDER, exist_ok=True)
                filename = f"{CROPS_FOLDER}/{plate_text}_{current_time.strftime('%H%M%S')}.jpg"
                cv2.imwrite(filename, plate_crop)
                
                break  # Chỉ xử lý 1 biển mỗi lần
    
    def show_plate(self, crop, text, det, timestamp):
        """Hiển thị biển số lên GUI"""
        # Show crop image
        rgb = cv2.cvtColor(crop, cv2.COLOR_BGR2RGB)
        h, w, ch = rgb.shape
        qt_image = QImage(rgb.data, w, h, ch * w, QImage.Format_RGB888)
        pixmap = QPixmap.fromImage(qt_image)
        scaled = pixmap.scaled(self.plate_label.size(), Qt.KeepAspectRatio, Qt.SmoothTransformation)
        self.plate_label.setPixmap(scaled)
        
        # Show text
        self.plate_text.setText(text)
        self.time_label.setText(timestamp.strftime("%Y-%m-%d %H:%M:%S"))
        
        class_name = "Biển Sáng" if det['class_id'] == 0 else "Biển Vuông"
        self.status_label.setText(f"✅ {class_name} | Độ tin cậy: {det['confidence']:.1%}")
        
        print(f"\n🚗 BIỂN SỐ: {text} | {timestamp.strftime('%H:%M:%S')}")
    
    def add_history(self, text, det, timestamp):
        """Thêm vào bảng lịch sử"""
        row = self.history_table.rowCount()
        self.history_table.insertRow(0)  # Thêm vào đầu
        
        class_name = "BSD" if det['class_id'] == 0 else "BSV"
        
        self.history_table.setItem(0, 0, QTableWidgetItem(timestamp.strftime("%H:%M:%S")))
        self.history_table.setItem(0, 1, QTableWidgetItem(text))
        self.history_table.setItem(0, 2, QTableWidgetItem(class_name))
        self.history_table.setItem(0, 3, QTableWidgetItem(f"{det['confidence']:.1%}"))
        self.history_table.setItem(0, 4, QTableWidgetItem("✅ Xe vào"))
        
        # Giới hạn 50 dòng
        while self.history_table.rowCount() > 50:
            self.history_table.removeRow(self.history_table.rowCount() - 1)
    
    def closeEvent(self, event):
        """Cleanup khi đóng"""
        self.video_thread.stop()
        self.timer.stop()
        event.accept()


def main():
    app = QApplication(sys.argv)
    app.setStyle('Fusion')
    
    window = MainWindow()
    window.show()
    
    sys.exit(app.exec_())


if __name__ == '__main__':
    main()
#!/usr/bin/env python3
"""
License Plate Recognition GUI
Giao diện quản lý bãi đỗ xe
- Hiển thị video live từ camera
- Hiển thị ảnh biển số crop
- OCR và hiển thị text biển số
- Lịch sử xe ra vào
"""

import sys
import os
import cv2
import time
import threading
from datetime import datetime
from pathlib import Path

# GUI
from PyQt5.QtWidgets import (
    QApplication, QMainWindow, QWidget, QVBoxLayout, QHBoxLayout,
    QLabel, QPushButton, QTableWidget, QTableWidgetItem, QFrame,
    QGroupBox, QSizePolicy, QHeaderView
)
from PyQt5.QtCore import Qt, QTimer, pyqtSignal, QObject
from PyQt5.QtGui import QImage, QPixmap, QFont

# PaddleOCR
import os
os.environ['PADDLE_PDX_DISABLE_MODEL_SOURCE_CHECK'] = 'True'
try:
    from paddleocr import PaddleOCR
    ocr = PaddleOCR(use_textline_orientation=True, lang='en', device='gpu')
    print(" PaddleOCR loaded")
except Exception as e:
    print(f" PaddleOCR failed: {e}")
    try:
        ocr = PaddleOCR(use_textline_orientation=True, lang='en', device='cpu')
        print(" PaddleOCR loaded (CPU)")
    except:
        ocr = None
        print("PaddleOCR not available")

# ============ CONFIG ============
RTSP_URI = "rtsp://admin:To@200519@192.168.1.32:554/Streaming/Channels/102"
METADATA_FILE = "/tmp/plate_detections.txt"
CROPS_FOLDER = "crops"

# Scale: điều chỉnh nếu bbox không khớp
SCALE_X = 2.0  # 1280 / 640
SCALE_Y = 1.125  # 720 / 640
# ================================


class VideoThread(QObject):
    """Thread đọc video từ RTSP"""
    frame_ready = pyqtSignal(object)
    
    def __init__(self):
        super().__init__()
        self.running = False
        self.cap = None
    
    def start(self):
        self.running = True
        self.thread = threading.Thread(target=self._run, daemon=True)
        self.thread.start()
    
    def stop(self):
        self.running = False
        if self.cap:
            self.cap.release()
    
    def _run(self):
        self.cap = cv2.VideoCapture(RTSP_URI)
        while self.running:
            ret, frame = self.cap.read()
            if ret:
                self.frame_ready.emit(frame)
            else:
                time.sleep(0.1)
                self.cap.release()
                self.cap = cv2.VideoCapture(RTSP_URI)


class MainWindow(QMainWindow):
    def __init__(self):
        super().__init__()
        self.setWindowTitle(" Hệ Thống Quản Lý Bãi Đỗ Xe")
        self.setGeometry(100, 100, 1200, 700)
        self.setStyleSheet("background-color: #1e1e1e; color: white;")
        
        # Data
        self.current_frame = None
        self.detected_plates = {}
        self.history = []
        
        # Setup UI
        self.setup_ui()
        
        # Start video thread
        self.video_thread = VideoThread()
        self.video_thread.frame_ready.connect(self.update_frame)
        self.video_thread.start()
        
        # Timer để check metadata và OCR
        self.timer = QTimer()
        self.timer.timeout.connect(self.process_detections)
        self.timer.start(200)  # Check mỗi 200ms
    
    def setup_ui(self):
        central = QWidget()
        self.setCentralWidget(central)
        main_layout = QVBoxLayout(central)
        main_layout.setSpacing(10)
        
        # === TOP: Video + Plate + Info ===
        top_layout = QHBoxLayout()
        
        # Video Live
        video_group = QGroupBox("📹 Camera Live")
        video_group.setStyleSheet("QGroupBox { font-size: 14px; font-weight: bold; }")
        video_layout = QVBoxLayout(video_group)
        self.video_label = QLabel()
        self.video_label.setMinimumSize(640, 360)
        self.video_label.setStyleSheet("background-color: #2d2d2d; border: 2px solid #444;")
        self.video_label.setAlignment(Qt.AlignCenter)
        video_layout.addWidget(self.video_label)
        top_layout.addWidget(video_group, 2)
        
        # Plate Crop
        plate_group = QGroupBox("🔍 Biển Số Detected")
        plate_group.setStyleSheet("QGroupBox { font-size: 14px; font-weight: bold; }")
        plate_layout = QVBoxLayout(plate_group)
        self.plate_label = QLabel("Chờ xe...")
        self.plate_label.setMinimumSize(300, 150)
        self.plate_label.setStyleSheet("background-color: #2d2d2d; border: 2px solid #444;")
        self.plate_label.setAlignment(Qt.AlignCenter)
        plate_layout.addWidget(self.plate_label)
        
        # Plate Text
        self.plate_text = QLabel("---")
        self.plate_text.setFont(QFont("Arial", 32, QFont.Bold))
        self.plate_text.setStyleSheet("color: #00ff00; padding: 10px;")
        self.plate_text.setAlignment(Qt.AlignCenter)
        plate_layout.addWidget(self.plate_text)
        
        # Time
        self.time_label = QLabel("")
        self.time_label.setFont(QFont("Arial", 12))
        self.time_label.setAlignment(Qt.AlignCenter)
        plate_layout.addWidget(self.time_label)
        
        # Status
        self.status_label = QLabel("")
        self.status_label.setFont(QFont("Arial", 14))
        self.status_label.setStyleSheet("color: #00ff00;")
        self.status_label.setAlignment(Qt.AlignCenter)
        plate_layout.addWidget(self.status_label)
        
        top_layout.addWidget(plate_group, 1)
        
        main_layout.addLayout(top_layout)
        
        # === BOTTOM: History Table ===
        history_group = QGroupBox(" Lịch Sử Xe Ra Vào")
        history_group.setStyleSheet("QGroupBox { font-size: 14px; font-weight: bold; }")
        history_layout = QVBoxLayout(history_group)
        
        self.history_table = QTableWidget()
        self.history_table.setColumnCount(5)
        self.history_table.setHorizontalHeaderLabels(["Thời Gian", "Biển Số", "Loại", "Độ Tin Cậy", "Trạng Thái"])
        self.history_table.horizontalHeader().setSectionResizeMode(QHeaderView.Stretch)
        self.history_table.setStyleSheet("""
            QTableWidget { background-color: #2d2d2d; gridline-color: #444; }
            QHeaderView::section { background-color: #3d3d3d; padding: 5px; }
        """)
        history_layout.addWidget(self.history_table)
        
        main_layout.addWidget(history_group)
        
        # === Status Bar ===
        self.statusBar().showMessage(" Hệ thống đang chạy | DeepStream: Active | OCR: Ready")
        self.statusBar().setStyleSheet("background-color: #2d2d2d;")
    
    def update_frame(self, frame):
        """Cập nhật video frame"""
        self.current_frame = frame
        
        # Convert to QImage
        rgb = cv2.cvtColor(frame, cv2.COLOR_BGR2RGB)
        h, w, ch = rgb.shape
        bytes_per_line = ch * w
        qt_image = QImage(rgb.data, w, h, bytes_per_line, QImage.Format_RGB888)
        
        # Scale to fit label
        pixmap = QPixmap.fromImage(qt_image)
        scaled = pixmap.scaled(self.video_label.size(), Qt.KeepAspectRatio, Qt.SmoothTransformation)
        self.video_label.setPixmap(scaled)
    
    def read_metadata(self):
        """Đọc metadata từ DeepStream"""
        detections = []
        
        if not os.path.exists(METADATA_FILE):
            return detections
        
        try:
            with open(METADATA_FILE, 'r') as f:
                lines = f.readlines()
            
            for line in lines[-5:]:
                parts = line.strip().split(',')
                if len(parts) == 7:
                    detections.append({
                        'timestamp': int(parts[0]),
                        'class_id': int(parts[1]),
                        'left': float(parts[2]),
                        'top': float(parts[3]),
                        'width': float(parts[4]),
                        'height': float(parts[5]),
                        'confidence': float(parts[6])
                    })
            
            # Clear file
            open(METADATA_FILE, 'w').close()
            
        except:
            pass
        
        return detections
    
    def ocr_plate(self, image):
        """OCR ảnh biển số"""
        if ocr is None:
            return None
        
        try:
            result = ocr.ocr(image, cls=True)
            if result and result[0]:
                texts = [line[1][0] for line in result[0]]
                plate_text = ''.join(texts).replace(' ', '').upper()
                plate_text = ''.join(c for c in plate_text if c.isalnum() or c == '-' or c == '.')
                return plate_text
        except Exception as e:
            print(f"OCR Error: {e}")
        return None
    
    def process_detections(self):
        """Xử lý detection từ DeepStream"""
        if self.current_frame is None:
            return
        
        detections = self.read_metadata()
        
        for det in detections:
            # Scale bbox
            left = int(det['left'] * SCALE_X)
            top = int(det['top'] * SCALE_Y)
            width = int(det['width'] * SCALE_X)
            height = int(det['height'] * SCALE_Y)
            
            # Clamp
            h, w = self.current_frame.shape[:2]
            left = max(0, min(left, w - 1))
            top = max(0, min(top, h - 1))
            width = min(width, w - left)
            height = min(height, h - top)
            
            if width <= 10 or height <= 10:
                continue
            
            # Crop
            plate_crop = self.current_frame[top:top+height, left:left+width]
            
            if plate_crop.size == 0:
                continue
            
            # OCR
            plate_text = self.ocr_plate(plate_crop)
            
            if plate_text and len(plate_text) >= 4:
                current_time = datetime.now()
                
                # Cooldown check
                if plate_text in self.detected_plates:
                    elapsed = (current_time - self.detected_plates[plate_text]).total_seconds()
                    if elapsed < 5:
                        continue
                
                self.detected_plates[plate_text] = current_time
                
                # Update UI
                self.show_plate(plate_crop, plate_text, det, current_time)
                
                # Add to history
                self.add_history(plate_text, det, current_time)
                
                # Save crop
                os.makedirs(CROPS_FOLDER, exist_ok=True)
                filename = f"{CROPS_FOLDER}/{plate_text}_{current_time.strftime('%H%M%S')}.jpg"
                cv2.imwrite(filename, plate_crop)
                
                break  # Chỉ xử lý 1 biển mỗi lần
    
    def show_plate(self, crop, text, det, timestamp):
        """Hiển thị biển số lên GUI"""
        # Show crop image
        rgb = cv2.cvtColor(crop, cv2.COLOR_BGR2RGB)
        h, w, ch = rgb.shape
        qt_image = QImage(rgb.data, w, h, ch * w, QImage.Format_RGB888)
        pixmap = QPixmap.fromImage(qt_image)
        scaled = pixmap.scaled(self.plate_label.size(), Qt.KeepAspectRatio, Qt.SmoothTransformation)
        self.plate_label.setPixmap(scaled)
        
        # Show text
        self.plate_text.setText(text)
        self.time_label.setText(timestamp.strftime("%Y-%m-%d %H:%M:%S"))
        
        class_name = "Biển Sáng" if det['class_id'] == 0 else "Biển Vuông"
        self.status_label.setText(f" {class_name} | Độ tin cậy: {det['confidence']:.1%}")
        
        print(f"\n BIỂN SỐ: {text} | {timestamp.strftime('%H:%M:%S')}")
    
    def add_history(self, text, det, timestamp):
        """Thêm vào bảng lịch sử"""
        row = self.history_table.rowCount()
        self.history_table.insertRow(0)  # Thêm vào đầu
        
        class_name = "BSD" if det['class_id'] == 0 else "BSV"
        
        self.history_table.setItem(0, 0, QTableWidgetItem(timestamp.strftime("%H:%M:%S")))
        self.history_table.setItem(0, 1, QTableWidgetItem(text))
        self.history_table.setItem(0, 2, QTableWidgetItem(class_name))
        self.history_table.setItem(0, 3, QTableWidgetItem(f"{det['confidence']:.1%}"))
        self.history_table.setItem(0, 4, QTableWidgetItem(" Xe vào"))
        
        # Giới hạn 50 dòng
        while self.history_table.rowCount() > 50:
            self.history_table.removeRow(self.history_table.rowCount() - 1)
    
    def closeEvent(self, event):
        """Cleanup khi đóng"""
        self.video_thread.stop()
        self.timer.stop()
        event.accept()


def main():
    app = QApplication(sys.argv)
    app.setStyle('Fusion')
    
    window = MainWindow()
    window.show()
    
    sys.exit(app.exec_())


if __name__ == '__main__':
    main()

