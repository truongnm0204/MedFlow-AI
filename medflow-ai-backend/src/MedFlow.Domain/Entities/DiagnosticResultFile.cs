namespace MedFlow.Domain.Entities;

/// <summary>
/// Metadata for a PDF/JPG/PNG attachment of a diagnostic order result. The bytes live under the
/// configured <c>Storage:DiagnosticResults</c> root and are only reachable through the audited
/// content endpoint; <see cref="StorageKey"/> is a relative key, never a public URL.
/// </summary>
public class DiagnosticResultFile
{
    public long Id { get; set; }
    public long HospitalId { get; set; }
    public long DiagnosticOrderId { get; set; }
    public long? DiagnosticResultId { get; set; }
    public string FileName { get; set; } = string.Empty;
    public string MimeType { get; set; } = string.Empty;
    public long SizeBytes { get; set; }
    public string StorageKey { get; set; } = string.Empty;
    public string? ChecksumSha256 { get; set; }
    public long? UploadedByUserId { get; set; }
    public DateTime UploadedAt { get; set; }
    /// <summary>ACTIVE or DELETED (soft delete; the physical file is retained for audit).</summary>
    public string Status { get; set; } = DiagnosticResultFileStatuses.Active;
    public string? Note { get; set; }
}

public static class DiagnosticResultFileStatuses
{
    public const string Active = "ACTIVE";
    public const string Deleted = "DELETED";
}
