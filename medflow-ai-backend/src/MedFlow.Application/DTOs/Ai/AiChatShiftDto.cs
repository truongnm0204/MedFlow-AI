namespace MedFlow.Application.DTOs.Ai;

public sealed record AiChatShiftDto(
    string Date,
    string ShiftId,
    string Title,
    string TimeRange,
    int RemainingCapacity);
