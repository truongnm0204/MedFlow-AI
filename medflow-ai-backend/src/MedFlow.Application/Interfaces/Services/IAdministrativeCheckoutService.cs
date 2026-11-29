using MedFlow.Application.DTOs.Visits;

namespace MedFlow.Application.Interfaces.Services;

/// <summary>
/// Administrative check-out lifecycle (#876). Independent of clinical Finalize.
/// </summary>
public interface IAdministrativeCheckoutService
{
    Task<AdministrativeCheckoutStatusDto> GetStatusAsync(
        long actorUserId,
        string visitIdOrCode,
        CancellationToken ct = default);

    Task<AdministrativeCheckoutStatusDto> CheckoutAsync(
        long actorUserId,
        string visitIdOrCode,
        AdministrativeCheckoutRequestDto? request,
        string? ipAddress = null,
        CancellationToken ct = default);
}
