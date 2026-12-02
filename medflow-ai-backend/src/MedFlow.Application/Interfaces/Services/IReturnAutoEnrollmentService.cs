using MedFlow.Application.DTOs.Visits;

namespace MedFlow.Application.Interfaces.Services;

public interface IReturnAutoEnrollmentService
{
    Task<ReturnAutoEnrollmentOutcomeDto?> TryAutoEnrollAsync(
        long visitId,
        string? ipAddress = null,
        CancellationToken ct = default);

    Task<ReturnQueueSweepResultDto> SweepAsync(
        long actorUserId,
        string? ipAddress = null,
        CancellationToken ct = default);
}
