namespace MedFlow.Application.DTOs.Diagnostic;

public sealed record DiagnosticStaffAssignmentOptionsDto(
    IReadOnlyList<DiagnosticAssignmentStaffOptionDto> Staff,
    IReadOnlyList<DiagnosticAssignmentServicePointOptionDto> ServicePoints);

public sealed record DiagnosticAssignmentStaffOptionDto(
    long StaffId,
    string StaffCode,
    string FullName,
    string? DepartmentName);

public sealed record DiagnosticAssignmentServicePointOptionDto(
    long ServicePointId,
    string Name,
    string? RoomCode,
    string? RoomName);
