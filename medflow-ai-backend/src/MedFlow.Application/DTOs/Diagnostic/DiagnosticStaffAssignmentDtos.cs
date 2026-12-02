namespace MedFlow.Application.DTOs.Diagnostic;

public sealed record DiagnosticMeAssignmentDto(
    long? AssignmentId,
    bool IsAssigned,
    long? ServicePointId,
    string? ServicePointCode,
    string? ServicePointName,
    long? RoomId,
    string? RoomCode,
    string? RoomName,
    string? RoomLocation,
    DateOnly? EffectiveFrom,
    DateOnly? EffectiveTo,
    IReadOnlyList<DiagnosticMeAssignmentItemDto> Assignments,
    long? DefaultServicePointId);

public sealed record DiagnosticMeAssignmentItemDto(
    long AssignmentId,
    long ServicePointId,
    string? ServicePointCode,
    string ServicePointName,
    long? RoomId,
    string? RoomCode,
    string? RoomName,
    string? RoomLocation,
    DateOnly EffectiveFrom,
    DateOnly? EffectiveTo,
    bool IsActive);

public sealed record DiagnosticStaffAssignmentItemDto(
    long AssignmentId,
    long StaffId,
    string StaffCode,
    string StaffName,
    long ServicePointId,
    string ServicePointCode,
    string ServicePointName,
    string? RoomCode,
    string? RoomName,
    DateOnly EffectiveFrom,
    DateOnly? EffectiveTo,
    string? Reason,
    bool IsActive);

public sealed record DiagnosticStaffAssignmentListResponseDto(
    IReadOnlyList<DiagnosticStaffAssignmentItemDto> Items,
    int Total);

public sealed record CreateDiagnosticStaffAssignmentRequest(
    long StaffId,
    long ServicePointId,
    DateOnly EffectiveFrom,
    DateOnly? EffectiveTo = null,
    string? Reason = null);

public sealed record UpdateDiagnosticStaffAssignmentRequest(
    long? StaffId = null,
    long? ServicePointId = null,
    DateOnly? EffectiveFrom = null,
    DateOnly? EffectiveTo = null,
    string? Reason = null,
    bool? IsActive = null);
