using MedFlow.Application.DTOs.Pharmacy;

namespace MedFlow.Application.Interfaces.Services;

/// <summary>
/// Cấp STT PHARMACY tự động sau khi một giao dịch thanh toán tiền thuốc hoàn tất.
/// Chạy post-commit, độc lập với kết quả thanh toán; gọi lặp không tạo trùng.
/// </summary>
public interface IPharmacyAutoEnrollmentService
{
    Task<PharmacyAutoEnrollmentResultDto?> ProcessPostPaymentAsync(
        long paymentId,
        string? ipAddress = null,
        CancellationToken ct = default);
}
