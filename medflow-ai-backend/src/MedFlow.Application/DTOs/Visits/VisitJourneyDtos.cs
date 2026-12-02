namespace MedFlow.Application.DTOs.Visits;

/// <summary>
/// Bước hiện tại của lượt khám, suy ra từ dữ liệu thật (visits, diagnostic_orders, queue_entries,
/// visit_charges, payments, prescriptions, medication_dispenses). Không phải trạng thái mới được lưu.
/// </summary>
public static class VisitJourneySteps
{
    public const string WaitingConsultation = "WAITING_CONSULTATION";
    public const string InConsultation = "IN_CONSULTATION";
    public const string ClsPaymentPending = "CLS_PAYMENT_PENDING";
    public const string ClsInProgress = "CLS_IN_PROGRESS";
    public const string AwaitingResults = "AWAITING_RESULTS";
    public const string ReturnConsultation = "RETURN_CONSULTATION";
    public const string PrescriptionPaymentPending = "PRESCRIPTION_PAYMENT_PENDING";
    public const string Pharmacy = "PHARMACY";
    public const string Completed = "COMPLETED";
    public const string Cancelled = "CANCELLED";
    public const string NoShow = "NO_SHOW";
}

public static class VisitJourneyDestinationTypes
{
    public const string ExaminationRoom = "EXAMINATION_ROOM";
    public const string DiagnosticRoom = "DIAGNOSTIC_ROOM";
    public const string Cashier = "CASHIER";
    public const string Pharmacy = "PHARMACY";
}

public static class VisitJourneyDiagnosticPaymentStatuses
{
    public const string Unpaid = "UNPAID";
    public const string PaymentPending = "PAYMENT_PENDING";
    public const string Paid = "PAID";
    public const string Waived = "WAIVED";
    public const string Cancelled = "CANCELLED";
}

/// <summary>Chỉ định CLS còn dang dở của lượt khám, kèm trạng thái thanh toán đọc từ charge/payment thật.</summary>
public sealed record VisitJourneyDiagnosticItemDto(
    long OrderId,
    string? OrderCode,
    long ServiceId,
    string ServiceCode,
    string ServiceName,
    string? RoomCode,
    string? RoomName,
    string? RoomLocation,
    string OrderStatus,
    string PaymentStatus,
    string PaymentStatusLabel,
    decimal Amount,
    bool HasQr);

/// <summary>Việc bệnh nhân cần làm tiếp theo và nơi cần đến (kèm mã phòng/tầng-khu nếu dữ liệu có).</summary>
public sealed record VisitJourneyNextActionDto(
    string Instruction,
    string DestinationType,
    string? DestinationName,
    string? RoomCode,
    string? RoomLocation);

public sealed record VisitJourneyDto(
    string VisitCode,
    string VisitStatus,
    string CurrentStep,
    VisitJourneyNextActionDto? NextAction,
    IReadOnlyList<VisitJourneyDiagnosticItemDto> PendingDiagnostics);

/// <summary>Tổng hợp khoản chưa thanh toán của một lượt khám cho hàng đợi lễ tân.</summary>
public sealed record VisitUnpaidSummaryDto(
    decimal UnpaidAmount,
    int UnpaidCount);
