namespace MedFlow.Application.Options;

/// <summary>
/// Cấu hình ai-service nội bộ (FastAPI, mặc định <c>http://127.0.0.1:8000</c>) cho luồng trợ lý AI
/// patient-facing. Không chứa secret — service chạy nội bộ, không xác thực. <c>TimeoutSeconds</c>
/// mặc định 35s vì đường LLM có thể chậm; khi timeout/lỗi, endpoint trả 503 ProblemDetails.
/// </summary>
public sealed class AiServiceOptions
{
    public const string SectionName = "AiService";
    public const string DefaultBaseUrl = "http://127.0.0.1:8000";

    public string BaseUrl { get; set; } = DefaultBaseUrl;

    public int TimeoutSeconds { get; set; } = 35;
}
