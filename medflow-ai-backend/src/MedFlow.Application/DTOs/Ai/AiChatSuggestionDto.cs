namespace MedFlow.Application.DTOs.Ai;

public sealed record AiChatSuggestionDto(
    string DepartmentCode,
    string DepartmentName,
    string ServiceId,
    string ServiceName,
    IReadOnlyList<AiChatShiftDto> Shifts);
