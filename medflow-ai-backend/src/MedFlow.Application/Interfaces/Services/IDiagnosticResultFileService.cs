using MedFlow.Application.DTOs.Diagnostic;

namespace MedFlow.Application.Interfaces.Services;

public interface IDiagnosticResultFileService
{
    /// <summary>Upload up to 5 PDF/JPG/PNG files (≤10MB each) for an order. DIAGNOSTIC_STAFF in the assigned room only.</summary>
    Task<DiagnosticResultFileListResponseDto> UploadAsync(
        long actorUserId,
        string idOrCode,
        IReadOnlyList<DiagnosticResultFileUpload> files,
        string? ipAddress = null,
        CancellationToken ct = default);

    /// <summary>Metadata only. Same read audience as the content endpoint; no bytes and no storage keys.</summary>
    Task<DiagnosticResultFileListResponseDto> ListAsync(
        long actorUserId,
        string idOrCode,
        CancellationToken ct = default);

    /// <summary>Stream the file after the two-layer PHI check; every successful open writes DIAGNOSTIC_RESULT_FILE_VIEWED.</summary>
    Task<DiagnosticResultFileContentDto> DownloadAsync(
        long actorUserId,
        long fileId,
        string? ipAddress = null,
        CancellationToken ct = default);

    /// <summary>Soft delete. Uploader within 30 minutes, or a hospital/system admin.</summary>
    Task<DiagnosticResultFileDto> DeleteAsync(
        long actorUserId,
        long fileId,
        string? ipAddress = null,
        CancellationToken ct = default);
}
