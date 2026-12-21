"""Hiệu chỉnh deterministic sau ML — giảm thiên lệch ngoại/chấn thương của bản demo `ml_v1.0-demo`.

Bối cảnh (đo trên model thật, 2026-12-21): trọng số LR của các triệu chứng tiêu hóa phổ biến bị lệch
ngoại — S0249 "đau bụng" có coef mạnh nhất vào Ngoại mạch máu (+1.32) và Chấn thương chỉnh hình (+0.98),
trong khi intercept của Ngoại tổng quát (-0.14) cao hơn hẳn Tiêu hóa (-0.90) và Hô hấp (-0.96).
Kết hợp ngưỡng hiển thị MIN_SCORE 0.5, khoa đúng (Tiêu hóa 0.478) bị ẩn còn khoa sai (Ngoại 0.66) được gợi ý.
Không retrain được (model hash-verified, demo trong ngày) nên lớp này là bảng quy tắc nhỏ, reviewable,
chạy SAU ML trong pipeline và chỉ chỉnh danh sách khoa — response schema giữ nguyên.

Hai thao tác, chỉ áp khi bằng chứng triệu chứng chỉ hỗ trợ một nhóm khoa nội:
1. DROP-SURGICAL: loại các khoa ngoại bị phóng đại (GENERAL_SURGERY / TRAUMA_ORTHOPEDICS / VASCULAR_SURGERY /
   NEUROSURGERY / THORACIC_SURGERY) khỏi danh sách hiển thị. Không áp khi vector có triệu chứng chấn thương
   thật (đau chỗ gãy, đau khớp...).
2. BOOST: nếu khoa nội phù hợp chưa có trong danh sách (vì điểm ML bị chôn dưới ngưỡng), thêm với điểm đủ
   hiển thị. Không bao giờ thêm khoa ngoại.

Không đụng nhánh cấp cứu: urgent chạy trước và rỗng predictions riêng; overlay chỉ được gọi từ `_predict`.
"""
from app.symptom_groups import BY_SPECIALTY

# Khoa ngoại bị model demo phóng đại — loại khỏi hiển thị khi bằng chứng chỉ là nội.
_SURGICAL_CODES = {"GENERAL_SURGERY", "TRAUMA_ORTHOPEDICS", "VASCULAR_SURGERY",
                   "NEUROSURGERY", "THORACIC_SURGERY"}
# Triệu chứng gợi ý chấn thương/xương thật — khi có mặt thì overlay bất động (an toàn nhất).
_TRAUMA_SYMPTOMS = {
    "S0251",   # Đau chân gãy
    "S0271",   # Đau âm ỉ ở chỗ gãy
    "S0259",   # Đau khớp gối — tổn thương khớp cấp cũng hay vào CTCH, không chặn
}

# Điểm gán cho khoa boost: phải trên nhiễu sinh học của model demo (vd Sản phụ khoa 0.62 cho "buồn nôn",
# Huyết học 0.62 cho "táo bón") để khoa đúng đứng đầu, nhưng không chạm 1.0 — vẫn là sigmoid-scale, không phải xác suất.
_BOOST_SCORE = 0.72


def refine_specialties(symptom_ids, specialties, label_names):
    """`symptom_ids`: id đi vào vector của một subject. `specialties`: output MlPredictor.predict cho subject đó.
    `label_names`: map specialty_code -> name_vi từ labels.json của model (truyền từ MlPredictor, không hard-code).

    Mỗi entry giữ nguyên schema {specialty_code, name_vi, score} và được thêm trường `reason` ngắn — additive,
    client cũ bỏ qua được. Không thêm khoa ngoại, không đổi điểm của khoa giữ lại.
    """
    ids = set(symptom_ids)
    if not ids:
        return list(specialties)
    if ids & _TRAUMA_SYMPTOMS:
        return _with_reason(list(specialties))

    # Tất cả nhóm nội bị chạm — vd "đau đầu + đau bụng" chạm cả NEURO lẫn GI, cả hai đều xứng đáng gợi ý.
    targets = [g.specialty_code for g in BY_SPECIALTY.values() if ids & g.symptoms]
    if not targets:
        return _with_reason(list(specialties))

    result = [dict(s) for s in specialties if s["specialty_code"] not in _SURGICAL_CODES]
    for target in targets:
        if all(s["specialty_code"] != target for s in result):
            name = label_names.get(target)
            if name:  # không có trong labels của model thì bỏ qua — không bao giờ bịa tên khoa
                result.append({"specialty_code": target, "name_vi": name, "score": _BOOST_SCORE})
    result.sort(key=lambda s: -s["score"])
    return _with_reason(result[:3])


def _with_reason(specialties):
    """Gắn `reason` ngắn cho từng khoa theo nhóm triệu chứng — phục vụ hiển thị 2-3 khoa kèm lý do."""
    for item in specialties:
        group = BY_SPECIALTY.get(item["specialty_code"])
        if group and "reason" not in item:
            item["reason"] = group.reason
    return specialties
