"""Linking cho câu gõ không dấu: chỉ gán khi dạng bỏ dấu khớp đúng MỘT symptom ID."""
import unicodedata


def strip_accents(text):
    decomposed = unicodedata.normalize("NFD", text.casefold().strip())
    return "".join(c for c in decomposed if not unicodedata.combining(c)).replace("đ", "d")


class AccentLinker:
    def __init__(self, entries):
        """entries: danh sách {phrase, symptom_id} của Dictionary V2."""
        self.table = {}
        for entry in entries:
            self.table.setdefault(strip_accents(entry["phrase"]), set()).add(entry["symptom_id"])

    def link(self, entities):
        for entity in entities:
            mention = entity["text"].casefold().strip()
            # Chỉ áp dụng khi NLP chưa gán được, mention không có dấu và đủ dài để bớt mơ hồ.
            if entity["symptom_id"] != "UNKNOWN_SYMPTOM" or strip_accents(mention) != mention or len(mention) < 4:
                continue
            ids = self.table.get(mention, set())
            if len(ids) == 1:
                entity["symptom_id"], entity["linking_method"] = next(iter(ids)), "dictionary_no_accent"
        return entities
