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
        assert test_client.get("/health").json() == {"status": "ok", "nlp_loaded": True, "ml_loaded": True}
        yield test_client


@pytest.mark.parametrize("text,status", [("Tôi bị ho và đau họng", "SUCCESS"), ("toi bi dau dau", "SUCCESS"),
                                         ("Mẹ tôi đau bụng, tôi đau đầu", "SUCCESS"), ("Tôi hết ho rồi", "NO_VALID_FEATURES"),
                                         ("Khoa nhi ở tầng mấy?", "SKIPPED")])
def test_end_to_end(client, text, status):
    assert client.post("/analyze", json={"text": text}).json()["ml"]["status"] == status
