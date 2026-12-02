using System.Security.Claims;
using MedFlow.Application.DTOs.Visits;
using MedFlow.Application.Interfaces.Services;
using MedFlow.Domain.Constants;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.Mvc.ModelBinding;

namespace MedFlow.API.Controllers;

[ApiController]
[Authorize(Roles = $"{RoleNames.Doctor},{RoleNames.Reception},{RoleNames.HospitalAdmin},{RoleNames.SystemAdmin}")]
public sealed class QueueCallEntryController : ControllerBase
{
    private readonly IQueueStatusService _queueStatusService;

    public QueueCallEntryController(IQueueStatusService queueStatusService)
    {
        _queueStatusService = queueStatusService;
    }

    /// <summary>
    /// POST /api/v1/queue-entries/{idOrCode}/call — Gọi một lượt cụ thể (kể cả chưa tới lượt) vào phòng khám.
    /// Bác sĩ chỉ gọi được lượt thuộc phòng/điểm phục vụ được phân công; phí khám phải PAID/WAIVED.
    /// </summary>
    [HttpPost("/api/v1/queue-entries/{idOrCode}/call")]
    [HttpPost("/api/v1/doctor/queue-entries/{idOrCode}/call")]
    [HttpPost("/api/v1/reception/queue-entries/{idOrCode}/call")]
    [ProducesResponseType<CallQueueEntryResponseDto>(StatusCodes.Status200OK)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status400BadRequest)]
    [ProducesResponseType(StatusCodes.Status401Unauthorized)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status403Forbidden)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status404NotFound)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status409Conflict)]
    public async Task<ActionResult<CallQueueEntryResponseDto>> CallQueueEntry(
        [FromRoute] string idOrCode,
        [FromBody(EmptyBodyBehavior = EmptyBodyBehavior.Allow)] CallQueueEntryRequest? request,
        CancellationToken ct)
        => Ok(await _queueStatusService.CallQueueEntryManuallyAsync(GetUserId(), idOrCode, request, GetIp(), ct));

    private long GetUserId()
    {
        var sub = User.FindFirstValue(ClaimTypes.NameIdentifier)
            ?? User.FindFirstValue("sub");

        if (string.IsNullOrWhiteSpace(sub) || !long.TryParse(sub, out var userId))
        {
            throw new UnauthorizedAccessException("Token không hợp lệ");
        }

        return userId;
    }

    private string? GetIp() =>
        HttpContext.Request.Headers["X-Forwarded-For"].FirstOrDefault()?.Split(',')[0].Trim()
        ?? HttpContext.Connection.RemoteIpAddress?.ToString();
}
