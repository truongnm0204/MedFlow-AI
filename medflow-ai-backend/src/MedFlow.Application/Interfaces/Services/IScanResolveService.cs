using MedFlow.Application.DTOs.Scan;

namespace MedFlow.Application.Interfaces.Services;

public interface IScanResolveService
{
    Task<ScanResolveResponseDto> ResolveAsync(
        long actorUserId,
        string? rawCode,
        string? ipAddress = null,
        CancellationToken ct = default);
}
