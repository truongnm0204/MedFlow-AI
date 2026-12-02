namespace MedFlow.Application.DTOs.Visits;

/// <summary>Kết quả tự cấp STT khám sau khi thanh toán đủ phí khám (post-commit, idempotent).</summary>
public sealed record ExaminationQueueAutoEnrollmentResultDto(
    bool Enqueued,
    string OutcomeCode,
    long? QueueEntryId,
    int? QueueNumber,
    string? TicketNo);
