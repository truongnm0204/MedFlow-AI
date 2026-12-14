namespace MedFlow.Application.DTOs.Diagnostic;

public sealed record ApproveDiagnosticResultRequest(
    string? Role = null,
    string? Note = null,
    int? ExpectedStateVersion = null);

public sealed record DiagnosticResultApprovalItemDto(
    long ApprovalId,
    string Role,
    long ApproverUserId,
    long? ApproverStaffId,
    string? ApproverStaffCode,
    string? ApproverStaffName,
    DateTime ApprovedAt,
    string? Note);

public sealed record DiagnosticResultApprovalProgressDto(
    int Required,
    int Done,
    bool CanApprove);

public sealed record DiagnosticResultApprovalStatusDto(
    long ResultId,
    long OrderId,
    string OrderCode,
    string Status,
    bool RequiresTwoPersonApproval,
    bool IsFinalized,
    bool CanFinalize,
    int RequiredApprovals,
    int DoneApprovals,
    IReadOnlyList<DiagnosticResultApprovalItemDto> Approvals,
    DiagnosticResultApprovalProgressDto ApprovalProgress);
