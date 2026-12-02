namespace MedFlow.Application.DTOs.Diagnostic;

/// <summary>Metadata of a diagnostic result file. Never carries the storage key, path or bytes.</summary>
public sealed record DiagnosticResultFileDto(
    long FileId,
    long DiagnosticOrderId,
    string? OrderCode,
    long? DiagnosticResultId,
    string FileName,
    string MimeType,
    long SizeBytes,
    string? ChecksumSha256,
    long? UploadedByUserId,
    DateTime UploadedAt,
    string Status,
    string? Note);

public sealed record DiagnosticResultFileListResponseDto(IReadOnlyList<DiagnosticResultFileDto> Files);

/// <summary>Streamed content response; the controller copies it with a Content-Disposition attachment.</summary>
public sealed record DiagnosticResultFileContentDto(
    Stream Content,
    string ContentType,
    string FileName);

/// <summary>
/// Storage-agnostic upload item produced by the API layer for every multipart <c>files</c> entry.
/// The stream factory is invoked exactly once by the service.
/// </summary>
public sealed record DiagnosticResultFileUpload(
    string FileName,
    string? ContentType,
    long Length,
    Func<CancellationToken, Task<Stream>> OpenReadStream);
