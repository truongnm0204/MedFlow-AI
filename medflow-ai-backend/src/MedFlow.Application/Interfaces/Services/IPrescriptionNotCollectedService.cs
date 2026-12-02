using MedFlow.Application.DTOs.Pharmacy;

namespace MedFlow.Application.Interfaces.Services;

/// <summary>Đánh dấu đơn thuốc "Không lấy thuốc tại viện" theo vai dược sĩ hoặc bệnh nhân/người thân.</summary>
public interface IPrescriptionNotCollectedService
{
    Task<PrescriptionNotCollectedResponseDto> MarkByPharmacyAsync(
        long actorUserId,
        string? idOrCode,
        MarkPrescriptionNotCollectedRequest? request,
        string? ipAddress = null,
        CancellationToken ct = default);

    Task<PrescriptionNotCollectedResponseDto> MarkByPatientAsync(
        long actorUserId,
        string? idOrCode,
        MarkPrescriptionNotCollectedRequest? request,
        string? ipAddress = null,
        CancellationToken ct = default);
}
