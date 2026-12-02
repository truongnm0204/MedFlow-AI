using MedFlow.Application.Interfaces.Services;
using Microsoft.Extensions.Configuration;

namespace MedFlow.Infrastructure.Storage;

/// <summary>
/// Writes diagnostic result files under <c>Storage:DiagnosticResults</c>. The default root is
/// outside the repository (<c>%LOCALAPPDATA%/MedFlow/diagnostic-results</c>; temp-directory
/// fallback), so patient bytes can never be committed accidentally. Relative configured paths
/// resolve under the same app-data root, never under the web content root. Keys look like
/// <c>{hospitalId}/{orderId}/{guid}.{ext}</c>; no static-file middleware serves them.
/// </summary>
public sealed class LocalDiagnosticResultFileStorage : IDiagnosticResultFileStorage
{
    private const string ConfigurationKey = "Storage:DiagnosticResults";
    private const string DefaultFolderName = "diagnostic-results";

    private readonly string _rootPath;

    public LocalDiagnosticResultFileStorage(IConfiguration configuration)
    {
        var appDataRoot = ResolveAppDataRoot();
        var configured = configuration[ConfigurationKey];
        var relativeOrAbsolute = string.IsNullOrWhiteSpace(configured)
            ? DefaultFolderName
            : configured.Trim();

        _rootPath = Path.GetFullPath(
            Path.IsPathRooted(relativeOrAbsolute)
                ? relativeOrAbsolute
                : Path.Combine(appDataRoot, relativeOrAbsolute));
    }

    private static string ResolveAppDataRoot()
    {
        var localAppData = Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
        return string.IsNullOrWhiteSpace(localAppData)
            ? Path.Combine(Path.GetTempPath(), "medflow-result-files")
            : Path.Combine(localAppData, "MedFlow");
    }

    public async Task<string> SaveAsync(
        long hospitalId,
        long orderId,
        string extension,
        Stream content,
        CancellationToken ct = default)
    {
        var fileName = $"{Guid.NewGuid():N}{extension}";
        var storageKey = $"{hospitalId}/{orderId}/{fileName}";
        var fullPath = ResolvePath(storageKey);

        var directory = Path.GetDirectoryName(fullPath);
        if (!string.IsNullOrEmpty(directory))
        {
            Directory.CreateDirectory(directory);
        }

        await using var target = new FileStream(
            fullPath,
            FileMode.CreateNew,
            FileAccess.Write,
            FileShare.None,
            bufferSize: 81920,
            useAsync: true);
        await content.CopyToAsync(target, ct);
        await target.FlushAsync(ct);

        return storageKey;
    }

    public Task<bool> ExistsAsync(string storageKey, CancellationToken ct = default)
        => Task.FromResult(File.Exists(ResolvePath(storageKey)));

    public Task<Stream> OpenReadAsync(string storageKey, CancellationToken ct = default)
    {
        var fullPath = ResolvePath(storageKey);
        if (!File.Exists(fullPath))
        {
            throw new FileNotFoundException("Diagnostic result file is missing.", storageKey);
        }

        Stream stream = new FileStream(
            fullPath,
            FileMode.Open,
            FileAccess.Read,
            FileShare.Read,
            bufferSize: 81920,
            useAsync: true);
        return Task.FromResult(stream);
    }

    public Task DeleteAsync(string storageKey, CancellationToken ct = default)
    {
        var fullPath = ResolvePath(storageKey);
        if (File.Exists(fullPath))
        {
            File.Delete(fullPath);
        }

        return Task.CompletedTask;
    }

    private string ResolvePath(string storageKey)
    {
        if (string.IsNullOrWhiteSpace(storageKey) || Path.IsPathRooted(storageKey))
        {
            throw new InvalidOperationException("Invalid diagnostic result storage key.");
        }

        var normalized = storageKey.Replace('\\', '/').TrimStart('/');
        var fullPath = Path.GetFullPath(Path.Combine(_rootPath, normalized));
        var rootWithSeparator = _rootPath.EndsWith(Path.DirectorySeparatorChar)
            ? _rootPath
            : _rootPath + Path.DirectorySeparatorChar;

        if (!fullPath.StartsWith(rootWithSeparator, StringComparison.OrdinalIgnoreCase))
        {
            throw new InvalidOperationException("Diagnostic result storage key escapes the configured root.");
        }

        return fullPath;
    }
}
