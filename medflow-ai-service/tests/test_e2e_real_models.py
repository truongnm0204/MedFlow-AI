"""End-to-end với NLP V2 và ML model THẬT. Bỏ qua nếu chưa tải artifact về models/."""
import pytest
from fastapi.testclient import TestClient

from app.main import ROOT, app

pytestmark = pytest.mark.skipif(
    not all((ROOT / f"models/{n}/manifest.json").exists() for n in ("nlp/v2", "ml")),
    reason="chưa có models/nlp/v2 và models/ml")


@pytest.fixture(scope="module")
def client():
    with TestClient(app) as test_client:
        health = test_client.get("/health").json()
        assert health["status"] == "ok" and health["nlp_loaded"] and health["ml_loaded"]
        yield test_client


@pytest.mark.parametrize("text,status", [("Tôi bị ho và đau họng", "SUCCESS"), ("toi bi dau dau", "SUCCESS"),
                                         ("Mẹ tôi đau bụng, tôi đau đầu", "SUCCESS"), ("Tôi hết ho rồi", "NO_VALID_FEATURES"),
                                         ("Khoa nhi ở tầng mấy?", "SKIPPED")])
def test_end_to_end(client, text, status):
    assert client.post("/analyze", json={"text": text}).json()["ml"]["status"] == status


def test_negation_subjects_and_vector(client):
    body = client.post("/analyze", json={"text": "Tôi bị ho nhưng không sốt"}).json()
    assert body["ml"]["used_symptom_ids"] == ["S0057"]
    assert [e["reason"] for e in body["ml"]["excluded_symptoms"]] == ["absent"]
    body = client.post("/analyze", json={"text": "Mẹ tôi đau bụng, tôi đau đầu"}).json()
    assert [p["subject"] for p in body["ml"]["predictions"]] == ["mẹ", "self"]
    assert all(len(p["specialties"]) <= 3 for p in body["ml"]["predictions"])


def test_emergency_and_latency(client):
    body = client.post("/analyze", json={"text": "Tôi đang đau ngực và khó thở dữ dội"}).json()
    assert body["safety"]["urgent_warning"] and body["ml"]["status"] == "SUPPRESSED_URGENT"
    times = [client.post("/analyze", json={"text": "Tôi bị ho và đau họng"}).json()["latency_ms"] for _ in range(20)]
    print(f"latency_ms median CPU: {sorted(times)[10]}")


def test_predictor_order_and_size(client):
    ml = client.app.state.pipeline.ml
    assert ml.coef.shape == (27, 306) and sorted(ml.feature_index.values()) == list(range(306))
    with pytest.raises(ValueError):
        ml.predict([0] * 305)


# (câu, ID vào ML, {(mention, lý do loại)})
@pytest.mark.parametrize("text,used,excluded", [
    ("me toi bi ho va sot", ["S0057", "S0188"], set()),
    ("toi bi ho va dau hong", ["S0057"], {("dau hong", "unlinked")}),  # "đau họng" hay "đau hông": hỏi lại
    ("toi bi ho nhung khong sot", ["S0057"], {("sot", "absent")}),
    ("me toi bi ho, toi bi sot", ["S0057", "S0188"], set()),
    ("toi het ho roi nhung van sot", ["S0188"], {("ho", "resolved")}),
    ("dau nguc va kho tho du doi", [], {("dau nguc", "unknown_experiencer"), ("kho tho", "unknown_experiencer")}),
])
def test_unaccented_regression(client, text, used, excluded):
    body = client.post("/analyze", json={"text": text}).json()
    assert sorted(body["ml"]["used_symptom_ids"]) == used
    assert {(e["text"], e["reason"]) for e in body["ml"]["excluded_symptoms"]} == excluded
    assert all(text[e["start"]:e["end"]] == e["text"] for e in body["nlp"]["entities"])
    if text.startswith("me toi bi ho, toi"):
        assert [p["subject"] for p in body["ml"]["predictions"]] == ["me", "self"]
    if "nguc" in text:
        assert body["safety"]["urgent_warning"] and body["safety"]["requires_clarification"]
