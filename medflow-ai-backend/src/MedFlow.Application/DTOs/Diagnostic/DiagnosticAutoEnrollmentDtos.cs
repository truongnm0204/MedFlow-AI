namespace MedFlow.Application.DTOs.Diagnostic;

/// <summary>Kết quả cấp STT CLS cho một chỉ định đã settle.</summary>
public sealed record DiagnosticAutoEnrollmentItemDto(
    long DiagnosticOrderId,
    string? OrderCode,
    long? QueueEntryId,
    string? TicketNo,
    int? QueueNumber,
    long? ServicePointId,
    string OutcomeCode,
    string? Message);

public sealed record DiagnosticAutoEnrollmentResultDto(
    long VisitId,
    int SettledOrders,
    int Enqueued,
    int AlreadyEnqueued,
    int Skipped,
    IReadOnlyList<DiagnosticAutoEnrollmentItemDto> Items);
