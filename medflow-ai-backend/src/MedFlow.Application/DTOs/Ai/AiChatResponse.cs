namespace MedFlow.Application.DTOs.Ai;

/// <summary>
/// Hợp đồng trả về của POST /api/v1/ai/chat. <c>AnswerSource</c> ∈ llm | fallback | safety |
/// clarification. Không bao giờ chứa phần analysis thô của ai-service. <c>Suggestions</c> rỗng khi
/// <c>IsUrgent</c>; mỗi suggestion có tối đa 3 ca còn nhiều chỗ nhất trong 7 ngày tới.
/// </summary>
public sealed record AiChatResponse(
    string Answer,
    string AnswerSource,
    bool IsUrgent,
    bool NeedsMoreInfo,
    IReadOnlyList<AiChatSuggestionDto> Suggestions);
