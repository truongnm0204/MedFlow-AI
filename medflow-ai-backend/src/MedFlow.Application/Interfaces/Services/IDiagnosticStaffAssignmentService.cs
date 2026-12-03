using MedFlow.Application.DTOs.Diagnostic;

namespace MedFlow.Application.Interfaces.Services;

public interface IDiagnosticStaffAssignmentService
{
    Task<DiagnosticStaffAssignmentOptionsDto> GetOptionsAsync(
        long actorUserId,
        CancellationToken ct = default);

    Task<DiagnosticMeAssignmentDto> GetMyAssignmentAsync(
        long actorUserId,
        CancellationToken ct = default);

    Task<DiagnosticStaffAssignmentListResponseDto> GetAssignmentsAsync(
        long actorUserId,
        long? servicePointId,
        long? staffId,
        DateOnly? date,
        CancellationToken ct = default);

    Task<DiagnosticStaffAssignmentItemDto> CreateAsync(
        long actorUserId,
        CreateDiagnosticStaffAssignmentRequest? request,
        string? ipAddress,
        CancellationToken ct = default);

    Task<DiagnosticStaffAssignmentItemDto> UpdateAsync(
        long actorUserId,
        long assignmentId,
        UpdateDiagnosticStaffAssignmentRequest? request,
        string? ipAddress,
        CancellationToken ct = default);

    Task<DiagnosticStaffAssignmentItemDto> DeactivateAsync(
        long actorUserId,
        long assignmentId,
        string? ipAddress,
        CancellationToken ct = default);
}
