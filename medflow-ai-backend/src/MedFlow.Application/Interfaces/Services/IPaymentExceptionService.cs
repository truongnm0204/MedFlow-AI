using MedFlow.Application.DTOs.Payments;

namespace MedFlow.Application.Interfaces.Services;

/// <summary>
/// Payment exception handling (#872). Hospital Admin only; SYSTEM_ADMIN bypasses the permission check.
/// </summary>
public interface IPaymentExceptionService
{
    Task<PaymentExceptionListResponseDto> ListAsync(
        long actorUserId,
        string? status,
        long? visitId,
        int? page,
        int? pageSize,
        CancellationToken ct = default);

    Task<PaymentExceptionDto> GetAsync(
        long actorUserId,
        string idOrCode,
        CancellationToken ct = default);

    Task<PaymentExceptionDto> CreateFromChargeAsync(
        long actorUserId,
        CreatePaymentExceptionFromChargeRequestDto? request,
        string? ipAddress = null,
        CancellationToken ct = default);

    Task<PaymentExceptionDto> ResolveAsync(
        long actorUserId,
        string idOrCode,
        ResolvePaymentExceptionRequestDto? request,
        string? ipAddress = null,
        CancellationToken ct = default);
}
