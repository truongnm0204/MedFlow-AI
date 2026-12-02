using MedFlow.Application.DTOs.Pharmacy;

namespace MedFlow.Application.Interfaces.Services;

public interface IPharmacyDispenseQueueService
{
    Task<PharmacyQueueResponseDto> GetQueueAsync(
        long actorUserId,
        GetPharmacyDispenseQueueRequest request,
        CancellationToken ct = default);
}
