namespace MedFlow.Application.Options;

/// <summary>
/// Cấu hình QR quét phiếu (bound to <c>Scan</c> section). <c>PublicBaseUrl</c> là domain FE in trên QR:
/// <c>{PublicBaseUrl}/s/{code}</c>. Dev mặc định http://localhost:5173; production bắt buộc cấu hình
/// domain công khai (Program.cs validate lúc khởi động, từ chối localhost ngoài Development/Test).
/// </summary>
public sealed class ScanOptions
{
    public const string SectionName = "Scan";
    public const string DefaultPublicBaseUrl = "http://localhost:5173";

    public string PublicBaseUrl { get; set; } = DefaultPublicBaseUrl;
}
