using MedFlow.Application.DTOs.SystemAdmin;

namespace MedFlow.Application.Interfaces.Services;

public interface IStaffAccountAdminService
{
    Task<DeactivateStaffAccountResponseDto> DeactivateAsync(
        long actorUserId,
        long staffId,
        DeactivateStaffAccountRequest? request,
        string? ipAddress = null,
        CancellationToken ct = default);

    Task<ReactivateStaffAccountResponseDto> ReactivateAsync(
        long actorUserId,
        long staffId,
        ReactivateStaffAccountRequest? request = null,
        string? ipAddress = null,
        CancellationToken ct = default);
}
