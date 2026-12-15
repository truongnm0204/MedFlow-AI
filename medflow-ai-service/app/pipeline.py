"""NLP -> post-processing -> feature adapter -> ML, kèm nhánh cảnh báo cấp cứu."""
import logging
import re
import time

from app.feature_adapter import build_features
from app.nlp_postprocess import postprocess

log = logging.getLogger("medflow.ai")

_EMERGENCY = [r"khó thở dữ dội", r"không thở được", r"đau ngực(?=.*khó thở)|khó thở(?=.*đau ngực)",
              r"bất tỉnh", r"co giật", r"méo miệng", r"nôn ra máu", r"chảy máu không cầm", r"tự tử"]
_NEGATION = re.compile(r"(?:không|chưa|chẳng|hết)(?: (?:bị|còn|có))? $")
_ML_INTENTS = {"SYMPTOM_REPORT", "DEPARTMENT_QUERY"}


def is_urgent(text):
    """Chạy trên câu gốc, không phụ thuộc NLP hay ML."""
    lowered = text.lower()
    return any(not _NEGATION.search(lowered[:m.start()])
               for pattern in _EMERGENCY for m in re.finditer(pattern, lowered))


class AnalysisPipeline:
    def __init__(self, nlp, ml=None, linker=None):
        self.nlp, self.ml, self.linker = nlp, ml, linker  # nlp: callable(text) -> dict | None

    def analyze(self, text):
        started = time.perf_counter()
        response = {"nlp_model_version": "v2.0", "ml_model_version": getattr(self.ml, "version", None),
                    "nlp": None, "nlp_raw": None,
                    "ml": {"status": "SKIPPED", "predictions": [], "used_symptom_ids": [],
                           "excluded_symptoms": [], "unsupported_symptom_ids": []},
                    "safety": {"urgent_warning": is_urgent(text), "requires_clarification": False}}
        try:
            if self.nlp is None:
                raise RuntimeError("NLP model chưa được nạp")
            raw = self.nlp(text)
            response["nlp_raw"] = raw
            response["nlp"] = postprocess(text, raw)
            if self.linker:
                self.linker.link(response["nlp"]["entities"])
        except Exception as error:  # không log nội dung câu (thông tin sức khỏe)
            log.error("nlp failed: %s", type(error).__name__)
            response["ml"]["status"] = "NLP_FAILED"
        else:
            self._predict(response)
        response["latency_ms"] = round((time.perf_counter() - started) * 1000, 1)
        return response

    def _predict(self, response):
        nlp, ml = response["nlp"], response["ml"]
        if not _ML_INTENTS & {nlp["primary_intent"], *nlp["secondary_intents"]}:
            return
        if self.ml is None:
            ml["status"] = "MODEL_UNAVAILABLE"
            return
        try:
            features = build_features(nlp["entities"], self.ml.feature_index)
            response["safety"]["requires_clarification"] = features["requires_clarification"]
            ml["excluded_symptoms"] = features["excluded"]
            ml["unsupported_symptom_ids"] = features["unsupported"]
            for subject, group in features["subjects"].items():
                ml["used_symptom_ids"] += group["symptom_ids"]
                ml["predictions"].append({"subject": subject, "experiencer": group["experiencer"],
                                          "specialties": self.ml.predict(group["vector"])})
            ml["status"] = "SUCCESS" if ml["predictions"] else "NO_VALID_FEATURES"
        except Exception as error:
            log.error("ml failed: %s", type(error).__name__)
            ml["status"], ml["predictions"] = "ML_FAILED", []
