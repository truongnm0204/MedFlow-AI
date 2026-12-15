"""Nạp model ML gợi ý chuyên khoa. Chưa có artifact thì báo MODEL_UNAVAILABLE, không bịa kết quả."""
import hashlib
import json
from pathlib import Path


class MlPredictor:
    def __init__(self, model_dir):
        folder = Path(model_dir)
        manifest = json.loads((folder / "manifest.json").read_text(encoding="utf-8"))
        for name, digest in manifest["files"].items():
            if hashlib.sha256((folder / name).read_bytes()).hexdigest() != digest:
                raise ValueError(f"sai hash: {name}")
        import joblib  # chỉ cần khi có artifact

        self.version = manifest["version"]
        self.feature_index = json.loads((folder / "feature_index.json").read_text(encoding="utf-8"))
        self.labels = json.loads((folder / "labels.json").read_text(encoding="utf-8"))
        self.model = joblib.load(folder / "model.joblib")  # an toàn nhờ kiểm hash ở trên

    def predict(self, vector, top_k=3):
        if len(vector) != len(self.feature_index):
            raise ValueError("sai kích thước feature vector")
        scores = self.model.predict_proba([vector])[0]
        order = sorted(range(len(scores)), key=lambda i: -scores[i])[:top_k]
        return [{**self.labels[i], "score": round(float(scores[i]), 4)} for i in order]
