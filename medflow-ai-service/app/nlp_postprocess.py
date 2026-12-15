"""Rule bổ sung sau NLP V2: chủ thể theo từng entity và intent phụ. Không sửa output gốc."""
import copy
import re

_KIN = r"(?:mẹ|má|bố|ba|cha|vợ|chồng|con|bé|cháu|ông|bà|anh|chị|em|bạn|me|bo|vo|chong|be)"
_SELF = r"(?:tôi|mình|tớ|toi|minh)"
_SUBJECT = re.compile(
    rf"(?P<multiple>(?:cả nhà|cả hai|mọi người trong nhà)(?: {_SELF})?)"
    rf"|(?P<other>\b{_KIN}(?: (?:trai|gái|ngoại|nội))?(?: (?:của )?(?:{_SELF}|nhà {_SELF}|nhà em))\b"
    rf"|(?:^|(?<=[,.;!?] ))(?:mẹ|má|bố|cha|vợ|chồng|bé|con)\b)"
    rf"|(?P<self>\b{_SELF}\b)")

_INTENT_RULES = {
    "DEPARTMENT_QUERY": r"khoa (?:nào|gì)|chuyên khoa (?:nào|gì)",
    "APPOINTMENT_REQUEST": r"đặt lịch|đặt hẹn|đăng ký khám|hẹn khám",
    "SERVICE_QUERY": r"bao nhiêu tiền|chi phí|giá (?:khám|dịch vụ)",
}


def find_subject(text, start):
    """(experiencer, subject) theo dấu hiệu chủ thể gần nhất đứng trước entity; None nếu không có."""
    last = None
    for match in _SUBJECT.finditer(text[:start].lower()):
        last = match
    if last is None:
        return None
    if last.lastgroup == "multiple":
        return "MULTIPLE", "multiple"
    if last.lastgroup == "self":
        return "SELF", "self"
    return "OTHER", last.group().split()[0]


def postprocess(text, raw):
    """Trả bản hiệu lực; `raw` giữ nguyên để debug."""
    result = copy.deepcopy(raw)
    applied = []
    for entity in result["entities"]:
        found = find_subject(text, entity["start"])
        entity["subject"] = {"SELF": "self", "MULTIPLE": "multiple", "OTHER": "other"}.get(entity["experiencer"], "unknown")
        if found:
            experiencer, entity["subject"] = found
            if experiencer != entity["experiencer"]:
                applied.append(f"experiencer:{entity['text']}:{entity['experiencer']}->{experiencer}")
                entity["experiencer"] = experiencer

    intents = [result["primary_intent"], *result["secondary_intents"]]
    lowered = text.lower()
    for intent, pattern in _INTENT_RULES.items():
        if intent not in intents and re.search(pattern, lowered):
            result["secondary_intents"].append(intent)
            applied.append(f"secondary:+{intent}")
    has_symptom = any(e["assertion"] == "PRESENT" for e in result["entities"])
    if has_symptom and "SYMPTOM_REPORT" not in intents:
        result["secondary_intents"].append("SYMPTOM_REPORT")
        applied.append("secondary:+SYMPTOM_REPORT")
    result["applied_rules"] = applied
    return result
