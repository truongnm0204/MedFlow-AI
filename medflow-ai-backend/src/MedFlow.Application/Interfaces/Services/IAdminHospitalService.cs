using MedFlow.Application.DTOs.Hospitals;

namespace MedFlow.Application.Interfaces.Services;

public interface IAdminHospitalService
{
    Task<AdminHospitalListResponseDto> GetHospitalsAsync(
        long actorUserId,
        GetAdminHospitalsRequest request,
        CancellationToken ct = default);

    Task<AdminHospitalItemDto> GetHospitalByIdAsync(
        long actorUserId,
        long id,
        CancellationToken ct = default);

    Task<AdminHospitalItemDto> CreateHospitalAsync(
        long actorUserId,
        CreateHospitalRequest request,
        CancellationToken ct = default,
        string? ipAddress = null);

    Task<AdminHospitalItemDto> UpdateHospitalAsync(
        long actorUserId,
        long id,
        UpdateHospitalRequest request,
        CancellationToken ct = default,
        string? ipAddress = null);

    Task<AdminHospitalDependencySummaryDto> CheckDependenciesAsync(
        long actorUserId,
        long id,
        CancellationToken ct = default);

    Task<AdminHospitalItemDto> DeactivateHospitalAsync(
        long actorUserId,
        long id,
        CancellationToken ct = default,
        string? ipAddress = null);

    Task<AdminHospitalItemDto> ReactivateHospitalAsync(
        long actorUserId,
        long id,
        CancellationToken ct = default,
        string? ipAddress = null);

    Task<IReadOnlyList<HospitalDto>> GetScopedHospitalsAsync(
        long actorUserId,
        CancellationToken ct = default);
}
