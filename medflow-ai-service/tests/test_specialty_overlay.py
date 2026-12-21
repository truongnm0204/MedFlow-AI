"""Overlay hiệu chỉnh ML: chống thiên lệch ngoại/CTCH, boost khoa nội đúng, giữ nguyên chấn thương thật."""
from app.specialty_overlay import refine_specialties

LABELS = {"GASTROENTEROLOGY": "Tiêu hóa", "PULMONOLOGY": "Hô hấp", "NEUROLOGY": "Nội thần kinh",
          "CARDIOLOGY": "Tim mạch", "RHEUMATOLOGY": "Cơ xương khớp", "INFECTIOUS_DISEASE": "Truyền nhiễm",
          "DERMATOLOGY": "Da liễu", "OPHTHALMOLOGY": "Mắt", "NEPHROLOGY": "Nội thận"}


def surg(code, score):
    return {"specialty_code": code, "name_vi": code, "score": score}


def test_abdominal_pain_drops_surgery_and_boosts_gi():
    """Ca gốc của owner: đau bụng (S0249) — trước overlay trả Ngoại/CTCH/Ngoại mạch máu."""
    before = [surg("GENERAL_SURGERY", 0.66), surg("TRAUMA_ORTHOPEDICS", 0.657), surg("VASCULAR_SURGERY", 0.585)]
    out = refine_specialties(["S0249"], before, LABELS)
    codes = [s["specialty_code"] for s in out]
    assert codes[0] == "GASTROENTEROLOGY"
    assert not {"GENERAL_SURGERY", "TRAUMA_ORTHOPEDICS", "VASCULAR_SURGERY"} & set(codes)


def test_multi_group_boosts_both():
    """Đau đầu + đau bụng chạm hai nhóm — cả Tiêu hóa lẫn Thần kinh đều phải hiện diện."""
    out = refine_specialties(["S0272", "S0249"], [surg("VASCULAR_SURGERY", 0.76)], LABELS)
    codes = {s["specialty_code"] for s in out}
    assert {"GASTROENTEROLOGY", "NEUROLOGY"} <= codes


def test_trauma_symptom_keeps_surgical():
    """Có triệu chứng chấn thương thật (đau khớp gối) — overlay không được chạm vào kết quả."""
    before = [surg("TRAUMA_ORTHOPEDICS", 0.78), surg("NEPHROLOGY", 0.63)]
    out = refine_specialties(["S0259"], before, LABELS)
    assert [s["specialty_code"] for s in out] == ["TRAUMA_ORTHOPEDICS", "NEPHROLOGY"]


def test_unknown_group_untouched():
    """Triệu chứng không thuộc nhóm nào — overlay bất động."""
    before = [surg("GENERAL_SURGERY", 0.6)]
    assert refine_specialties(["S9999"], before, LABELS) == before


def test_empty_inputs():
    assert refine_specialties([], [surg("X", 0.9)], LABELS) == [surg("X", 0.9)]
    assert refine_specialties(["S0249"], [], LABELS) == [{"specialty_code": "GASTROENTEROLOGY",
                                                          "name_vi": "Tiêu hóa", "score": 0.72,
                                                          "reason": "triệu chứng thuộc đường tiêu hóa"}]


def test_never_invents_missing_label():
    """Khoa boost không có trong labels của model thì bỏ qua — không bịa tên."""
    out = refine_specialties(["S0249"], [], {})  # labels rỗng
    assert out == []


def test_reason_attached():
    out = refine_specialties(["S0057"], [], LABELS)
    assert out[0]["reason"] == "triệu chứng thuộc đường hô hấp"


def test_top3_capped():
    before = [surg("PEDIATRICS", 0.8), surg("INFECTIOUS_DISEASE", 0.7), surg("CARDIOLOGY", 0.6), surg("NEPHROLOGY", 0.55)]
    out = refine_specialties(["S0249"], before, LABELS)
    assert len(out) <= 3
