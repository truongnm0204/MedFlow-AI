using System.Security.Claims;
using MedFlow.Application.DTOs.Ai;
using MedFlow.Application.Services.Ai;
using MedFlow.Domain.Constants;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.RateLimiting;

namespace MedFlow.API.Controllers;

[ApiController]
[Route("api/v1/ai")]
[Authorize(Roles = RoleNames.Patient)]
public sealed class AiChatController : ControllerBase
{
    private readonly IAiChatService _chatService;

    public AiChatController(IAiChatService chatService)
    {
        _chatService = chatService;
    }

    /// <summary>POST /api/v1/ai/chat — Trợ lý AI tư vấn sơ bộ và gợi ý khoa/lịch khám cho bệnh nhân.</summary>
    [HttpPost("chat")]
    [EnableRateLimiting("ai-chat")]
    [ProducesResponseType<AiChatResponse>(StatusCodes.Status200OK)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status400BadRequest)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status401Unauthorized)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status403Forbidden)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status429TooManyRequests)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status503ServiceUnavailable)]
    public async Task<ActionResult<AiChatResponse>> Chat(
        [FromBody] AiChatRequest request,
        CancellationToken ct)
        => Ok(await _chatService.ChatAsync(GetUserId(), request?.Message ?? string.Empty, ct));

    private long GetUserId()
    {
        var sub = User.FindFirstValue(ClaimTypes.NameIdentifier)
            ?? User.FindFirstValue("sub");

        if (string.IsNullOrWhiteSpace(sub) || !long.TryParse(sub, out var userId) || userId <= 0)
            throw new UnauthorizedAccessException("Token không hợp lệ");

        return userId;
    }
}
