"""Nhóm triệu chứng theo chuyên khoa — single source of truth cho overlay và follow-up.

Mỗi nhóm: tập symptom_id (theo symptom_dictionary_v2) và 1-2 câu hỏi follow-up đúng chuyên môn của nhóm đó.
Giới hạn an toàn: câu hỏi chỉ hỏi thêm triệu chứng/diễn tiến, không chẩn đoán, không gợi ý bệnh.
"""
from dataclasses import dataclass, field


@dataclass(frozen=True)
class SymptomGroup:
    key: str
    specialty_code: str           # mã chuyên khoa model ML dùng
    symptoms: frozenset           # symptom_id thuộc nhóm
    followups: tuple              # câu hỏi follow-up riêng của nhóm
    reason: str                   # lý do ngắn hiển thị khi gợi ý khoa


GROUPS = (
    SymptomGroup(
        key="GI", specialty_code="GASTROENTEROLOGY",
        symptoms=frozenset({
            "S0005",  # Buồn nôn
            "S0018",  # Chướng bụng / đầy hơi
            "S0147",  # Nôn
            "S0198",  # Táo bón xen tiêu chảy / đi ngoài
            "S0208",  # Tiêu chảy
            "S0220",  # Táo bón
            "S0249",  # Đau bụng
            "S0284",  # Ợ nóng / ợ chua
        }),
        followups=(
            "Cơn đau ở vị trí nào của bụng (quanh rốn, thượng vị, hố chậu phải/trái)?",
            "Triệu chứng có liên quan đến ăn uống không, và có kèm buồn nôn, nôn, tiêu chảy hoặc sốt không?",
        ),
        reason="triệu chứng thuộc đường tiêu hóa",
    ),
    SymptomGroup(
        key="RESP", specialty_code="PULMONOLOGY",
        symptoms=frozenset({
            "S0057",  # Ho
            "S0074",  # Khó thở
            "S0257",  # Đau họng
        }),
        followups=(
            "Ho khan hay ho có đờm, và đã kéo dài bao lâu?",
            "Có kèm sốt, đau họng, sổ mũi hoặc khò khè không?",
        ),
        reason="triệu chứng thuộc đường hô hấp",
    ),
    SymptomGroup(
        key="CARDIO", specialty_code="CARDIOLOGY",
        symptoms=frozenset({
            "S0064",  # Hồi hộp / tim đập nhanh
        }),
        followups=(
            "Lúc hồi hộp tim đập nhanh hay chậm, có đều không?",
            "Có kèm đau/tức ngực, khó thở hoặc choáng váng không?",
        ),
        reason="triệu chứng liên quan tim mạch",
    ),
    SymptomGroup(
        key="NEURO", specialty_code="NEUROLOGY",
        symptoms=frozenset({
            "S0272",  # Đau đầu
        }),
        followups=(
            "Cơn đau đầu ở vị trí nào, âm ỉ hay nhói từng cơn, kéo dài bao lâu?",
            "Có kèm buồn nôn, chóng mặt, sợ ánh sáng hoặc tê/yếu tay chân không?",
        ),
        reason="triệu chứng liên quan thần kinh",
    ),
    SymptomGroup(
        key="MSK", specialty_code="RHEUMATOLOGY",
        symptoms=frozenset({
            "S0253",  # Đau vai gáy
            "S0259",  # Đau khớp gối
            "S0260",  # Đau lưng
        }),
        followups=(
            "Vị trí đau có sưng, nóng đỏ không, và đau tăng khi vận động hay khi nghỉ?",
            "Có tiền sử chấn thương/va chạm gần đây không?",
        ),
        reason="triệu chứng cơ xương khớp",
    ),
    SymptomGroup(
        key="URO", specialty_code="NEPHROLOGY",
        symptoms=frozenset({
            "S0209",  # Tiểu buốt
            "S0215",  # Tiểu nhiều
            "S0216",  # Tiểu nhiều về đêm
        }),
        followups=(
            "Đi tiểu có buốt/rát, nước tiểu có đục hoặc có mùi khác thường không?",
            "Có kèm sốt hoặc đau lưng/đau hông không?",
        ),
        reason="triệu chứng tiết niệu",
    ),
    SymptomGroup(
        key="ID", specialty_code="INFECTIOUS_DISEASE",
        symptoms=frozenset({
            "S0188",  # Sốt
        }),
        followups=(
            "Sốt bao nhiêu độ, kéo dài mấy ngày rồi, có lúc nào hạ rồi lên lại không?",
            "Có kèm ho, đau họng, sổ mũi, ớn lạnh hoặc nổi mẩn không?",
        ),
        reason="sốt/triệu chứng nhiễm",
    ),
    SymptomGroup(
        key="EYE", specialty_code="OPHTHALMOLOGY",
        symptoms=frozenset({
            "S0262",  # Đau mắt / mờ mắt
            "S0139",  # Ngứa mắt
        }),
        followups=(
            "Triệu chứng ở một mắt hay cả hai, thị lực có giảm đột ngột không?",
            "Có kèm đỏ mắt, chảy nước mắt, sợ ánh sáng hoặc cộm/dị vật không?",
        ),
        reason="triệu chứng về mắt",
    ),
    SymptomGroup(
        key="DERM", specialty_code="DERMATOLOGY",
        symptoms=frozenset({
            "S0138",  # Ngứa
            "S0160",  # Nổi mẩn đỏ
            "S0156",  # Mẩn ngứa
        }),
        followups=(
            "Vùng da tổn thương ở đâu, có lan rộng không, xuất hiện từ khi nào?",
            "Có kèm sốt hoặc vừa dùng thuốc/thức ăn/mỹ phẩm lạ không?",
        ),
        reason="triệu chứng ngoài da",
    ),
)

BY_SPECIALTY = {g.specialty_code: g for g in GROUPS}


def group_for_symptoms(symptom_ids):
    """Nhóm đầu tiên có ít nhất một symptom_id trong `symptom_ids`; None nếu không thuộc nhóm nào."""
    ids = set(symptom_ids)
    for group in GROUPS:
        if ids & group.symptoms:
            return group
    return None


def groups_hit(symptom_ids):
    """Tất cả nhóm bị chạm, theo thứ tự khai báo — dùng khi một ca có nhiều nhóm (vd đau đầu + đau bụng)."""
    ids = set(symptom_ids)
    return [g for g in GROUPS if ids & g.symptoms]
