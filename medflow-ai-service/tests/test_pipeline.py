"""14 ca tích hợp. Output NLP và ML ở đây là STUB: chỉ kiểm logic nối, không đo chất lượng model."""
import pytest

from app.feature_adapter import build_features
from app.pipeline import AnalysisPipeline, is_urgent

INDEX = {"S1": 0, "S2": 1, "S3": 2}
NAMES = {"ho": "S1", "đau đầu": "S2", "sốt": "S3", "đau bụng": "S2", "dau dau": "S2", "lạ": "S9"}


class StubMl:
    version, feature_index = "stub", INDEX

    def __init__(self, fail=False):
        self.fail = fail

    def predict(self, vector):
        if self.fail:
            raise RuntimeError("boom")
        return [{"specialty_code": "X", "score": 0.5}]


def stub_nlp(*entities, intent="SYMPTOM_REPORT"):
    """Mỗi entity: (mention, {field ghi đè})."""
    def run(text):
        rows, cursor = [], 0
        for mention, extra in entities:
            start = text.lower().index(mention, cursor)
            cursor = start + len(mention)
            rows.append({"text": mention, "start": start, "end": cursor, "symptom_id": NAMES[mention],
                         "assertion": "PRESENT", "experiencer": "SELF", "temporality": "CURRENT",
                         "resolved": False, **extra})
        return {"primary_intent": intent, "secondary_intents": [], "entities": rows}
    return run


def analyze(text, *entities, ml=None, **kw):
    return AnalysisPipeline(stub_nlp(*entities, **kw), ml or StubMl()).analyze(text)


def used(response):
    return sorted(response["ml"]["used_symptom_ids"])


def test_01_two_symptoms():
    assert used(analyze("Tôi bị ho và sốt", ("ho", {}), ("sốt", {}))) == ["S1", "S3"]


def test_02_negation_excluded():
    r = analyze("Tôi bị ho nhưng không sốt", ("ho", {}), ("sốt", {"assertion": "ABSENT"}))
    assert used(r) == ["S1"]


def test_03_resolved_excluded():
    r = analyze("Tôi hết ho rồi", ("ho", {"resolved": True}))
    assert r["ml"]["status"] == "NO_VALID_FEATURES"


def test_04_relative_is_not_the_asker():
    r = analyze("Mẹ tôi đang bị đau đầu", ("đau đầu", {}))
    assert r["ml"]["predictions"][0]["subject"] == "mẹ"
    assert r["nlp"]["entities"][0]["experiencer"] == "OTHER"


def test_05_subjects_not_merged():
    r = analyze("Mẹ tôi đau bụng, tôi đau đầu", ("đau bụng", {}), ("đau đầu", {}))
    assert [p["subject"] for p in r["ml"]["predictions"]] == ["mẹ", "self"]


def test_06_uncertain_excluded():
    r = analyze("Tôi không chắc mình có sốt không", ("sốt", {"assertion": "UNCERTAIN"}))
    assert used(r) == []


def test_07_recurrence_counted_once():
    r = analyze("Tôi bị ho từ tuần trước, giờ lại ho", ("ho", {"temporality": "HISTORICAL"}), ("ho", {}))
    assert used(r) == ["S1"]


def test_08_no_diacritics_subject():
    r = analyze("toi bi dau dau", ("dau dau", {"experiencer": "UNKNOWN"}))
    assert used(r) == ["S2"]


def test_09_secondary_department_intent():
    r = analyze("Tôi đau bụng, nên khám khoa nào?", ("đau bụng", {}))
    assert "DEPARTMENT_QUERY" in r["nlp"]["secondary_intents"]
    assert "DEPARTMENT_QUERY" not in r["nlp_raw"]["secondary_intents"]


def test_10_general_query_skips_ml():
    r = analyze("Khoa nhi ở tầng mấy?", intent="GENERAL_QUERY")
    assert r["ml"]["status"] == "SKIPPED"


@pytest.mark.parametrize("text,expected", [("Tôi đang đau ngực và khó thở dữ dội", True),
                                           ("Tôi không bị co giật", False), ("Tôi bị ho", False)])
def test_11_emergency(text, expected):
    assert is_urgent(text) is expected


# HARD rule cấp cứu: mỗi cụm dấu đỏ phải báo 115 ngay cả khi đứng một mình — đau ngực nhẹ vẫn báo (an toàn trước).
@pytest.mark.parametrize("text", ["Tôi đang đau ngực dữ dội", "Tôi đau ngực", "Tôi đau ngực nhẹ", "Tôi bị đau ngực"])
def test_emergency_chest_pain_alone(text):
    assert is_urgent(text)


@pytest.mark.parametrize("text", ["Tức ngực quá", "Tôi khó thở", "Tôi đang khó thở", "không thở được",
                                  "Tôi thở không ra hơi", "Bà tôi vừa ngất xỉu", "ông ấy ngất rồi",
                                  "em bé đang co giật", "Bệnh nhân liệt nửa người", "mặt méo miệng",
                                  "nói ngọng đột ngột", "đột nhiên nói ngọng", "vết thương chảy máu nhiều",
                                  "chảy máu cam không cầm", "Tôi ho ra máu", "khạc ra máu", "Tôi nôn ra máu",
                                  "Tôi ói ra máu", "Tôi đại tiện ra máu nhiều", "đi ngoài ra máu nhiều",
                                  "bé sốt cao co giật", "sốt cao mà co giật", "đau bụng dữ dội cứng bụng",
                                  "đau bụng quá, bụng cứng", "đau bụng dữ dội", "trẻ nuốt phải chất độc",
                                  "uống nhầm chất độc", "tôi muốn tự tử", "có ý định tự tử",
                                  "bà cụ bất tỉnh", "ra nhiều máu"])
def test_emergency_red_flag_clusters(text):
    assert is_urgent(text)


# Đau bụng thượng vị là triệu chứng tiêu hóa thường, không báo; tiểu tiện ra máu thuộc tiết niệu.
# Phủ định ngay trước cụm khớp thì không báo; lỗi chính tả cắn nhau (đoạn ngắn, máu mỡ) không khớp nhờ \b.
@pytest.mark.parametrize("text,expected", [("Tôi đau bụng thượng vị", False), ("Tôi đau bụng", False),
                                           ("bé sốt cao", False), ("Tôi đi tiểu ra máu", False),
                                           ("đi tiểu ra máu nhiều", False), ("tiểu ra máu", False),
                                           ("Tôi đại tiện ra máu", False), ("Tôi không bị ngất đâu", False),
                                           ("chẳng bị ngất xỉu", False), ("Tôi không đau ngực", False),
                                           ("Tôi hết bị co giật rồi", False), ("cụ nói ngọng", False),
                                           ("tức bụng", False), ("ngứa ngáy", False), ("máu mỡ trong tim", False),
                                           ("đoạn ngắn", False), ("thời đoạn ngất văn", False), ("sợi máu", False),
                                           ("đau đầu chóng mặt", False), ("không thở được", True)])
def test_emergency_false_positives_avoided(text, expected):
    assert is_urgent(text) is expected


def test_12_unsupported_id_not_mapped():
    r = analyze("Tôi bị lạ", ("lạ", {}))
    assert r["ml"]["unsupported_symptom_ids"] == ["S9"] and used(r) == []


def test_13_nlp_failure_safe():
    r = AnalysisPipeline(None, StubMl()).analyze("Tôi khó thở dữ dội")
    assert r["ml"]["status"] == "NLP_FAILED" and r["safety"]["urgent_warning"]


def test_14_ml_failure_keeps_nlp():
    r = analyze("Tôi bị ho", ("ho", {}), ml=StubMl(fail=True))
    assert r["ml"]["status"] == "ML_FAILED" and r["ml"]["predictions"] == [] and r["nlp"]["entities"]


def test_bad_feature_index_rejected():
    with pytest.raises(ValueError):
        build_features([], {"S1": 1})


def test_accent_linker_never_guesses():
    from app.accent_linker import AccentLinker

    linker = AccentLinker([{"phrase": "ho", "symptom_id": "S1"}, {"phrase": "đau hông", "symptom_id": "S2"},
                           {"phrase": "đau họng", "symptom_id": "S3"}, {"phrase": "ợ", "symptom_id": "S4"}])
    assert linker.find("toi bi ho va dau hong") == [(7, 9, "S1"), (13, 21, None)]
    assert linker.find("khoa nhi o tang may") == []
    assert linker.applies("toi bi ho") and not linker.applies("tôi bị ho")


@pytest.mark.parametrize("text,expected", [("dau nguc va kho tho du doi", True), ("toi khong bi co giat", False),
                                           ("uong tu tu thoi", False)])
def test_emergency_without_accents(text, expected):
    assert is_urgent(text) is expected


# Câu không dấu: mỗi cụm dấu đỏ vẫn phải báo. "tự tử" bỏ dấu trùng "từ từ" nên không bắt được — chấp nhận,
# để không báo động giả khi người dùng khuyên nhau "uống từ từ thôi".
@pytest.mark.parametrize("text", ["dau nguc nhe", "tuc nguc", "toi bi kho tho", "khong tho duoc", "tho khong ra hoi",
                                  "ngat xiu", "co giat", "liet nua nguoi", "meo mieng", "noi ngong dot ngot",
                                  "vet thuong chay mau nhieu", "ho ra mau", "non ra mau", "dai tien ra mau nhieu",
                                  "sot cao co giat", "dau bung du doi", "dau bung cung bung", "nuot phai chat doc"])
def test_emergency_red_flags_unaccented(text):
    assert is_urgent(text)


@pytest.mark.parametrize("text,expected", [("dau bung thuong vi", False), ("dai tien ra mau", False),
                                           ("di tieu ra mau nhieu", False), ("toi khong bi co giat", False),
                                           ("uong tu tu thoi", False), ("muon tu tu", False), ("y dinh tu tu", False)])
def test_emergency_unaccented_false_positives(text, expected):
    assert is_urgent(text) is expected


def test_urgent_suppresses_specialties():
    r = analyze("Tôi bị co giật và ho", ("ho", {}))
    assert r["ml"]["status"] == "SUPPRESSED_URGENT" and r["ml"]["predictions"] == [] and r["safety"]["message"]
