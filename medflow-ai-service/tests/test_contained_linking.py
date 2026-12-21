"""Linking fallback: cụm UNKNOWN chứa cụm Dictionary — link theo từ điển thay vì bỏ phí triệu chứng."""
from app.accent_linker import AccentLinker
from app.nlp_postprocess import postprocess

ENTRIES = [{"phrase": "đau bụng", "symptom_id": "S1"}, {"phrase": "đau đầu", "symptom_id": "S2"},
           {"phrase": "hồi hộp", "symptom_id": "S3"}, {"phrase": "tim đập nhanh", "symptom_id": "S3"},
           {"phrase": "chóng mặt", "symptom_id": "S4"}, {"phrase": "ho", "symptom_id": "S5"}]


def make_entity(text, symptom_id="UNKNOWN_SYMPTOM"):
    return {"text": text, "start": 0, "end": len(text), "symptom_id": symptom_id,
            "assertion": "PRESENT", "experiencer": "SELF", "temporality": "CURRENT", "resolved": False}


def run(mention, linker):
    raw = {"primary_intent": "SYMPTOM_REPORT", "secondary_intents": [], "entities": [make_entity(mention)]}
    return postprocess(mention, raw, linker)["entities"][0]


def test_contained_long_phrase_linked():
    linker = AccentLinker(ENTRIES)
    assert run("đau đầu chóng mặt kiểu mới", linker)["symptom_id"] == "S2"  # đau đầu đứng trước


def test_earliest_position_wins_over_length():
    """'chóng mặt' dài hơn 'đau đầu' nhưng đau đầu đứng đầu — chief complaint trước."""
    linker = AccentLinker(ENTRIES)
    assert run("đau đầu chóng mặt", linker)["symptom_id"] == "S2"
    assert run("chóng mặt và đau đầu", linker)["symptom_id"] == "S4"


def test_two_phrases_same_id_consistent():
    linker = AccentLinker(ENTRIES)
    assert run("hồi hộp tim đập nhanh", linker)["symptom_id"] == "S3"


def test_no_match_stays_unknown():
    linker = AccentLinker(ENTRIES)
    assert run("đau nhói ở gan bàn chân", linker)["symptom_id"] == "UNKNOWN_SYMPTOM"


def test_already_linked_untouched():
    linker = AccentLinker(ENTRIES)
    entity = run("đau bụng", linker)
    assert entity["symptom_id"] == "S1" and entity["linking_method"] == "dictionary_contained"
    # Entity đã link sẵn bởi model thì không ghi đè:
    raw = {"primary_intent": "SYMPTOM_REPORT", "secondary_intents": [],
           "entities": [make_entity("đau đầu dữ dội", "S2")]}
    assert postprocess("đau đầu dữ dội", raw, linker)["entities"][0]["symptom_id"] == "S2"


def test_no_linker_backward_compatible():
    raw = {"primary_intent": "SYMPTOM_REPORT", "secondary_intents": [], "entities": [make_entity("đau đầu chóng mặt")]}
    assert postprocess("đau đầu chóng mặt", raw)["entities"][0]["symptom_id"] == "UNKNOWN_SYMPTOM"
