using MedFlow.Application.DTOs.Capacity;

namespace MedFlow.Application.Services.Capacity;

public interface IDoctorCapacityAdminService
{
    Task<DoctorCapacityListResponseDto> GetListAsync(long userId, CancellationToken ct = default);
    Task<DoctorCapacitySettingDto> GetAsync(long userId, long doctorId, CancellationToken ct = default);
    Task<DoctorCapacitySettingDto> UpdateAsync(
        long userId,
        long doctorId,
        UpdateDoctorCapacityRequest request,
        string? ipAddress,
        CancellationToken ct = default);
    Task<DoctorCapacitySettingDto> DeleteAsync(
        long userId,
        long doctorId,
        string? ipAddress,
        CancellationToken ct = default);
}
