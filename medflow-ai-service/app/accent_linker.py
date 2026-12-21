"""Câu gõ không dấu: NER hay gộp/bỏ sót, nên tìm thêm span bằng Dictionary V2.

Cụm khớp đúng một symptom ID thì gán; khớp nhiều ID thì để UNKNOWN_SYMPTOM để hỏi lại.
"""
import re
import unicodedata

MAX_WORDS = 6
# Bỏ dấu làm từ đơn trùng từ thường (bạn/bẩn, tim/tím...), nên từ ngắn chỉ nhận trong danh sách này.
SHORT_WORDS = {"ho", "sot", "ngua", "non", "met"}
_RESOLVED = re.compile(r"\bhet (?:bi )?$")


def strip_accents(text):
    decomposed = unicodedata.normalize("NFD", text.casefold())
    return "".join(c for c in decomposed if not unicodedata.combining(c)).replace("đ", "d")


class AccentLinker:
    def __init__(self, entries):
        """entries: danh sách {phrase, symptom_id} của Dictionary V2."""
        self.table = {}
        self.accented = {}
        for entry in entries:
            self.table.setdefault(strip_accents(entry["phrase"]).strip(), set()).add(entry["symptom_id"])
            self.accented.setdefault(unicodedata.normalize("NFC", entry["phrase"]).casefold().strip(), set()).add(entry["symptom_id"])

    @staticmethod
    def applies(text):
        return strip_accents(text) == unicodedata.normalize("NFC", text).casefold()

    def find(self, text):
        """[(start, end, symptom_id | None)], ưu tiên cụm dài nhất, không chồng lấn."""
        words = [(m.start(), m.end()) for m in re.finditer(r"\w+", text)]
        found, i = [], 0
        while i < len(words):
            for last in range(min(i + MAX_WORDS, len(words)), i, -1):
                start, end = words[i][0], words[last - 1][1]
                phrase = strip_accents(text[start:end])
                short = last - i == 1 and len(phrase) < 5 and phrase not in SHORT_WORDS
                ids = None if short else self.table.get(phrase)
                if ids:
                    found.append((start, end, next(iter(ids)) if len(ids) == 1 else None))
                    i = last
                    break
            else:
                i += 1
        return found

    def respan(self, text, nlp, raw):
        """Chạy lại head ngữ cảnh của model trên span từ Dictionary + span NER không chồng lấn."""
        matches = self.find(text)
        if not matches:
            return raw
        spans = [(s, e) for s, e, _ in matches]
        spans += [(x["start"], x["end"]) for x in raw["entities"]
                  if all(x["end"] <= s or x["start"] >= e for s, e, _ in matches)]
        result = nlp(text, sorted(spans))
        ids = {(s, e): symptom for s, e, symptom in matches}
        for entity in result["entities"]:
            key = (entity["start"], entity["end"])
            if key in ids:
                entity["symptom_id"] = ids[key] or "UNKNOWN_SYMPTOM"
                entity["linking_method"] = "dictionary_no_accent" if ids[key] else "ambiguous_no_accent"
        for entity in result["entities"]:
            # Model khó nhận "hết ..." khi câu không dấu.
            if _RESOLVED.search(text[:entity["start"]].lower()):
                entity["resolved"] = True
        return result

    def link_contained(self, mention):
        """Cụm UNKNOWN dài (model abstain) nhưng CHỨA cụm Dictionary — link theo cụm khớp sớm nhất.

        Triệu chứng chính thường đứng đầu cụm ("đau đầu chóng mặt" -> đau đầu), nên ưu tiên cụm khớp ở vị trí
        sớm nhất; cùng vị trí thì cụm dài hơn thắng. Chỉ nhận cụm map tới đúng một symptom_id, dài >= 4 ký tự
        để tránh nhiễu từ ngắn. Trả (symptom_id, cụm khớp) hoặc None. Câu không dấu đã qua `find` ở trên.
        """
        folded = unicodedata.normalize("NFC", mention).casefold()
        best = None  # (vị trí, -độ dài, symptom_id, cụm)
        for phrase, ids in self.accented.items():
            if len(phrase) < 4 or len(ids) != 1:
                continue
            pos = folded.find(phrase)
            if pos < 0:
                continue
            rank = (pos, -len(phrase))
            if best is None or rank < best[0]:
                best = (rank, next(iter(ids)), phrase)
        return (best[1], best[2]) if best else None
