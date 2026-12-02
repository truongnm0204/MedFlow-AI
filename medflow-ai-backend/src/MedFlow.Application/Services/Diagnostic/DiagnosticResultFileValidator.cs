using System.Text;

namespace MedFlow.Application.Services.Diagnostic;

/// <summary>
/// File-type policy for diagnostic result attachments. Detection is byte-signature based: a
/// renamed .exe/.txt cannot pass as PDF/JPG/PNG, and the stored MIME type comes from the bytes,
/// never from the client-declared Content-Type.
/// </summary>
public static class DiagnosticResultFileValidator
{
    public const int MaxFileSizeBytes = 10 * 1024 * 1024;
    public const int MaxFilesPerUpload = 5;

    public const string PdfMimeType = "application/pdf";
    public const string JpegMimeType = "image/jpeg";
    public const string PngMimeType = "image/png";

    private static readonly HashSet<string> AllowedMimeTypes = new(StringComparer.OrdinalIgnoreCase)
    {
        PdfMimeType,
        JpegMimeType,
        PngMimeType,
    };

    private static readonly byte[] PdfSignature = "%PDF-"u8.ToArray();
    private static readonly byte[] JpegSignature = [0xFF, 0xD8, 0xFF];
    private static readonly byte[] PngSignature = [0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A];

    public static bool IsAllowedDeclaredContentType(string? contentType)
    {
        if (string.IsNullOrWhiteSpace(contentType))
        {
            return true;
        }

        var normalized = contentType.Split(';', 2)[0].Trim();
        return normalized.Length == 0 ||
               string.Equals(normalized, "application/octet-stream", StringComparison.OrdinalIgnoreCase) ||
               AllowedMimeTypes.Contains(normalized);
    }

    /// <summary>Returns the canonical MIME type or null when the signature is not PDF/JPEG/PNG.</summary>
    public static string? DetectMimeType(ReadOnlySpan<byte> content)
    {
        if (content.Length >= PdfSignature.Length &&
            content[..PdfSignature.Length].SequenceEqual(PdfSignature))
        {
            return PdfMimeType;
        }

        if (content.Length >= JpegSignature.Length &&
            content[..JpegSignature.Length].SequenceEqual(JpegSignature))
        {
            return JpegMimeType;
        }

        if (content.Length >= PngSignature.Length &&
            content[..PngSignature.Length].SequenceEqual(PngSignature))
        {
            return PngMimeType;
        }

        return null;
    }

    public static string ExtensionFor(string mimeType)
        => mimeType switch
        {
            PdfMimeType => ".pdf",
            JpegMimeType => ".jpg",
            PngMimeType => ".png",
            _ => throw new ArgumentOutOfRangeException(nameof(mimeType), mimeType, "Unsupported diagnostic result MIME type."),
        };

    /// <summary>
    /// Display-only name: strips directories/control characters, forces the detected extension and
    /// caps the column width. The physical stored name is always a fresh GUID.
    /// </summary>
    public static string SanitizeFileName(string? rawFileName, string mimeType)
    {
        var extension = ExtensionFor(mimeType);
        var raw = rawFileName ?? string.Empty;

        var leafStart = raw.LastIndexOfAny(['/', '\\']);
        var leaf = leafStart >= 0 ? raw[(leafStart + 1)..] : raw;

        var builder = new StringBuilder(leaf.Length);
        foreach (var ch in leaf)
        {
            if (!char.IsControl(ch) && ch is not '"' and not '<' and not '>' and not '|' and not ':' and not '*' and not '?')
            {
                builder.Append(ch);
            }
        }

        var cleaned = builder.ToString().Trim();
        var baseName = cleaned.Length == 0 ? string.Empty : Path.GetFileNameWithoutExtension(cleaned);
        if (string.IsNullOrWhiteSpace(baseName))
        {
            baseName = "diagnostic-result";
        }

        var maxBaseLength = 255 - extension.Length;
        if (baseName.Length > maxBaseLength)
        {
            baseName = baseName[..maxBaseLength];
        }

        return baseName + extension;
    }
}
