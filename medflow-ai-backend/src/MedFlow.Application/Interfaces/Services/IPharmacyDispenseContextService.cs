using MedFlow.Application.DTOs.Pharmacy;

namespace MedFlow.Application.Interfaces.Services;

public interface IPharmacyDispenseContextService
{
    Task<PharmacyDispenseContextDto> GetContextAsync(
        long actorUserId,
        string idOrCode,
        CancellationToken ct = default);
}
