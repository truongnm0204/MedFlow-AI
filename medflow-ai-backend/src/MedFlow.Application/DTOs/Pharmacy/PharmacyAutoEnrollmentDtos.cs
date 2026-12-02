namespace MedFlow.Application.DTOs.Pharmacy;

/// <summary>Kết quả cấp STT nhà thuốc tự động sau khi thanh toán đủ tiền thuốc.</summary>
public sealed record PharmacyAutoEnrollmentResultDto(
    bool Enqueued,
    string OutcomeCode,
    long? PrescriptionId,
    long? QueueEntryId,
    string? TicketNo);
