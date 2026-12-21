"""Phân tích -> truy xuất -> LLM. Cấp cứu và hỏi lại dùng câu cố định, không gọi LLM."""
import logging
import re

from app.llm_config import redact
from app.symptom_groups import BY_SPECIALTY, groups_hit
from app.templates import clarify as t_clarify, more_symptoms as t_more, out_of_scope as t_oos, unrecognized as t_unrec

log = logging.getLogger("medflow.ai")

DISCLAIMER = "Thông tin chỉ để tham khảo, không thay thế ý kiến bác sĩ."
_FORBIDDEN = re.compile(r"\d\s?mg\b|liều (?:dùng|lượng)|uống thuốc|kê đơn|bạn (?:bị|mắc) bệnh", re.I)
_MEDICINE = re.compile(r"thuốc|thuoc", re.I)
_NO_MEDICINE = "Mình không tư vấn thuốc hay cách điều trị; bạn hãy hỏi bác sĩ hoặc dược sĩ."
_MONEY = re.compile(r"\d{1,3}(?:[.,]\d{3})+")


def is_safe(answer, context):
    """Chặn lời khuyên thuốc/chẩn đoán và số tiền không có trong tài liệu."""
    allowed = {m.replace(",", ".") for m in _MONEY.findall(context)}
    return bool(answer) and not _FORBIDDEN.search(answer) and all(
        m.replace(",", ".") in allowed for m in _MONEY.findall(answer))


def specialty_line(specialty):
    """Một khoa kèm lý do ngắn nếu overlay đã gắn — 'Tiêu hóa (triệu chứng thuộc đường tiêu hóa)'."""
    reason = specialty.get("reason")
    return f"{specialty['name_vi']} ({reason})" if reason else specialty["name_vi"]


def fallback_answer(docs, specialties, question=""):
    lines = []
    if specialties:
        lines.append("Chuyên khoa có thể tham khảo: " + ", ".join(specialty_line(s) for s in specialties) + ".")
    lines += [d["text"] for d in docs if d["id"] != "hospital"][:3]
    return "\n".join(lines) or t_oos(question)


class ChatService:
    def __init__(self, pipeline, catalog, llm=None):
        self.pipeline, self.catalog, self.llm = pipeline, catalog, llm

    def chat(self, text):
        analysis = self.pipeline.analyze(text)
        ml, safety = analysis["ml"], analysis["safety"]
        # 115 short-circuit: câu cố định duy nhất, không biến thể, không LLM — giữ nguyên tuyệt đối.
        if safety["urgent_warning"]:
            return self._reply(safety["message"], "safety", [], analysis)
        if safety["requires_clarification"] and not ml["predictions"]:
            return self._reply(self._clarify_message(text, analysis), "clarification", [], analysis)

        specialties = list({s["specialty_code"]: s for p in ml["predictions"] for s in p["specialties"]}.values())
        docs = self.catalog.retrieve(text, specialties)
        context = "\n".join(f"[{d['id']}] {d['text']}" for d in docs)
        answer, source = self._generate(text, analysis, context), "llm"
        if answer is None:
            answer, source = fallback_answer(docs, specialties, text), "fallback"
            if _MEDICINE.search(text):
                answer = f"{_NO_MEDICINE}\n{answer}"
        followup = self._followup(text, analysis)
        if followup:
            answer += "\n" + followup
        return self._reply(answer, source, [d["id"] for d in docs], analysis)

    def _clarify_message(self, text, analysis):
        """Hỏi lại khi thiếu ngữ cảnh — nói rõ chưa nhận diện được cụm nào thay vì câu chung lặp lại."""
        ml = analysis["ml"]
        unlinked = [e["text"] for e in ml["excluded_symptoms"] if e["reason"] in ("unlinked", "unsupported_feature")]
        if unlinked:
            shown = " và ".join(f'"{t}"' for t in unlinked[:2])
            # Đã nhận được phần nào thì hỏi tiếp theo phần đó; chưa nhận được gì thì gợi ý cách nói lại.
            known = ml["used_symptom_ids"]
            if known:
                groups = groups_hit(known)
                if groups:
                    return (f"Mình chưa nhận diện được cụm {shown}, nhưng đã ghi nhận triệu chứng khác của bạn. "
                            + groups[0].followups[0])
            # t_unrec có 2 biến thể mở đầu khác nhau — thay cả hai dạng bằng cụm cụ thể.
            return (t_unrec(text)
                    .replace("cụm triệu chứng này", f"cụm {shown}")
                    .replace("Cụm này mình chưa khớp được", f"Cụm {shown} mình chưa khớp được")
                    .replace("cách diễn đạt này", f"cách diễn đạt {shown}"))
        return t_clarify(text)

    def _followup(self, text, analysis):
        """Câu hỏi tiếp theo — theo nhóm triệu chứng thay vì câu chung; không hỏi lại điều user đã nói."""
        ml = analysis["ml"]
        symptom_ids = ml["used_symptom_ids"]
        if not symptom_ids:
            return None
        if not (len(symptom_ids) < 2 or any(p["needs_more_info"] for p in ml["predictions"])):
            return None
        asked = text.casefold()
        for group in groups_hit(symptom_ids):
            for question in group.followups:
                if not _already_answered(question, asked):
                    return question
        return t_more(text)

    def _generate(self, text, analysis, context):
        if self.llm is None:
            return None
        nlp = analysis["nlp"] or {"entities": []}
        findings = [f"{e['text']} ({e['assertion']}, người: {e['subject']})" for e in nlp["entities"]]
        suggested = [f"{p['subject']}: " + ", ".join(specialty_line(s) for s in p["specialties"])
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


_POSITION_WORDS = re.compile(r"bên (?:trái|phải)|quanh rốn|thượng vị|hố chậu|vùng|vị trí")
_DURATION_WORDS = re.compile(r"\d|ngày|tuần|tháng|hôm|độ|giờ|tiếng|lâu")


def _already_answered(question, asked):
    """User đã nói vị trí/thời gian/mức độ rồi thì câu hỏi cùng chủ đề là thừa — bỏ qua.

    Chủ đề nhận diện theo từ khóa trong CÂU HỎI: hỏi vị trí khi user đã nêu vị trí; hỏi bao lâu/bao nhiêu
    khi user đã có số đo/mốc thời gian. Heuristic nhỏ, ưu tiên không lặp — sót thì rơi về câu chung.
    """
    asks_position = "vị trí" in question or "ở đâu" in question
    asks_duration = any(w in question for w in ("bao lâu", "bao nhiêu", "từ khi nào", "mấy ngày", "kéo dài"))
    if asks_position and _POSITION_WORDS.search(asked):
        return True
    if asks_duration and _DURATION_WORDS.search(asked):
        return True
    return False

