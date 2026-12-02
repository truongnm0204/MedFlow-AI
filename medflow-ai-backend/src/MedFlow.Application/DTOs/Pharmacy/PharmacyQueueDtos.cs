namespace MedFlow.Application.DTOs.Pharmacy;

/// <summary>
/// Filter/paging contract for <c>GET /api/v1/pharmacy/dispense-queue</c>.
/// <para>Tab values: ALL | CHO_THANH_TOAN | CHO_SOAN | DANG_SOAN | SAN_SANG_PHAT | DA_PHAT.</para>
/// <para>Payment values: ALL | UNPAID | PARTIAL | PAID | UNPRICED.</para>
/// </summary>
public sealed record GetPharmacyDispenseQueueRequest(
    string? Tab = null,
    int Page = 1,
    int PageSize = 20,
    DateOnly? Date = null,
    string? Keyword = null,
    string? PaymentStatus = null,
    string? Status = null,
    bool IncludeDispensedHistory = false,
    string? Sort = null);

/// <summary>Per-prescription medicine payment summary (never derived from unrelated visit payments).</summary>
public sealed record PharmacyPaymentSummaryDto(
    string Status,
    decimal Total,
    decimal Paid,
    decimal Unpaid,
    bool HasUnpricedCharges,
    string Currency,
    string? PaymentMethod,
    DateTime? PaidAt,
    int ChargeCount,
    int PaidChargeCount);

public sealed record PharmacyQueueStepSummaryDto(
    string Code,
    string State,
    bool CanProceed);

public sealed record PharmacyQueueCountsDto(
    int All,
    IReadOnlyDictionary<string, int> ByTab,
    IReadOnlyDictionary<string, int> ByPayment);

public sealed record PharmacyQueueItemDto(
    long PrescriptionId,
    string PrescriptionCode,
    long VisitId,
    string VisitCode,
    long PatientId,
    string PatientCode,
    string PatientName,
    string? Gender,
    DateOnly? DateOfBirth,
    int Age,
    string? PrescribingDoctor,
    string? DepartmentRoom,
    long? QueueEntryId,
    int? QueueNumber,
    string? TicketNo,
    string? QueueStatus,
    DateTime? PrescribedAt,
    int ItemCount,
    string Status,
    string Tab,
    PharmacyPaymentSummaryDto Payment,
    DateTime? ReservationExpiresAt,
    bool IsHoldExpired,
    bool CanCollectPayment,
    bool CanPrepare,
    bool CanDispense,
    IReadOnlyList<PharmacyQueueStepSummaryDto> Steps,
    string? BlockedReasonCode,
    string? BlockedReasonMessage,
    string? Priority = null,
    string? ManualPriority = null);

public sealed record PharmacyQueueResponseDto(
    IReadOnlyList<PharmacyQueueItemDto> Items,
    int TotalCount,
    int Page,
    int PageSize,
    PharmacyQueueCountsDto Counts,
    DateTime GeneratedAtUtc);
