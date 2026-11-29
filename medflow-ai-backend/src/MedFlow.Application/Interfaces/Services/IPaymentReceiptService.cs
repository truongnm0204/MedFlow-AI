using MedFlow.Application.DTOs.Payments;

namespace MedFlow.Application.Interfaces.Services;

/// <summary>Payment receipt view/print (#875). Read-only projection — never persists a receipt row.</summary>
public interface IPaymentReceiptService
{
    Task<PaymentReceiptDto> GetReceiptAsync(
        long actorUserId,
        string visitIdOrCode,
        string paymentIdOrCode,
        string? ipAddress = null,
        CancellationToken ct = default);

    Task<PaymentReceiptDto> PrintReceiptAsync(
        long actorUserId,
        string visitIdOrCode,
        string paymentIdOrCode,
        string? ipAddress = null,
        CancellationToken ct = default);
}
