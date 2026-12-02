namespace MedFlow.Domain.Entities;

/// <summary>
/// Một lần duyệt kết quả cận lâm sàng theo luật 2 người (migration 059).
/// Unique (DiagnosticResultId, Role) do tầng DB bảo đảm.
/// </summary>
public class DiagnosticResultApproval
{
    public long Id { get; set; }
    public long DiagnosticResultId { get; set; }
    public long DiagnosticOrderId { get; set; }
    public long ApproverUserId { get; set; }
    public string Role { get; set; } = string.Empty;
    public DateTime ApprovedAt { get; set; }
    public string? Note { get; set; }
}
