"""Truy xuất catalog bệnh viện theo khoa ML gợi ý và từ khóa trong câu hỏi."""
import json
import re

from app.accent_linker import strip_accents

# Mã chuyên khoa của model ML -> mã khoa trong catalog. Chuyên khoa không có ở đây: bệnh viện demo chưa có khoa.
SPECIALTY_TO_DEPARTMENT = {
    "CARDIOLOGY": "CARD", "DERMATOLOGY": "DERM", "ENDOCRINOLOGY": "ENDO", "GASTROENTEROLOGY": "GI",
    "GENERAL_INTERNAL_MEDICINE": "NOI", "GENERAL_SURGERY": "SURG", "INFECTIOUS_DISEASE": "ID",
    "NEPHROLOGY": "RENAL", "UROLOGY": "RENAL", "NEUROLOGY": "NEU", "OBSTETRICS_GYNECOLOGY": "OBGYN",
    "OPHTHALMOLOGY": "EYE", "OTORHINOLARYNGOLOGY": "ENT", "PEDIATRICS": "PED", "PULMONOLOGY": "HO",
    "RHEUMATOLOGY": "MSK", "TRAUMA_ORTHOPEDICS": "ORTHO",
}
_PRICE_WORDS = ("gia", "tien", "chi phi", "phi kham")


def _has(text, phrase):
    """Khớp nguyên từ: "nhi" không được khớp trong "nhieu"."""
    return re.search(rf"(?<!\w){re.escape(phrase)}(?!\w)", text) is not None


class Catalog:
    def __init__(self, path):
        self.data = json.loads(path.read_text(encoding="utf-8"))
        self.departments = {d["code"]: d["name"] for d in self.data["departments"]}

    def _service_line(self, service):
        price = f"{service['price_vnd']:,}".replace(",", ".") + " đ" if service["price_vnd"] else "chưa có giá"
        booking = "đặt lịch online được" if service["online_booking"] else "theo chỉ định, không đặt online"
        return f"{service['name']}: {price} ({booking})"

    def _department_doc(self, code):
        services = [self._service_line(s) for s in self.data["services"] if s["department_code"] == code]
        return {"id": f"department:{code}",
                "text": f"{self.departments[code]}. Dịch vụ: " + ("; ".join(services) or "chưa có dịch vụ trong catalog")}

    def retrieve(self, question, specialties=(), limit=6):
        """specialties: [{specialty_code, name_vi}]. Trả danh sách {id, text}."""
        hospital = self.data["hospital"]
        docs = [{"id": "hospital", "text": f"{hospital['name']}, địa chỉ {hospital['address']}. {self.data['note']}"}]
        codes = []
        for item in specialties:
            code = SPECIALTY_TO_DEPARTMENT.get(item["specialty_code"])
            if code in self.departments:
                codes.append(code)
            else:
                docs.append({"id": f"specialty:{item['specialty_code']}",
                             "text": f"Catalog không có khoa {item['name_vi']}; cần hỏi quầy lễ tân."})
        asked = f" {strip_accents(question)} "
        for code, name in self.departments.items():
            key = strip_accents(name).removeprefix("khoa ").removeprefix("phong ")
            if _has(asked, key):
                codes.append(code)
        matched = [s for s in self.data["services"] if _has(asked, strip_accents(s["name"]))]
        docs += [{"id": f"service:{s['code']}", "text": self._service_line(s)} for s in matched]
        docs += [self._department_doc(c) for c in dict.fromkeys(codes)]
        if not codes and not matched and any(_has(asked, w) for w in _PRICE_WORDS):
            exams = [self._service_line(s) for s in self.data["services"] if s["code"].endswith("-01")]
            docs.append({"id": "price:first-visit", "text": "Giá khám lần đầu: " + "; ".join(exams)})
        if not codes and _has(asked, "khoa"):
            docs.append({"id": "departments", "text": "Các khoa: " + ", ".join(self.departments.values())})
        return docs[:limit]
