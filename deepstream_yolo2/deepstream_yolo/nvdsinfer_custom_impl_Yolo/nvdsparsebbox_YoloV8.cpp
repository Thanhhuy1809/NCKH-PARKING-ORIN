/*
 * YOLOv8 Detection Parser for DeepStream
 * Output format: [1, 4+num_classes, num_boxes] = [1, 6, 8400] for 2 classes
 */

#include <algorithm>
#include <cmath>
#include <cstring>
#include <vector>
#include "nvdsinfer_custom_impl.h"

#define NUM_CLASSES 2
#define CONF_THRESHOLD 0.25f

extern "C" bool NvDsInferParseYoloV8(
    std::vector<NvDsInferLayerInfo> const &outputLayersInfo,
    NvDsInferNetworkInfo const &networkInfo,
    NvDsInferParseDetectionParams const &detectionParams,
    std::vector<NvDsInferObjectDetectionInfo> &objectList)
{
    const NvDsInferLayerInfo &output = outputLayersInfo[0];
    const float *data = (const float *)output.buffer;

    int num_dims = output.inferDims.numDims;
    int dim_a, dim_b;
    
    if (num_dims == 3) {
        // [1, C, N] or [1, N, C]
        dim_a = output.inferDims.d[1];
        dim_b = output.inferDims.d[2];
    } else {
        // [C, N] or [N, C]
        dim_a = output.inferDims.d[0];
        dim_b = output.inferDims.d[1];
    }
    
    int num_channels, num_boxes;
    bool transposed;
    
    // In YOLOv8, usually one dimension is small (channels) and the other is large (boxes).
    if (dim_a > dim_b) {
        num_boxes = dim_a;
        num_channels = dim_b;
        transposed = false; 
    } else {
        num_channels = dim_a;
        num_boxes = dim_b;
        transposed = true;
    }
    
    int num_classes_dynamic = num_channels - 4;
    if (num_classes_dynamic <= 0) return true;

    float threshold = CONF_THRESHOLD;

    for (int i = 0; i < num_boxes; i++)
    {
        int class_id = -1;
        float max_conf = 0.0f;

        for (int c = 0; c < num_classes_dynamic; c++)
        {
            float cls_conf;
            if (transposed) {
                cls_conf = data[(4 + c) * num_boxes + i];
            } else {
                cls_conf = data[i * num_channels + 4 + c];
            }
            
            if (cls_conf > max_conf)
            {
                max_conf = cls_conf;
                class_id = c;
            }
        }

        if (max_conf < threshold || class_id < 0)
            continue;

        float cx, cy, w, h;
        if (transposed) {
            cx = data[0 * num_boxes + i];
            cy = data[1 * num_boxes + i];
            w  = data[2 * num_boxes + i];
            h  = data[3 * num_boxes + i];
        } else {
            cx = data[i * num_channels + 0];
            cy = data[i * num_channels + 1];
            w  = data[i * num_channels + 2];
            h  = data[i * num_channels + 3];
        }

        float left, top, width, height;
        
        // Handle normalized vs absolute coords
        if (cx <= 1.0f && cy <= 1.0f && w <= 1.0f && h <= 1.0f) {
            left = (cx - w / 2.0f) * networkInfo.width;
            top  = (cy - h / 2.0f) * networkInfo.height;
            width = w * networkInfo.width;
            height = h * networkInfo.height;
        } else {
            left = cx - w / 2.0f;
            top  = cy - h / 2.0f;
            width = w;
            height = h;
        }

        // Clamp and NaN/Inf protection
        left = std::max(0.0f, left);
        top = std::max(0.0f, top);
        width = std::min(width, (float)networkInfo.width - left);
        height = std::min(height, (float)networkInfo.height - top);

        if (width <= 0 || height <= 0 || std::isnan(left) || std::isnan(top) || std::isnan(width) || std::isnan(height) || std::isinf(left) || std::isinf(top) || std::isinf(width) || std::isinf(height))
            continue;

        NvDsInferObjectDetectionInfo obj;
        obj.classId = class_id;
        obj.detectionConfidence = max_conf;
        obj.left = left;
        obj.top = top;
        obj.width = width;
        obj.height = height;

        objectList.push_back(obj);
    }

    return true;
}
