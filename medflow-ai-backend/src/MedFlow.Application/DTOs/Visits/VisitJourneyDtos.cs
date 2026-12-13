namespace MedFlow.Application.DTOs.Visits;

/// <summary>
/// Bước hiện tại của lượt khám, suy ra từ dữ liệu thật (visits, diagnostic_orders, queue_entries,
/// visit_charges, payments, prescriptions, medication_dispenses). Không phải trạng thái mới được lưu.
/// </summary>
public static class VisitJourneySteps
{
    public const string ExamPaymentPending = "EXAM_PAYMENT_PENDING";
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

    // Đợt 2 (#1000/#1002): các bước "cần xếp lại / cần bác sĩ xem lại" — suy ra khi vé hàng đợi
    // đã đóng hoặc qua ngày nhưng lượt khám/chỉ định vẫn còn hiệu lực. Không phải Visit.Status mới.
    public const string NeedRequeueExam = "NEED_REQUEUE_EXAM";
    public const string NeedRequeueCls = "NEED_REQUEUE_CLS";
    public const string NeedDoctorReview = "NEED_DOCTOR_REVIEW";
}

public static class VisitJourneyLabels
{
    /// <summary>Nhãn trạng thái tổng hợp hiển thị cho bệnh nhân, suy từ journey (nguồn sự thật khi đã có visit).</summary>
    public static string StatusBannerLabel(string currentStep, bool allRequiredResultsReady = false)
    {
        if (allRequiredResultsReady)
            return "ĐÃ CÓ KẾT QUẢ - CHỜ QUAY LẠI BÁC SĨ";

        return currentStep switch
        {
            VisitJourneySteps.ExamPaymentPending => "CHỜ THANH TOÁN PHÍ KHÁM",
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
            VisitJourneySteps.NeedRequeueExam => "CẦN XẾP LẠI LƯỢT KHÁM",
            VisitJourneySteps.NeedRequeueCls => "CẦN XẾP LẠI LƯỢT CẬN LÂM SÀNG",
            VisitJourneySteps.NeedDoctorReview => "CẦN BÁC SĨ XEM LẠI CHỈ ĐỊNH",
            _ => "ĐANG CẬP NHẬT LỘ TRÌNH KHÁM"
        };
    }
}

public static class VisitJourneyDestinationTypes
{
    public const string ExaminationRoom = "EXAMINATION_ROOM";
    public const string DiagnosticRoom = "DIAGNOSTIC_ROOM";
    public const string Cashier = "CASHIER";
    public const string Pharmacy = "PHARMACY";
    public const string Reception = "RECEPTION";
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
    bool HasQr,
    bool RequiresFasting = false,
    decimal TotalAmount = 0m,
    string? SlipUrl = null,
    long? QueueEntryId = null,
    string? TicketNo = null,
    string? QueueStatus = null,
    int WaitingAhead = 0,
    long? ServicePointId = null,
    // Machine-state vé hàng đợi (đợt 2 contract): FE chỉ hiển thị số/phòng khi IsClosed=false && IsToday=true.
    bool IsClosed = false,
    bool IsToday = false,
    string? ClosedReason = null,
    bool NeedsNewTicket = false);

/// <summary>Việc bệnh nhân cần làm tiếp theo và nơi cần đến (kèm mã phòng/tầng-khu nếu dữ liệu có).</summary>
public sealed record VisitJourneyNextActionDto(
    string Instruction,
    string DestinationType,
    string? DestinationName,
    string? RoomCode,
    string? RoomLocation);

/// <summary>Vị trí hàng đợi hiện tại của lượt khám tại điểm dịch vụ (chỉ đọc từ queue_entries thật).</summary>
public sealed record VisitJourneyQueuePositionDto(
    string? TicketNo,
    string? Status,
    string? RoomName,
    string? RoomLocation,
    int WaitingAhead,
    long? ServicePointId);

/// <summary>Chỉ định bắt buộc chưa có kết quả chốt; kèm phòng và mốc kết quả dự kiến khi có dữ liệu thật.</summary>
public sealed record VisitJourneyPendingResultDto(
    long OrderId,
    string? OrderCode,
    string ServiceName,
    string? ResultStatus = null,
    bool IsFinalized = false,
    string? RoomName = null,
    string? RoomLocation = null,
    DateTime? ExpectedAt = null);

/// <summary>Lượt quay lại bác sĩ (RETURN_CONSULTATION) đang hoạt động của lượt khám, nếu đã được lễ tân tạo.</summary>
public sealed record VisitJourneyReturnQueueDto(
    string? TicketNo,
    string Status,
    string? RoomName,
    string? RoomLocation,
    long QueueEntryId,
    bool PresenceConfirmed = false);

/// <summary>Hẹn quay lại/trả kết quả đọc từ visit_return_schedules thật.</summary>
public sealed record VisitJourneyFollowUpDto(
    string Date,
    string? DoctorName,
    string? BookingUrl);

/// <summary>Một dòng thuốc trong đơn đang hoạt động; dữ liệu đọc từ prescription_items + visit_charges.</summary>
public sealed record VisitJourneyPrescriptionItemDto(
    string MedicineName,
    string? Dose,
    string? Usage,
    decimal? Quantity,
    decimal? LineTotal);

/// <summary>Đơn thuốc đang hoạt động của lượt khám kèm thanh toán thật của khoản phí MEDICINE.</summary>
public sealed record VisitJourneyPrescriptionDto(
    long PrescriptionId,
    string? PrescriptionCode,
    IReadOnlyList<VisitJourneyPrescriptionItemDto> Items,
    decimal TotalAmount,
    decimal PaidAmount,
    decimal OutstandingAmount,
    bool PaymentPending,
    bool CanDeclinePickup);

/// <summary>Quầy/nhà thuốc của cơ sở; floor/zone tách từ vị trí phòng nếu có.</summary>
public sealed record VisitJourneyCounterDto(
    string Name,
    string? Floor,
    string? Zone);

/// <summary>Các trạng thái nhà thuốc suy ra từ đơn thuốc, phiếu soạn/phát và thanh toán thật.</summary>
public static class VisitJourneyPharmacyStates
{
    public const string WaitingPayment = "WAITING_PAYMENT";
    public const string Preparing = "PREPARING";
    public const string Ready = "READY";
    public const string Dispensed = "DISPENSED";
    public const string NotCollected = "NOT_COLLECTED";
}

/// <summary>Trạng thái nhận thuốc tại nhà thuốc bệnh viện; ticketNo null khi chưa có queue entry PHARMACY.</summary>
public sealed record VisitJourneyPharmacyDto(
    string? TicketNo,
    string State,
    string? QueueStatus,
    VisitJourneyCounterDto? Counter,
    bool IsClosed = false,
    bool IsToday = false,
    string? ClosedReason = null,
    bool NeedsNewTicket = false);

/// <summary>Trạng thái quầy thuốc theo hợp đồng cổng BN (pharmacyQueue).</summary>
public sealed record VisitJourneyPharmacyQueueDto(
    string State,
    string? TicketNo,
    string? QueueStatus,
    string? ServicePointName,
    string? RoomLocation,
    DateTime? ReadyAt,
    DateTime? DispensedAt,
    bool IsClosed = false,
    bool IsToday = false,
    string? ClosedReason = null,
    bool NeedsNewTicket = false);

/// <summary>Lý do một vé hàng đợi bị đóng (contract đợt 2) — FE ẩn số/phòng khi vé đóng/qua ngày.</summary>
public static class VisitJourneyQueueClosedReasons
{
    /// <summary>Vé bị job đóng cuối ngày (QueueDayCloseService) thành DEFERRED.</summary>
    public const string DayClose = "DAY_CLOSE";

    public const string Cancelled = "CANCELLED";

    public const string Completed = "COMPLETED";
}

/// <summary>Dòng thuốc chưa có giá/khoản phí để bệnh nhân biết tên thuốc còn thiếu giá.</summary>
public sealed record VisitJourneyUnpricedItemDto(string MedicineName);

/// <summary>Giai đoạn cần thu tiền của lượt khám (suy từ visit_charges + đơn thuốc thật).</summary>
public static class VisitJourneyPaymentStages
{
    public const string Examination = "EXAM";
    public const string Diagnostic = "CLS";
    public const string Medicine = "MEDICINE";
}

/// <summary>Trạng thái thanh toán của một khoản phí trong khối payment của journey.</summary>
public static class VisitJourneyPaymentStatuses
{
    public const string Unpaid = "UNPAID";
    public const string Partial = "PARTIAL";
    public const string PaymentPending = "PAYMENT_PENDING";
    public const string Paid = "PAID";
    public const string Waived = "WAIVED";
    public const string Cancelled = "CANCELLED";
}

/// <summary>Một khoản phí cần thu trong khối payment của journey.</summary>
public sealed record VisitJourneyPaymentChargeDto(
    long ChargeId,
    string ChargeType,
    string? ServiceName,
    decimal Amount,
    decimal PaidAmount,
    decimal OutstandingAmount,
    string Status,
    bool CanPayByQr);

/// <summary>Các khoản cần thu ở bước hiện tại, tổng tiền và khả năng thanh toán QR qua endpoint có sẵn.</summary>
public sealed record VisitJourneyPaymentDto(
    string? Stage,
    IReadOnlyList<VisitJourneyPaymentChargeDto> Charges,
    decimal TotalAmount,
    decimal PaidAmount,
    decimal OutstandingAmount,
    bool QrAvailable,
    string QrEndpoint,
    string? Reason = null);

public sealed record VisitJourneyDto(
    string VisitCode,
    string VisitStatus,
    string CurrentStep,
    string StatusLabel,
    VisitJourneyNextActionDto? NextAction,
    IReadOnlyList<VisitJourneyDiagnosticItemDto> PendingDiagnostics,
    IReadOnlyList<VisitJourneyPendingResultDto>? PendingResults = null,
    VisitJourneyReturnQueueDto? ReturnQueue = null,
    VisitJourneyQueuePositionDto? QueuePosition = null,
    VisitJourneyFollowUpDto? FollowUp = null,
    long? MedicalRecordId = null,
    VisitJourneyPrescriptionDto? Prescription = null,
    VisitJourneyPharmacyDto? Pharmacy = null,
    VisitJourneyCounterDto? PharmacyCounter = null,
    IReadOnlyList<VisitJourneyUnpricedItemDto>? UnpricedItems = null,
    VisitJourneyPharmacyQueueDto? PharmacyQueue = null,
    VisitJourneyPaymentDto? Payment = null);

/// <summary>Tổng hợp khoản chưa thanh toán của một lượt khám cho hàng đợi lễ tân.</summary>
public sealed record VisitUnpaidSummaryDto(
    decimal UnpaidAmount,
    int UnpaidCount);

/// <summary>Mã các giai đoạn cố định của timeline lượt khám, đúng thứ tự vận hành.</summary>
public static class VisitTimelinePhases
{
    public const string Booked = "BOOKED";
    public const string CheckIn = "CHECKED_IN";
    public const string WaitingConsultation = "WAITING_EXAM";
    public const string FirstConsultation = "EXAM_1";
    public const string ClsPayment = "CLS_PAYMENT";
    public const string ClsExecution = "CLS_EXECUTION";
    public const string ClsResults = "WAITING_RESULT";
    public const string ReturnConsultation = "BACK_TO_DOCTOR";
    public const string Conclusion = "CONCLUSION_PRESCRIBE";
    public const string MedicinePayment = "PHARMACY_PAYMENT";
    public const string Pharmacy = "PHARMACY_RECEIVE";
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
    public const string PaymentPending = "UNPAID";
    public const string Paid = "PAID";
    public const string Received = "RECEIVED";
    public const string InProgress = "IN_PROGRESS";
    public const string TechnicalCompleted = "TECH_DONE";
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
    string? CurrentStageCode,
    DateTime GeneratedAt,
    IReadOnlyList<VisitTimelinePhaseDto> Stages);
