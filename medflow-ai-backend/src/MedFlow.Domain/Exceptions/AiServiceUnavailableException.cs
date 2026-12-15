namespace MedFlow.Domain.Exceptions;

/// <summary>
/// Ai-service nội bộ không khả dụng (tắt, từ chối kết nối, timeout, hoặc trả lỗi/payload không hợp lệ).
/// ExceptionMiddleware map sang 503 ProblemDetails tiếng Việt. Không bao giờ mang nội dung câu hỏi
/// của bệnh nhân trong message.
/// </summary>
public class AiServiceUnavailableException : DomainException
{
    public AiServiceUnavailableException(string message)
        : base(message)
    {
    }

    public AiServiceUnavailableException(string message, Exception innerException)
        : base(message, innerException)
    {
    }
}
