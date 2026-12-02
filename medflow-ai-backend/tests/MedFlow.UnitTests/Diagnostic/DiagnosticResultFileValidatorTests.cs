using MedFlow.Application.Services.Diagnostic;

namespace MedFlow.UnitTests.Diagnostic;

public sealed class DiagnosticResultFileValidatorTests
{
    private static readonly byte[] PdfBytes = "%PDF-1.7\n1 0 obj<<>>endobj\n%%EOF"u8.ToArray();
    private static readonly byte[] JpegBytes = [0xFF, 0xD8, 0xFF, 0xE0, 0x00, 0x10, 0x4A, 0x46, 0x49, 0x46, 0x00];
    private static readonly byte[] PngBytes =
        [0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 0x00, 0x00, 0x00, 0x0D];

    [Theory]
    [InlineData("pdf", DiagnosticResultFileValidator.PdfMimeType)]
    [InlineData("jpeg", DiagnosticResultFileValidator.JpegMimeType)]
    [InlineData("png", DiagnosticResultFileValidator.PngMimeType)]
    public void DetectMimeType_AcceptsSupportedSignatures(string kind, string expectedMimeType)
    {
        var bytes = kind switch
        {
            "pdf" => PdfBytes,
            "jpeg" => JpegBytes,
            "png" => PngBytes,
            _ => throw new ArgumentOutOfRangeException(nameof(kind)),
        };

        Assert.Equal(expectedMimeType, DiagnosticResultFileValidator.DetectMimeType(bytes));
    }

    [Fact]
    public void DetectMimeType_RejectsTextAndTruncatedSignatures()
    {
        Assert.Null(DiagnosticResultFileValidator.DetectMimeType("not a pdf"u8));
        Assert.Null(DiagnosticResultFileValidator.DetectMimeType("PK"u8.ToArray()));
        Assert.Null(DiagnosticResultFileValidator.DetectMimeType([0xFF, 0xD8]));
        Assert.Null(DiagnosticResultFileValidator.DetectMimeType([]));
    }

    [Theory]
    [InlineData(null, true)]
    [InlineData("", true)]
    [InlineData("application/octet-stream", true)]
    [InlineData("application/pdf", true)]
    [InlineData("image/jpeg", true)]
    [InlineData("image/png; charset=binary", true)]
    [InlineData("text/plain", false)]
    [InlineData("image/heic", false)]
    public void IsAllowedDeclaredContentType_OnlyAllowsSupportedOrUnknown(string? contentType, bool expected)
        => Assert.Equal(expected, DiagnosticResultFileValidator.IsAllowedDeclaredContentType(contentType));

    [Fact]
    public void SanitizeFileName_StripsDirectoriesAndForcesDetectedExtension()
    {
        Assert.Equal("ketqua.pdf", DiagnosticResultFileValidator.SanitizeFileName("ketqua.pdf", DiagnosticResultFileValidator.PdfMimeType));
        Assert.Equal("phim.jpg", DiagnosticResultFileValidator.SanitizeFileName(@"..\..\phim.exe", DiagnosticResultFileValidator.JpegMimeType));
        Assert.Equal("diagnostic-result.png", DiagnosticResultFileValidator.SanitizeFileName("   ", DiagnosticResultFileValidator.PngMimeType));
        Assert.Equal("ab.png", DiagnosticResultFileValidator.SanitizeFileName("a\r\nb.txt", DiagnosticResultFileValidator.PngMimeType));
    }

    [Fact]
    public void SanitizeFileName_CapsColumnWidth()
    {
        var sanitized = DiagnosticResultFileValidator.SanitizeFileName(
            new string('x', 600) + ".pdf",
            DiagnosticResultFileValidator.PdfMimeType);

        Assert.Equal(255, sanitized.Length);
        Assert.EndsWith(".pdf", sanitized, StringComparison.Ordinal);
    }
}
