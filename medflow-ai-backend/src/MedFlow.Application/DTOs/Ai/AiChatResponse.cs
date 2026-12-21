namespace MedFlow.Application.DTOs.Ai;

/// <summary>
/// Hợp đồng trả về của POST /api/v1/ai/chat. <c>AnswerSource</c> ∈ llm | fallback | safety |
/// clarification. Không bao giờ chứa phần analysis thô của ai-service. <c>Suggestions</c> rỗng khi
/// <c>IsUrgent</c>; mỗi suggestion có tối đa 3 ca còn nhiều chỗ nhất trong 7 ngày tới.
/// <c>Doctors</c> là trường tuỳ chọn (thêm mới, không đổi trường cũ — frontend cũ vẫn hoạt động):
/// tối đa 3 bác sĩ mỗi khoa gợi ý, mỗi bác sĩ tối đa 3 ca còn chỗ theo giờ demo; bác sĩ không
/// còn ca nào đặt được bị loại khỏi danh sách.
/// </summary>
public sealed record AiChatResponse(
    string Answer,
    string AnswerSource,
    bool IsUrgent,
    bool NeedsMoreInfo,
    IReadOnlyList<AiChatSuggestionDto> Suggestions,
    IReadOnlyList<AiChatDoctorCardDto>? Doctors = null);
