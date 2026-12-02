using MedFlow.Application.DTOs.Diagnostic;

namespace MedFlow.Application.Interfaces.Services;

/// <summary>
/// Cấp STT DIAGNOSTIC cho từng chỉ định cận lâm sàng đã được settle (PAID/WAIVED).
/// Mỗi chỉ định có queue entry riêng, STT max+1 theo (điểm phục vụ, ngày). Chạy post-commit và
/// idempotent bằng khóa <c>auto-cls:{orderId}:{yyyy-MM-dd}</c> + unique index theo chỉ định.
/// </summary>
public interface IDiagnosticQueueAutoEnrollmentService
{
    Task<DiagnosticAutoEnrollmentResultDto?> ProcessPostPaymentAsync(
        long paymentId,
        string? ipAddress = null,
        CancellationToken ct = default);

    Task<DiagnosticAutoEnrollmentResultDto?> EnsureSettledOrdersEnqueuedAsync(
        long visitId,
        string? ipAddress = null,
        CancellationToken ct = default);
}
