using MedFlow.Application.DTOs.Ai;

namespace MedFlow.Application.Services.Ai;

public interface IAiChatService
{
    Task<AiChatResponse> ChatAsync(long userId, string message, CancellationToken ct = default);
}
