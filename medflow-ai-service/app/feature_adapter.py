"""Chuyển entity NLP thành vector multi-hot cho ML, mỗi người bệnh một vector riêng."""


_INTENSITY_WORDS = {"dội", "dữ dội", "du doi"}  # từ chỉ mức độ, NER đôi khi nhận nhầm là triệu chứng


def _exclusion_reason(entity):
    if entity["text"].casefold() in _INTENSITY_WORDS:
        return "intensity_modifier"
    if entity["assertion"] != "PRESENT":
        return "absent" if entity["assertion"] == "ABSENT" else "uncertain"
    if entity["resolved"] is True:
        return "resolved"
    if entity["temporality"] == "HISTORICAL":
        return "historical"
    if entity["experiencer"] == "MULTIPLE":
        return "multiple_subjects"
    if entity["experiencer"] == "UNKNOWN":
        return "unknown_experiencer"
    if entity["symptom_id"] == "UNKNOWN_SYMPTOM":
        return "unlinked"
    return None


def build_features(entities, feature_index):
    """feature_index: {symptom_id: vị trí cột} đúng thứ tự model ML đã học."""
    size = len(feature_index)
    if sorted(feature_index.values()) != list(range(size)):
        raise ValueError("feature index không liên tục 0..n-1")
    subjects, excluded, unsupported = {}, [], []
    for entity in entities:
        reason = _exclusion_reason(entity)
        symptom = entity["symptom_id"]
        if reason is None and symptom not in feature_index:
            unsupported.append(symptom)
            reason = "unsupported_feature"
        if reason:
            excluded.append({"text": entity["text"], "symptom_id": symptom, "reason": reason})
            continue
        group = subjects.setdefault(entity["subject"], {"experiencer": entity["experiencer"], "symptom_ids": set()})
        group["symptom_ids"].add(symptom)  # tái phát cùng triệu chứng chỉ đếm một lần

    for group in subjects.values():
        group["symptom_ids"] = sorted(group["symptom_ids"])
        vector = [0] * size
        for symptom in group["symptom_ids"]:
            vector[feature_index[symptom]] = 1
        group["vector"] = vector
    needs_clarification = any(e["reason"] in ("unknown_experiencer", "multiple_subjects", "unlinked") for e in excluded)
    return {"subjects": subjects, "excluded": excluded, "unsupported": sorted(set(unsupported)),
            "requires_clarification": needs_clarification}
