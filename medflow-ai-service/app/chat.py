"""Phân tích -> truy xuất -> LLM. Cấp cứu và hỏi lại dùng câu cố định, không gọi LLM."""
import logging
import re

from app.gemini_client import redact

log = logging.getLogger("medflow.ai")

DISCLAIMER = "Thông tin chỉ để tham khảo, không thay thế ý kiến bác sĩ."
_CLARIFY = "Bạn cho mình hỏi rõ hơn: ai đang gặp triệu chứng này, và đó là những triệu chứng nào?"
_FORBIDDEN = re.compile(r"\d\s?mg\b|liều (?:dùng|lượng)|uống thuốc|kê đơn|bạn (?:bị|mắc) bệnh", re.I)
_MEDICINE = re.compile(r"thuốc|thuoc", re.I)
_NO_MEDICINE = "Mình không tư vấn thuốc hay cách điều trị; bạn hãy hỏi bác sĩ hoặc dược sĩ."
_MONEY = re.compile(r"\d{1,3}(?:[.,]\d{3})+")


def is_safe(answer, context):
    """Chặn lời khuyên thuốc/chẩn đoán và số tiền không có trong tài liệu."""
    allowed = {m.replace(",", ".") for m in _MONEY.findall(context)}
    return bool(answer) and not _FORBIDDEN.search(answer) and all(
        m.replace(",", ".") in allowed for m in _MONEY.findall(answer))


def fallback_answer(docs, specialties):
    lines = []
    if specialties:
        lines.append("Chuyên khoa có thể tham khảo: " + ", ".join(s["name_vi"] for s in specialties) + ".")
    lines += [d["text"] for d in docs if d["id"] != "hospital"][:3]
    return "\n".join(lines) or "Mình chưa có thông tin cho câu hỏi này, bạn vui lòng hỏi quầy lễ tân."


class ChatService:
    def __init__(self, pipeline, catalog, llm=None):
        self.pipeline, self.catalog, self.llm = pipeline, catalog, llm

    def chat(self, text):
        analysis = self.pipeline.analyze(text)
        ml, safety = analysis["ml"], analysis["safety"]
        if safety["urgent_warning"]:
            return self._reply(safety["message"], "safety", [], analysis)
        if safety["requires_clarification"] and not ml["predictions"]:
            return self._reply(_CLARIFY, "clarification", [], analysis)

        specialties = list({s["specialty_code"]: s for p in ml["predictions"] for s in p["specialties"]}.values())
        docs = self.catalog.retrieve(text, specialties)
        context = "\n".join(f"[{d['id']}] {d['text']}" for d in docs)
        answer, source = self._generate(text, analysis, context), "llm"
        if answer is None:
            answer, source = fallback_answer(docs, specialties), "fallback"
            if _MEDICINE.search(text):
                answer = f"{_NO_MEDICINE}\n{answer}"
        if safety["requires_clarification"] or any(p["needs_more_info"] for p in ml["predictions"]):
            answer += "\nBạn còn triệu chứng nào khác, và bắt đầu từ khi nào?"
        return self._reply(answer, source, [d["id"] for d in docs], analysis)

    def _generate(self, text, analysis, context):
        if self.llm is None:
            return None
        nlp = analysis["nlp"] or {"entities": []}
        findings = [f"{e['text']} ({e['assertion']}, người: {e['subject']})" for e in nlp["entities"]]
        suggested = [f"{p['subject']}: " + ", ".join(s["name_vi"] for s in p["specialties"])
                     for p in analysis["ml"]["predictions"]]
        prompt = (f"PHÂN TÍCH:\nTriệu chứng: {findings or 'không có'}\nChuyên khoa gợi ý: {suggested or 'không có'}\n\n"
                  f"TÀI LIỆU:\n{context}\n\nCÂU HỎI: {redact(text)}")
        try:
            answer = self.llm.generate(prompt)
        except Exception as error:
            log.error("llm failed: %s %s", type(error).__name__, getattr(error, "code", ""))
            return None
        if not is_safe(answer, context):
            log.warning("llm answer rejected by guardrail")
            return None
        return answer

    def _reply(self, answer, source, sources, analysis):
        return {"answer": f"{answer}\n\n{DISCLAIMER}", "answer_source": source, "sources": sources,
                "analysis": analysis}
