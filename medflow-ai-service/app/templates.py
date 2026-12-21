"""Biến thể deterministic của các câu cố định — giảm cảm giác lặp mà vẫn test được.

Chọn biến thể theo hash nội dung câu người dùng (md5, đồng nhất giữa các process) — KHÔNG random,
nên cùng input luôn ra cùng biến thể, test lặp lại được. Câu cảnh báo cấp cứu 115 KHÔNG nằm ở đây:
safety giữ nguyên một dạng duy nhất, không bao giờ biến đổi.
"""
import hashlib


def pick(text, variants):
    """Deterministic theo nội dung câu: cùng câu -> cùng biến thể."""
    digest = hashlib.md5(text.casefold().strip().encode("utf-8")).digest()
    return variants[digest[0] % len(variants)]


# Câu hỏi lại khi thiếu chủ thể/ngữ cảnh — thay cho một câu lặp duy nhất trước đây.
CLARIFY_VARIANTS = (
    "Bạn cho mình hỏi rõ hơn: ai đang gặp triệu chứng này, và đó là những triệu chứng nào?",
    "Mình chưa rõ lắm — bạn cho biết ai đang bị và các triệu chứng cụ thể giúp mình nhé?",
    "Để hỗ trợ đúng hơn, bạn nói rõ giúp mình người bệnh là ai và đang có những biểu hiện gì nhé?",
)

# Đuôi mời kể thêm khi mới có ít triệu chứng — thay cho câu lặp "Bạn còn triệu chứng nào khác...".
MORE_SYMPTOMS_VARIANTS = (
    "Bạn còn triệu chứng nào khác, và bắt đầu từ khi nào?",
    "Ngoài ra bạn thấy khác lạ gì nữa không, và tình trạng bắt đầu từ lúc nào?",
    "Bạn có thấy thêm dấu hiệu nào khác không — và triệu chứng xuất hiện được bao lâu rồi?",
)

# Khi không nhận diện được cụm triệu chứng (UNKNOWN_SYMPTOM / model abstain).
UNRECOGNIZED_VARIANTS = (
    "Mình chưa nhận diện được rõ cụm triệu chứng này trong hệ thống.",
    "Cụm này mình chưa khớp được với triệu chứng chuẩn trong hệ thống.",
    "Mình chưa ghi nhận được cách diễn đạt này trong danh mục triệu chứng.",
)

# Gợi ý cách nói lại — kèm sau UNRECOGNIZED.
REPHRASE_HINTS = (
    "Bạn thử mô tả theo cách đơn giản hơn, ví dụ: đau + vị trí (\"đau bụng\", \"đau đầu\"), hoặc nêu thêm biểu hiện kèm theo.",
    "Bạn có thể nói ngắn gọn hơn như \"tôi bị đau bụng\" hoặc \"tôi bị ho\", hoặc cho biết thêm triệu chứng đi kèm.",
    "Thử diễn đạt theo mẫu: triệu chứng chính + vị trí + từ khi nào — ví dụ \"đau bụng từ sáng nay\".",
)

# Khi câu hỏi ngoài phạm vi catalog — dùng trong fallback.
OUT_OF_SCOPE_VARIANTS = (
    "Mình chưa có thông tin cho câu hỏi này, bạn vui lòng hỏi quầy lễ tân.",
    "Xin lỗi, phần này mình chưa có dữ liệu — quầy lễ tân sẽ hỗ trợ bạn nhé.",
    "Mình chưa có thông tin về vấn đề này; bạn liên hệ quầy lễ tân giúp mình nhé.",
)


def clarify(text):
    return pick(text, CLARIFY_VARIANTS)


def more_symptoms(text):
    return pick(text, MORE_SYMPTOMS_VARIANTS)


def unrecognized(text):
    return pick(text, UNRECOGNIZED_VARIANTS) + " " + pick(text, REPHRASE_HINTS)


def out_of_scope(text):
    return pick(text, OUT_OF_SCOPE_VARIANTS)
