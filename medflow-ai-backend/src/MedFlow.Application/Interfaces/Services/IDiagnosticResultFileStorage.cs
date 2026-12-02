namespace MedFlow.Application.Interfaces.Services;

/// <summary>
/// Local file storage for diagnostic result attachments. Keys are relative to the configured
/// <c>Storage:DiagnosticResults</c> root and must never be exposed through an API response or URL.
/// </summary>
public interface IDiagnosticResultFileStorage
{
    Task<string> SaveAsync(
        long hospitalId,
        long orderId,
        string extension,
        Stream content,
        CancellationToken ct = default);

    Task<bool> ExistsAsync(string storageKey, CancellationToken ct = default);

    Task<Stream> OpenReadAsync(string storageKey, CancellationToken ct = default);

    Task DeleteAsync(string storageKey, CancellationToken ct = default);
}
