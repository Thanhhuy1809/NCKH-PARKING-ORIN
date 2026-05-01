"""
Merge all dataset from E:\\DATASET_VEHICLE\\Dataset into 1 folder
Split train/test = 80/20

Target Classes:
  0: bus
  1: oto
  2: xe_may
"""

import os
import sys
import shutil
import random
import hashlib
from pathlib import Path

# Fix encoding for Windows console
sys.stdout.reconfigure(encoding='utf-8', errors='replace')

# ============== CONFIG ==============
SOURCE_DIR = r"E:\DATASET_VEHICLE\Dataset"
OUTPUT_DIR = r"E:\DATASET_VEHICLE\Dataset_Merged"
TRAIN_RATIO = 0.8  # 80% train, 20% test
RANDOM_SEED = 42

# Class mapping for Vehicles.yolov8 folders
# Original: 0:Bus, 1:Motorcycle, 2:car, 3:truck
# Target:   0:bus, 1:oto, 2:xe_may
YOLOV8_CLASS_MAP = {
    0: 0,   # Bus -> bus
    1: 2,   # Motorcycle -> xe_may
    2: 1,   # car -> oto
    3: None # truck -> REMOVE
}

TARGET_CLASSES = {0: "bus", 1: "oto", 2: "xe_may"}

def get_file_hash(filepath):
    """Calculate MD5 hash to detect duplicates"""
    hasher = hashlib.md5()
    with open(filepath, 'rb') as f:
        buf = f.read(65536)
        while len(buf) > 0:
            hasher.update(buf)
            buf = f.read(65536)
    return hasher.hexdigest()

def remap_yolov8_labels(label_path):
    """
    Remap class IDs from Vehicles.yolov8 format to target format.
    Returns new label content (remapped), or None if no valid annotations.
    """
    new_lines = []
    with open(label_path, 'r') as f:
        for line in f:
            line = line.strip()
            if not line:
                continue
            parts = line.split()
            class_id = int(parts[0])
            new_class_id = YOLOV8_CLASS_MAP.get(class_id)
            if new_class_id is not None:
                parts[0] = str(new_class_id)
                new_lines.append(' '.join(parts))
            # else: truck -> skip this line
    
    if new_lines:
        return '\n'.join(new_lines) + '\n'
    return None

def filter_project_labels(label_path):
    """
    Filter labels from project folders - keep only class 0, 1, 2.
    Returns filtered label content, or None if no valid annotations.
    """
    new_lines = []
    with open(label_path, 'r') as f:
        for line in f:
            line = line.strip()
            if not line:
                continue
            parts = line.split()
            class_id = int(parts[0])
            if class_id in TARGET_CLASSES:
                new_lines.append(line)
    
    if new_lines:
        return '\n'.join(new_lines) + '\n'
    return None

def collect_all_data():
    """Collect all data from all folders"""
    all_data = {}
    stats = {
        'total_folders': 0,
        'project_folders': 0,
        'yolov8_folders': 0,
        'total_images_found': 0,
        'duplicates_skipped': 0,
        'no_valid_labels': 0,
        'truck_only_removed': 0,
    }
    
    seen_hashes = {}
    
    for folder_name in sorted(os.listdir(SOURCE_DIR)):
        folder_path = os.path.join(SOURCE_DIR, folder_name)
        if not os.path.isdir(folder_path):
            continue
        
        stats['total_folders'] += 1
        is_yolov8 = folder_name.startswith("Vehicles.yolov8")
        
        if is_yolov8:
            stats['yolov8_folders'] += 1
            img_dir = os.path.join(folder_path, "train", "images")
            lbl_dir = os.path.join(folder_path, "train", "labels")
        else:
            stats['project_folders'] += 1
            img_dir = os.path.join(folder_path, "images")
            lbl_dir = os.path.join(folder_path, "labels")
        
        if not os.path.isdir(img_dir) or not os.path.isdir(lbl_dir):
            print(f"  [SKIP] {folder_name}: images/labels not found")
            continue
        
        folder_count = 0
        for img_file in os.listdir(img_dir):
            img_ext = os.path.splitext(img_file)[1].lower()
            if img_ext not in ['.jpg', '.jpeg', '.png', '.bmp', '.webp']:
                continue
            
            stats['total_images_found'] += 1
            img_path = os.path.join(img_dir, img_file)
            
            label_name = os.path.splitext(img_file)[0] + '.txt'
            label_path = os.path.join(lbl_dir, label_name)
            
            if not os.path.exists(label_path):
                continue
            
            # Check duplicate by hash
            img_hash = get_file_hash(img_path)
            if img_hash in seen_hashes:
                stats['duplicates_skipped'] += 1
                continue
            seen_hashes[img_hash] = img_path
            
            # Process label
            if is_yolov8:
                label_content = remap_yolov8_labels(label_path)
            else:
                label_content = filter_project_labels(label_path)
            
            if label_content is None:
                stats['no_valid_labels'] += 1
                if is_yolov8:
                    stats['truck_only_removed'] += 1
                continue
            
            unique_name = f"{folder_name}__{img_file}"
            all_data[unique_name] = {
                'img_path': img_path,
                'img_ext': img_ext,
                'label_content': label_content
            }
            folder_count += 1
        
        print(f"  [{folder_name}] -> {folder_count} valid images ({'yolov8' if is_yolov8 else 'project'})")
    
    return all_data, stats

def analyze_class_distribution(all_data):
    """Analyze class distribution in dataset"""
    class_counts = {0: 0, 1: 0, 2: 0}
    for key, data in all_data.items():
        for line in data['label_content'].strip().split('\n'):
            parts = line.split()
            class_id = int(parts[0])
            if class_id in class_counts:
                class_counts[class_id] += 1
    return class_counts

def split_and_save(all_data, stats):
    """Split train/test and save to output"""
    
    train_img_dir = os.path.join(OUTPUT_DIR, "train", "images")
    train_lbl_dir = os.path.join(OUTPUT_DIR, "train", "labels")
    test_img_dir = os.path.join(OUTPUT_DIR, "test", "images")
    test_lbl_dir = os.path.join(OUTPUT_DIR, "test", "labels")
    
    for d in [train_img_dir, train_lbl_dir, test_img_dir, test_lbl_dir]:
        os.makedirs(d, exist_ok=True)
    
    random.seed(RANDOM_SEED)
    keys = list(all_data.keys())
    random.shuffle(keys)
    
    split_idx = int(len(keys) * TRAIN_RATIO)
    train_keys = keys[:split_idx]
    test_keys = keys[split_idx:]
    
    print(f"\n{'='*60}")
    print(f"SPLITTING DATASET")
    print(f"{'='*60}")
    print(f"  Total valid samples: {len(keys)}")
    print(f"  Train: {len(train_keys)} ({len(train_keys)/len(keys)*100:.1f}%)")
    print(f"  Test:  {len(test_keys)} ({len(test_keys)/len(keys)*100:.1f}%)")
    
    def save_split(split_keys, img_dir, lbl_dir, split_name):
        class_counts = {0: 0, 1: 0, 2: 0}
        for i, key in enumerate(split_keys):
            data = all_data[key]
            
            new_name = f"{i:06d}"
            
            # Copy image
            dst_img = os.path.join(img_dir, new_name + data['img_ext'])
            shutil.copy2(data['img_path'], dst_img)
            
            # Save label
            dst_lbl = os.path.join(lbl_dir, new_name + '.txt')
            with open(dst_lbl, 'w') as f:
                f.write(data['label_content'])
            
            for line in data['label_content'].strip().split('\n'):
                parts = line.split()
                class_id = int(parts[0])
                if class_id in class_counts:
                    class_counts[class_id] += 1
        
        print(f"\n  [{split_name}] Class distribution (annotations):")
        for cls_id, cls_name in TARGET_CLASSES.items():
            print(f"    Class {cls_id} ({cls_name}): {class_counts[cls_id]}")
    
    save_split(train_keys, train_img_dir, train_lbl_dir, "TRAIN")
    save_split(test_keys, test_img_dir, test_lbl_dir, "TEST")
    
    # Create data.yaml
    yaml_content = f"""train: ./train/images
val: ./test/images
test: ./test/images

nc: 3
names: ['bus', 'oto', 'xe_may']
"""
    yaml_path = os.path.join(OUTPUT_DIR, "data.yaml")
    with open(yaml_path, 'w') as f:
        f.write(yaml_content)
    
    # Create classes.txt
    classes_path = os.path.join(OUTPUT_DIR, "classes.txt")
    with open(classes_path, 'w') as f:
        for cls_id in sorted(TARGET_CLASSES.keys()):
            f.write(TARGET_CLASSES[cls_id] + '\n')
    
    print(f"\n  >> data.yaml saved: {yaml_path}")
    print(f"  >> classes.txt saved: {classes_path}")

def main():
    print(f"{'='*60}")
    print(f"MERGE DATASET TOOL")
    print(f"{'='*60}")
    print(f"  Source: {SOURCE_DIR}")
    print(f"  Output: {OUTPUT_DIR}")
    print(f"  Classes: {TARGET_CLASSES}")
    print(f"  Train/Test ratio: {TRAIN_RATIO*100:.0f}/{(1-TRAIN_RATIO)*100:.0f}")
    
    # Remove old output if exists
    if os.path.exists(OUTPUT_DIR):
        print(f"\n  [!] Removing old output: {OUTPUT_DIR}")
        shutil.rmtree(OUTPUT_DIR)
    
    print(f"\n{'='*60}")
    print(f"STEP 1: COLLECTING DATA")
    print(f"{'='*60}")
    
    all_data, stats = collect_all_data()
    
    print(f"\n  STATISTICS:")
    print(f"  Total folders: {stats['total_folders']}")
    print(f"    - Project folders (Label Studio): {stats['project_folders']}")
    print(f"    - YOLOv8 folders (Roboflow): {stats['yolov8_folders']}")
    print(f"  Total images found: {stats['total_images_found']}")
    print(f"  Duplicates skipped: {stats['duplicates_skipped']}")
    print(f"  No valid labels (skipped): {stats['no_valid_labels']}")
    print(f"    - Truck-only removed: {stats['truck_only_removed']}")
    print(f"  Final valid images: {len(all_data)}")
    
    # Class distribution
    class_counts = analyze_class_distribution(all_data)
    print(f"\n  CLASS DISTRIBUTION (total annotations):")
    for cls_id, cls_name in TARGET_CLASSES.items():
        print(f"    Class {cls_id} ({cls_name}): {class_counts[cls_id]}")
    
    print(f"\n{'='*60}")
    print(f"STEP 2: SPLIT TRAIN/TEST AND SAVE")
    print(f"{'='*60}")
    
    split_and_save(all_data, stats)
    
    print(f"\n{'='*60}")
    print(f"DONE!")
    print(f"{'='*60}")
    print(f"  Output: {OUTPUT_DIR}")
    print(f"  Structure:")
    print(f"    Dataset_Merged/")
    print(f"    +-- data.yaml")
    print(f"    +-- classes.txt")
    print(f"    +-- train/")
    print(f"    |   +-- images/")
    print(f"    |   +-- labels/")
    print(f"    +-- test/")
    print(f"        +-- images/")
    print(f"        +-- labels/")

if __name__ == "__main__":
    main()
