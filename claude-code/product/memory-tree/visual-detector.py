"""Local CPU inference. stdin is fixed-size RGB frames; no subtitle or title is provided."""
import hashlib
import json
import sys
from pathlib import Path

import numpy as np
import onnxruntime as ort

MODEL_SHA256 = "b8fba5e404077d4048d27fcd1667e85e27e192eb9bf51e696c46a3acd7d21058"
WIDTH, HEIGHT, MAX_FRAMES = 320, 180, 96


def main():
    model = Path(sys.argv[1])
    with model.open("rb") as source:
        if hashlib.file_digest(source, "sha256").hexdigest() != MODEL_SHA256:
            raise ValueError("unexpected detector model")
    size = WIDTH * HEIGHT * 3
    data = sys.stdin.buffer.read(size * MAX_FRAMES + 1)
    if not data or len(data) % size or len(data) > size * MAX_FRAMES:
        raise ValueError("invalid RGB sequence")
    config = ort.SessionOptions()
    config.intra_op_num_threads = 2
    config.inter_op_num_threads = 1
    session = ort.InferenceSession(str(model), sess_options=config, providers=["CPUExecutionProvider"])
    outputs = ["num_detections", "detection_boxes", "detection_scores", "detection_classes"]
    seen = []
    for frame in np.frombuffer(data, dtype=np.uint8).reshape(-1, HEIGHT, WIDTH, 3):
        count, boxes, scores, classes = session.run(outputs, {session.get_inputs()[0].name: frame[None, ...]})
        detected = []
        for i in range(min(int(count.ravel()[0]), len(boxes[0]))):
            confidence = float(scores[0, i])
            if confidence < 0.50:
                continue
            detected.append({"label": int(classes[0, i]), "confidence": round(confidence, 4),
                             "box": np.clip(boxes[0, i], 0, 1).round(5).tolist()})
        seen.append(detected)
    json.dump(seen, sys.stdout, allow_nan=False)


if __name__ == "__main__":
    main()
