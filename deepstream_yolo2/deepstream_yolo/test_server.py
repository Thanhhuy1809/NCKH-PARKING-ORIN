#!/usr/bin/env python3
"""
Simple Flask Server để nhận JSON biển số từ Jetson
Chạy trên PC/Laptop cùng mạng LAN với Jetson
"""

from flask import Flask, request, jsonify
from datetime import datetime
import json

app = Flask(__name__)

# Lưu lịch sử
plates_history = []


@app.route('/api/plates', methods=['POST'])
def receive_plate():
    """Nhận JSON biển số từ Jetson"""
    try:
        data = request.get_json()
        
        if not data:
            return jsonify({"error": "No JSON data"}), 400
        
        # Thêm thời gian nhận
        data['received_at'] = datetime.now().isoformat()
        
        # Lưu vào history
        plates_history.append(data)
        
        # In ra terminal
        print(f"\n{'='*50}")
        print(f"🚗 NHẬN BIỂN SỐ: {data.get('plate_number', 'Unknown')}")
        print(f"   OCR Conf: {data.get('ocr_confidence', 0):.1%}")
        print(f"   Time: {data.get('timestamp', '')}")
        print(f"   Device: {data.get('device_id', '')}")
        print(f"{'='*50}")
        
        # Lưu vào file
        with open("received_plates.txt", "a") as f:
            f.write(f"{datetime.now()},{data.get('plate_number')},{data.get('ocr_confidence')}\n")
        
        return jsonify({
            "status": "success",
            "message": f"Received plate: {data.get('plate_number')}"
        }), 200
        
    except Exception as e:
        print(f"Error: {e}")
        return jsonify({"error": str(e)}), 500


@app.route('/api/plates', methods=['GET'])
def get_plates():
    """Xem lịch sử biển số"""
    return jsonify({
        "total": len(plates_history),
        "plates": plates_history[-50:]  # 50 gần nhất
    })


@app.route('/', methods=['GET'])
def home():
    """Trang chủ"""
    html = """
    <html>
    <head><title>License Plate Server</title></head>
    <body style="font-family: Arial; padding: 20px;">
        <h1>🚗 License Plate Server</h1>
        <p>Endpoints:</p>
        <ul>
            <li><b>POST /api/plates</b> - Nhận JSON biển số</li>
            <li><b>GET /api/plates</b> - Xem lịch sử</li>
        </ul>
        <h2>Lịch sử ({} biển số)</h2>
        <table border="1" cellpadding="10">
            <tr><th>Thời gian</th><th>Biển số</th><th>Confidence</th></tr>
            {}
        </table>
    </body>
    </html>
    """.format(
        len(plates_history),
        ''.join([
            f"<tr><td>{p.get('timestamp','')[:19]}</td><td><b>{p.get('plate_number','')}</b></td><td>{p.get('ocr_confidence',0):.1%}</td></tr>"
            for p in reversed(plates_history[-20:])
        ])
    )
    return html


if __name__ == '__main__':
    print("="*60)
    print("🚗 LICENSE PLATE SERVER")
    print("="*60)
    print("\nEndpoints:")
    print("  POST /api/plates - Nhận JSON")
    print("  GET  /api/plates - Xem lịch sử")
    print("\nChạy trên: http://0.0.0.0:5000")
    print("="*60)
    
    app.run(host='0.0.0.0', port=5000, debug=True)

