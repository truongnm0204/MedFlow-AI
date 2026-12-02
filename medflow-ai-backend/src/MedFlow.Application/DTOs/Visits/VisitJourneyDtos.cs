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

public static class VisitJourneyLabels
{
    /// <summary>Nhãn trạng thái tổng hợp hiển thị cho bệnh nhân, suy từ journey (nguồn sự thật khi đã có visit).</summary>
    public static string StatusBannerLabel(string currentStep) => currentStep switch
    {
        VisitJourneySteps.WaitingConsultation => "ĐÃ CHECK-IN - ĐANG CHỜ KHÁM",
        VisitJourneySteps.InConsultation => "ĐANG KHÁM",
        VisitJourneySteps.ClsPaymentPending => "CHỜ THANH TOÁN PHÍ CẬN LÂM SÀNG",
        VisitJourneySteps.ClsInProgress => "ĐANG THỰC HIỆN CẬN LÂM SÀNG",
        VisitJourneySteps.AwaitingResults => "ĐANG CHỜ KẾT QUẢ CẬN LÂM SÀNG",
        VisitJourneySteps.ReturnConsultation => "QUAY LẠI BÁC SĨ ĐỌC KẾT QUẢ",
        VisitJourneySteps.PrescriptionPaymentPending => "CHỜ THANH TOÁN TIỀN THUỐC",
        VisitJourneySteps.Pharmacy => "CHỜ NHẬN THUỐC",
        VisitJourneySteps.Completed => "ĐÃ HOÀN TẤT KHÁM",
        VisitJourneySteps.Cancelled => "ĐÃ HỦY LỊCH",
        VisitJourneySteps.NoShow => "VẮNG MẶT - KHÔNG ĐẾN KHÁM",
        _ => "ĐANG CẬP NHẬT LỘ TRÌNH KHÁM"
    };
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

/// <summary>Mã các giai đoạn cố định của timeline lượt khám, đúng thứ tự vận hành.</summary>
public static class VisitTimelinePhases
{
    public const string Booked = "BOOKED";
    public const string CheckIn = "CHECK_IN";
    public const string WaitingConsultation = "WAITING_CONSULTATION";
    public const string FirstConsultation = "FIRST_CONSULTATION";
    public const string ClsPayment = "CLS_PAYMENT";
    public const string ClsExecution = "CLS_EXECUTION";
    public const string ClsResults = "CLS_RESULTS";
    public const string ReturnConsultation = "RETURN_CONSULTATION";
    public const string Conclusion = "CONCLUSION";
    public const string MedicinePayment = "MEDICINE_PAYMENT";
    public const string Pharmacy = "PHARMACY";
    public const string Completed = "COMPLETED";
    public const string FollowUp = "FOLLOW_UP";
}

public static class VisitTimelineStates
{
    public const string Done = "DONE";
    public const string Current = "CURRENT";
    public const string Upcoming = "UPCOMING";
    public const string Skipped = "SKIPPED";
}

/// <summary>Trạng thái con của một chỉ định trong giai đoạn thực hiện CLS.</summary>
public static class VisitTimelineDiagnosticSubStates
{
    public const string PaymentPending = "PAYMENT_PENDING";
    public const string Paid = "PAID";
    public const string Received = "RECEIVED";
    public const string InProgress = "IN_PROGRESS";
    public const string TechnicalCompleted = "TECHNICAL_COMPLETED";
    public const string ResultReady = "RESULT_READY";
}

/// <summary>Một chỉ định CLS trong giai đoạn "Thực hiện CLS", đọc từ order/queue/result thật.</summary>
public sealed record VisitTimelineDiagnosticDto(
    long OrderId,
    string? OrderCode,
    string ServiceCode,
    string ServiceName,
    string SubState,
    string SubStateLabel,
    string? ServicePointName,
    string? RoomName,
    string? RoomLocation,
    DateTime? StartedAt,
    DateTime? CompletedAt);

/// <summary>Một giai đoạn timeline; Diagnostics chỉ có dữ liệu ở giai đoạn CLS_EXECUTION.</summary>
public sealed record VisitTimelinePhaseDto(
    string Code,
    string Label,
    string State,
    DateTime? StartedAt,
    DateTime? CompletedAt,
    string? Location,
    string? Note,
    IReadOnlyList<VisitTimelineDiagnosticDto> Diagnostics);

public sealed record VisitTimelineDto(
    long VisitId,
    string VisitCode,
    string VisitStatus,
    string CurrentStep,
    DateTime GeneratedAt,
    IReadOnlyList<VisitTimelinePhaseDto> Phases);
