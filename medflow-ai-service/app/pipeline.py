"""NLP -> post-processing -> feature adapter -> ML, kèm nhánh cảnh báo cấp cứu."""
import logging
import re
import time
import unicodedata

from app.accent_linker import AccentLinker, strip_accents
from app.feature_adapter import build_features
from app.nlp_postprocess import postprocess
from app.specialty_overlay import refine_specialties

log = logging.getLogger("medflow.ai")

# Dấu đỏ cấp cứu — HARD rule không qua LLM: khớp là cảnh báo 115 ngay, ưu tiên an toàn hơn tránh false-positive.
# Ranh giới \b (regex Python hỗ trợ Unicode) chặn khớp lòng vòng như "máu" trong "máu mỡ" hay "ngất" trong "đoạn ngất".
# "đau bụng" thường chỉ là triệu chứng tiêu hóa — chỉ báo động khi kèm "dữ dội" hoặc cứng bụng/bụng cứng trong 20 ký tự
# (bụng cấp). "chảy máu nhiều" chỉ áp vết thương ngoài, không áp máu tiêu hóa (đã có cụm nôn/đại tiện riêng) hay tiết niệu
# (tiểu ra máu khám tiết niệu, không cấp cứu). "tự tử" đặt sau (?<!từ ) để không bắt "từ từ" khi bỏ dấu.
_EMERGENCY = [r"\bđau ngực\b", r"\btức ngực\b", r"\bkhó thở\b", r"\bkhông thở được\b", r"thở không ra hơi",
              r"\bbất tỉnh\b", r"(?<!\bđoạn )(?<!\bquãng )\bngất(?: xỉu)?\b", r"\bco giật\b",
              r"liệt nửa người", r"\bméo miệng\b", r"nói ngọng đột ngột|đột nhiên nói ngọng",
              r"\bchảy máu\b(?<!tiểu tiện \bchảy máu\b)(?<!đại tiện \bchảy máu\b)(?:\s+(?:nhiều|không cầm|ào ào|liên tục))?",
              r"chảy máu nhiều", r"ra nhiều máu", r"ho ra máu", r"khạc ra máu", r"nôn ra máu", r"ói ra máu",
              r"đại tiện ra máu nhiều|đi (?:ngoài|cầu) ra máu nhiều",
              r"sốt cao co giật", r"sốt cao mà co giật",
              r"đau bụng dữ dội", r"đau bụng.{0,20}(?:cứng bụng|bụng cứng)|(?:cứng bụng|bụng cứng).{0,20}đau bụng",
              r"nuốt phải chất độc|uống phải chất độc|nuốt nhầm chất độc|uống nhầm chất độc",
              r"(?<!\btừ )\btự tử", r"ý định tự tử|muốn tự tử"]
# Phủ định đứng ngay trước cụm khớp ("không bị co giật") thì không cảnh báo; tiểu tiện ra máu thuộc tiết niệu, không cấp cứu.
_NEGATION = re.compile(r"(?:không|chưa|chẳng|hết)(?: (?:bị|còn|có))? $")
_URINARY_BLOOD = re.compile(r"(?:tiểu tiện|đi tiểu|tiểu) ra máu$")
_ML_INTENTS = {"SYMPTOM_REPORT", "DEPARTMENT_QUERY"}


# Bản không dấu, chỉ dùng khi cả câu không dấu ("tự tử" bỏ ra vì trùng "từ từ" mất dấu không phân biệt được).
_EMERGENCY_PLAIN = [strip_accents(p) for p in _EMERGENCY if p not in (r"(?<!\btừ )\btự tử", r"ý định tự tử|muốn tự tử")]
_NEGATION_PLAIN = re.compile(r"(?:khong|chua|chang|het)(?: (?:bi|con|co))? $")
_URINARY_BLOOD_PLAIN = strip_accents(_URINARY_BLOOD.pattern)
_URGENT_MESSAGE = ("Có dấu hiệu có thể nguy hiểm. Hãy gọi cấp cứu 115 hoặc đến cơ sở y tế gần nhất ngay. "
                   "Đây không phải chẩn đoán.")


def is_urgent(text):
    """Chạy trên câu gốc, không phụ thuộc NLP hay ML."""
    lowered = unicodedata.normalize("NFC", text).lower()
    plain = AccentLinker.applies(lowered)
    patterns, negation = (_EMERGENCY_PLAIN, _NEGATION_PLAIN) if plain else (_EMERGENCY, _NEGATION)
    urinary = re.compile(_URINARY_BLOOD_PLAIN if plain else _URINARY_BLOOD.pattern)
    for pattern in patterns:
        for match in re.finditer(pattern, lowered):
            before = lowered[:match.start()]
            if negation.search(before) or urinary.search(before + match.group()):
                continue
            return True
    return False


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
            if self.linker and self.linker.applies(text):
                raw = self.linker.respan(text, self.nlp, raw)
            response["nlp"] = postprocess(text, raw, self.linker)
        except Exception as error:  # không log nội dung câu (thông tin sức khỏe)
            log.error("nlp failed: %s", type(error).__name__)
            response["ml"]["status"] = "NLP_FAILED"
        else:
            self._predict(response)
        if response["safety"]["urgent_warning"]:
            # Cảnh báo cấp cứu ưu tiên hơn gợi ý chuyên khoa thông thường.
            response["safety"]["message"] = _URGENT_MESSAGE
            if response["ml"]["predictions"]:
                response["ml"]["status"], response["ml"]["predictions"] = "SUPPRESSED_URGENT", []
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
                specialties = self.ml.predict(group["vector"])
                # Hiệu chỉnh deterministic chống thiên lệch ngoại/CTCH của model demo — chỉnh danh sách khoa,
                # không đổi schema; an toàn hơn retrain vì rule nhỏ, review được, không đụng model hash-verified.
                label_names = {label["specialty_code"]: label["name_vi"] for label in getattr(self.ml, "labels", [])}
                specialties = refine_specialties(group["symptom_ids"], specialties, label_names)
                ml["predictions"].append({"subject": subject, "experiencer": group["experiencer"],
                                          "specialties": specialties,
                                          "needs_more_info": len(group["symptom_ids"]) < 2 or not specialties})
            ml["status"] = "SUCCESS" if ml["predictions"] else "NO_VALID_FEATURES"
        except Exception as error:
            log.error("ml failed: %s", type(error).__name__)
            ml["status"], ml["predictions"] = "ML_FAILED", []
