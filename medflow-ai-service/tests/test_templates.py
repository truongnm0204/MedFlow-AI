"""Biến thể template deterministic: cùng câu -> cùng biến thể; khác câu -> có thể khác; 115 không bao giờ biến đổi."""
from app.pipeline import _URGENT_MESSAGE
from app.templates import clarify, more_symptoms, out_of_scope, pick, unrecognized


def test_deterministic_same_input():
    text = "tôi bị đau bụng"
    assert clarify(text) == clarify(text)
    assert more_symptoms(text) == more_symptoms(text)
    assert unrecognized(text) == unrecognized(text)


def test_variants_exist_across_inputs():
    """Nhiều câu khác nhau phải cho ít nhất 2 biến thể khác nhau (hash không đổi một màu)."""
    outs = {clarify(f"câu thử số {i} xyz") for i in range(20)}
    assert len(outs) > 1


def test_no_repetition_of_full_fixed_sentence():
    """Câu clarify cũ lặp một mẫu duy nhất — giờ phải là một trong các biến thể, không hard-code một câu."""
    from app.templates import CLARIFY_VARIANTS
    assert len(CLARIFY_VARIANTS) >= 3
    assert all(clarify(f"x{i}") in CLARIFY_VARIANTS for i in range(10))


def test_emergency_message_never_varies():
    """An toàn là tuyệt đối: không có hàm pick nào chạm vào câu 115."""
    assert "115" in _URGENT_MESSAGE
    # Không biến thể: templates không export gì liên quan urgent.
    import app.templates as t
    assert not [n for n in dir(t) if "urgent" in n.lower() or "115" in n]


def test_out_of_scope_variants_cover_old():
    assert out_of_scope("abc") != ""
