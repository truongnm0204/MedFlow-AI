"""RAG + LLM. LLM ở đây là STUB; NLP/ML cũng stub. Kiểm routing, truy xuất, guardrail, fallback."""
from app.chat import ChatService, is_safe
from app.gemini_client import redact
from app.knowledge import Catalog
from app.main import ROOT
from app.pipeline import AnalysisPipeline
from tests.test_pipeline import StubMl, stub_nlp

CATALOG = Catalog(ROOT / "knowledge/hospital_catalog.json")


class NamedStubMl(StubMl):
    """ML stub có name_vi như model thật."""

    def predict(self, vector):
        return [{"specialty_code": "PULMONOLOGY", "name_vi": "Hô hấp", "score": 0.6}]


class StubLlm:
    def __init__(self, answer="Mời bạn tham khảo khoa trên.", fail=False):
        self.answer, self.fail, self.prompts = answer, fail, []

    def generate(self, prompt):
        self.prompts.append(prompt)
        if self.fail:
            raise TimeoutError()
        return self.answer


def chat(text, *entities, llm=None, **kw):
    llm = llm or StubLlm()
    return ChatService(AnalysisPipeline(stub_nlp(*entities, **kw), NamedStubMl()), CATALOG, llm).chat(text), llm


def test_emergency_never_calls_llm():
    reply, llm = chat("Tôi bị co giật", llm=StubLlm())
    assert reply["answer_source"] == "safety" and "115" in reply["answer"] and not llm.prompts


def test_emergency_short_circuits_clarification():
    # Triệu chứng UNKNOWN thường hỏi lại — nhưng đau ngực là dấu đỏ nên phải báo 115 ngay, không hỏi.
    reply, llm = chat("Tôi đau ngực dữ dội", ("đau ngực", {"experiencer": "UNKNOWN"}))
    assert reply["answer_source"] == "safety" and "115" in reply["answer"] and not llm.prompts


def test_unknown_subject_asks_back():
    reply, llm = chat("Đau đầu quá", ("đau đầu", {"experiencer": "UNKNOWN"}))
    assert reply["answer_source"] == "clarification" and not llm.prompts


def test_price_question_grounded_in_catalog():
    reply, llm = chat("Khám tim mạch bao nhiêu tiền?", intent="SERVICE_QUERY")
    assert "department:CARD" in reply["sources"] and "220.000 đ" in llm.prompts[0]


def test_personal_data_redacted_before_llm():
    _, llm = chat("Khoa nhi ở đâu, số tôi 0912 345 678, mail a.b@c.vn", intent="GENERAL_QUERY")
    assert "0912" not in llm.prompts[0] and "a.b@c.vn" not in llm.prompts[0]
    assert redact("gọi 0912345678") == "gọi [số]"


def test_llm_failure_falls_back():
    reply, _ = chat("Khoa nhi có khám không?", llm=StubLlm(fail=True), intent="GENERAL_QUERY")
    assert reply["answer_source"] == "fallback" and "Khoa Nhi" in reply["answer"]


def test_guardrail_rejects_medicine_and_invented_price():
    assert not is_safe("Bạn uống thuốc paracetamol 500mg", "")
    assert not is_safe("Giá 999.000 đ", "Khám: 220.000 đ")
    assert is_safe("Giá 220,000 đ", "Khám: 220.000 đ")
    reply, _ = chat("Khoa nhi có khám không?", llm=StubLlm("Uống thuốc đi"), intent="GENERAL_QUERY")
    assert reply["answer_source"] == "fallback"


def test_department_match_is_whole_word():
    ids = [d["id"] for d in CATALOG.retrieve("Khám tim mạch bao nhiêu tiền?")]
    assert "department:CARD" in ids and "department:PED" not in ids


def test_env_file_does_not_override_environment(tmp_path, monkeypatch):
    from app.gemini_client import load_env_file

    monkeypatch.setenv("MEDFLOW_A", "from-env")
    monkeypatch.delenv("MEDFLOW_B", raising=False)
    (tmp_path / ".env").write_text("MEDFLOW_A=file\nMEDFLOW_B='x'\n# c\nEMPTY=\n", encoding="utf-8")
    load_env_file(tmp_path / ".env")
    import os
    assert os.environ["MEDFLOW_A"] == "from-env" and os.environ["MEDFLOW_B"] == "x"
    monkeypatch.delenv("MEDFLOW_B")


def test_medicine_question_fallback_refuses_clearly():
    reply, _ = chat("Tôi bị ho, uống thuốc gì?", ("ho", {}), llm=StubLlm("Không kê đơn được"))
    assert reply["answer_source"] == "fallback" and "không tư vấn thuốc" in reply["answer"]
