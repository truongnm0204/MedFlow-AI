using MedFlow.Application.DTOs.Pharmacy;

namespace MedFlow.Application.Interfaces.Services;

public interface IPharmacyInventoryService
{
    Task<PharmacyInventoryBatchesResponseDto> GetBatchesAsync(
        long actorUserId,
        GetPharmacyInventoryBatchesRequest request,
        CancellationToken ct = default);

    Task<PharmacyInventoryReservationsResponseDto> GetReservationsAsync(
        long actorUserId,
        GetPharmacyInventoryReservationsRequest request,
        CancellationToken ct = default);
}
