using MedFlow.Application.DTOs.Visits;

namespace MedFlow.Application.Interfaces.Services;

/// <summary>
/// Tự đẩy lượt khám đã check-in vào hàng đợi khám ngay sau khi phí khám được thanh toán đủ.
/// Chạy post-commit nên lỗi ở đây không được làm hỏng giao dịch thanh toán; gọi lặp an toàn nhờ
/// <c>auto-exam:{visitId}:{yyyy-MM-dd}</c>.
/// </summary>
public interface IExaminationQueueAutoEnroller
{
    Task<ExaminationQueueAutoEnrollmentResultDto?> ProcessPostPaymentAsync(
        long paymentId,
        string? ipAddress = null,
        CancellationToken ct = default);
}
