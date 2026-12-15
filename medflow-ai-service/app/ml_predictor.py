"""Nạp model ML gợi ý chuyên khoa (logistic regression, trọng số JSON; không dùng pickle)."""
import hashlib
import json
from pathlib import Path

import numpy as np

# Ngưỡng hiển thị chọn trên Validation: 96% ca có ít nhất một gợi ý. Điểm số không phải mức chắc chắn y khoa.
MIN_SCORE = 0.5


class MlPredictor:
    def __init__(self, model_dir):
        folder = Path(model_dir)
        read = lambda name: json.loads((folder / name).read_text(encoding="utf-8"))
        manifest = read("manifest.json")
        for name, digest in manifest["files"].items():
            if hashlib.sha256((folder / name).read_bytes()).hexdigest() != digest:
                raise ValueError(f"sai hash: {name}")
        weights = read("model.json")
        self.version = manifest["version"]
        self.feature_index, self.labels = read("feature_index.json"), read("labels.json")
        self.coef, self.intercept = np.array(weights["coef"]), np.array(weights["intercept"])
        if self.coef.shape != (len(self.labels), len(self.feature_index)):
            raise ValueError("kích thước trọng số không khớp feature/label")

    def predict(self, vector, top_k=3):
        if len(vector) != self.coef.shape[1]:
            raise ValueError("sai kích thước feature vector")
        scores = 1 / (1 + np.exp(-(self.coef @ np.array(vector) + self.intercept)))
        return [{**self.labels[i], "score": round(float(scores[i]), 4)}
                for i in np.argsort(-scores)[:top_k] if scores[i] >= MIN_SCORE]
