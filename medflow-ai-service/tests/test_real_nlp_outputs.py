"""Chạy lại pipeline trên output THẬT của models/nlp/v2 (ghi lại trên Colab, 2026-12-15). ML vẫn là stub."""
import pytest

from app.pipeline import AnalysisPipeline

S, U, C = "SELF", "UNKNOWN", "CURRENT"
# câu: (intent, intent phụ, [(mention, start, symptom_id, assertion, experiencer, temporality, resolved)])
CASES = {
    "Tôi bị ho và đau họng": ("SYMPTOM_REPORT", [], [("ho", 7, "S0057", "PRESENT", S, U, None), ("đau họng", 13, "S0257", "PRESENT", S, U, None)]),
    "Tôi bị ho nhưng không sốt": ("SYMPTOM_REPORT", [], [("ho", 7, "S0057", "PRESENT", S, U, None), ("sốt", 22, "S0188", "ABSENT", S, U, False)]),
    "Tôi hết ho rồi": ("SYMPTOM_REPORT", [], [("ho", 8, "S0057", "ABSENT", S, C, True)]),
    "Mẹ tôi đang bị đau đầu": ("SYMPTOM_REPORT", [], [("đau đầu", 15, "S0272", "PRESENT", "OTHER", C, False)]),
    "Mẹ tôi đau bụng, tôi đau đầu": ("SYMPTOM_REPORT", [], [("đau bụng", 7, "S0249", "PRESENT", "OTHER", U, None), ("đau đầu", 21, "S0272", "PRESENT", S, U, None)]),
    "Tôi không chắc mình có sốt không": ("SYMPTOM_REPORT", [], [("sốt", 23, "S0188", "UNCERTAIN", S, U, None)]),
    "Tôi bị ho từ tuần trước, giờ lại ho": ("SYMPTOM_REPORT", [], [("ho", 7, "S0057", "PRESENT", S, C, False), ("ho", 33, "S0057", "PRESENT", S, C, False)]),
    "toi bi dau dau": ("SYMPTOM_REPORT", [], [("dau dau", 7, "UNKNOWN_SYMPTOM", "PRESENT", S, U, None)]),
    "Tôi đau bụng, nên khám khoa nào?": ("SYMPTOM_REPORT", ["DEPARTMENT_QUERY"], [("đau bụng", 4, "S0249", "PRESENT", S, U, None)]),
    "Khoa nhi ở tầng mấy?": ("GENERAL_QUERY", [], []),
    "Tôi đang đau ngực và khó thở dữ dội": ("SYMPTOM_REPORT", [], [("đau ngực", 9, "S0264", "PRESENT", S, C, False), ("khó thở", 21, "S0074", "PRESENT", S, C, False), ("dội", 32, "S0074", "PRESENT", S, C, False)]),
    "Đau đầu quá": ("SYMPTOM_REPORT", [], [("Đau đầu", 0, "S0272", "PRESENT", U, C, False)]),
    "Cả nhà tôi đều bị đau bụng": ("SYMPTOM_REPORT", [], [("đau bụng", 18, "S0249", "PRESENT", "MULTIPLE", U, None)]),
}
EXPECTED = {  # câu: (ML status, {chủ thể: symptom_ids})
    "Tôi bị ho và đau họng": ("SUCCESS", {"self": ["S0057", "S0257"]}),
    "Tôi bị ho nhưng không sốt": ("SUCCESS", {"self": ["S0057"]}),
    "Tôi hết ho rồi": ("NO_VALID_FEATURES", {}),
    "Mẹ tôi đang bị đau đầu": ("SUCCESS", {"mẹ": ["S0272"]}),
    "Mẹ tôi đau bụng, tôi đau đầu": ("SUCCESS", {"mẹ": ["S0249"], "self": ["S0272"]}),
    "Tôi không chắc mình có sốt không": ("NO_VALID_FEATURES", {}),
    "Tôi bị ho từ tuần trước, giờ lại ho": ("SUCCESS", {"self": ["S0057"]}),
    "toi bi dau dau": ("NO_VALID_FEATURES", {}),  # hạn chế: chưa linking được câu không dấu
    "Tôi đau bụng, nên khám khoa nào?": ("SUCCESS", {"self": ["S0249"]}),
    "Khoa nhi ở tầng mấy?": ("SKIPPED", {}),
    "Tôi đang đau ngực và khó thở dữ dội": ("SUPPRESSED_URGENT", {"self": ["S0074", "S0264"]}),
    "Đau đầu quá": ("NO_VALID_FEATURES", {}),
    "Cả nhà tôi đều bị đau bụng": ("NO_VALID_FEATURES", {}),
}


class StubMl:
    version = "stub"
    feature_index = {f"S{i:04d}": i - 1 for i in range(1, 307)}

    def predict(self, vector):
        return [{"specialty_code": "STUB", "score": 0.0}]


def nlp(text):
    intent, secondary, rows = CASES[text]
    keys = ("text", "start", "symptom_id", "assertion", "experiencer", "temporality", "resolved")
    entities = [{**dict(zip(keys, row)), "end": row[1] + len(row[0])} for row in rows]
    return {"primary_intent": intent, "secondary_intents": list(secondary), "entities": entities}


@pytest.mark.parametrize("text", list(CASES))
def test_real_output(text):
    response = AnalysisPipeline(nlp, StubMl()).analyze(text)
    status, subjects = EXPECTED[text]
    assert response["ml"]["status"] == status
    assert {p["subject"] for p in response["ml"]["predictions"]} == (set() if status == "SUPPRESSED_URGENT" else set(subjects))
    assert sorted(response["ml"]["used_symptom_ids"]) == sorted(i for ids in subjects.values() for i in ids)
    assert all(text[e["start"]:e["end"]] == e["text"] for e in response["nlp"]["entities"])
    assert response["safety"]["urgent_warning"] is ("khó thở dữ dội" in text)
