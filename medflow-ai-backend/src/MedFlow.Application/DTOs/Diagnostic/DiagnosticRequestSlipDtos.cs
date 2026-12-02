namespace MedFlow.Application.DTOs.Diagnostic;

/// <summary>Một dòng dịch vụ CLS trên phiếu chỉ định in cho bác sĩ.</summary>
public sealed record DiagnosticRequestSlipItemDto(
    long OrderId,
    string? OrderCode,
    int? SequenceNo,
    long ServiceId,
    string ServiceCode,
    string ServiceName,
    string? DiagnosticGroup,
    string? RoomCode,
    string? RoomName,
    string? RoomLocation,
    decimal Amount,
    string PaymentStatus,
    string PaymentStatusLabel,
    bool HasQr,
    string? PaymentCode);

/// <summary>Tổng hợp thanh toán của phiếu chỉ định CLS; QR chỉ đọc từ payment PENDING hiện có.</summary>
public sealed record DiagnosticRequestSlipPaymentDto(
    decimal TotalAmount,
    decimal PaidAmount,
    decimal AmountDue,
    string Status,
    string StatusLabel,
    string? PaymentCode,
    string? QrPayload,
    string? BankBin,
    string? AccountNumber,
    string? AccountName,
    string? TransferContent,
    DateTime? ExpiresAtLocal);

/// <summary>
/// Dữ liệu phiếu chỉ định CLS theo lượt khám để bác sĩ in (read-only).
/// Chỉ bác sĩ phụ trách lượt khám hoặc lễ tân/quản lý bệnh viện cùng cơ sở được đọc.
/// </summary>
public sealed record DiagnosticRequestSlipDto(
    long VisitId,
    string VisitCode,
    long? PatientId,
    string? PatientCode,
    string? PatientName,
    DateOnly? PatientDateOfBirth,
    string? PatientGender,
    string? AssignedDoctorDisplay,
    DateTime GeneratedAtUtc,
    IReadOnlyList<DiagnosticRequestSlipItemDto> Orders,
    DiagnosticRequestSlipPaymentDto Payment);
