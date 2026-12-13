using System.Security.Claims;
using MedFlow.Application.DTOs.Visits;
using MedFlow.Application.Interfaces.Services;
using MedFlow.Domain.Constants;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;

namespace MedFlow.API.Controllers;

/// <summary>
/// Phiếu hẹn trả kết quả cận lâm sàng (#873 / Baseline IX.4).
/// Staff CLS lập phiếu; Reception/CLS điều phối đổi lịch, xác nhận quay lại, No-show và in phiếu.
/// </summary>
[ApiController]
[Authorize(Roles = $"{RoleNames.DiagnosticStaff},{RoleNames.Reception}")]
public sealed class VisitReturnSchedulesController : ControllerBase
{
    private readonly IVisitReturnScheduleService _service;

    public VisitReturnSchedulesController(IVisitReturnScheduleService service)
    {
        _service = service;
    }

    /// <summary>POST /api/v1/visit-return-schedules — Lập phiếu hẹn trả kết quả CLS.</summary>
    [HttpPost("/api/v1/visit-return-schedules")]
    [HttpPost("/api/v1/diagnostic/return-schedules")]
    [ProducesResponseType<VisitReturnScheduleDto>(StatusCodes.Status201Created)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status400BadRequest)]
    [ProducesResponseType(StatusCodes.Status401Unauthorized)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status403Forbidden)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status404NotFound)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status409Conflict)]
    public async Task<ActionResult<VisitReturnScheduleDto>> Create(
        [FromBody] CreateVisitReturnScheduleRequest request,
        CancellationToken ct)
    {
        var result = await _service.CreateAsync(GetUserId(), request, GetIp(), ct);
        return Created($"/api/v1/visit-return-schedules/{result.ScheduleCode}", result);
    }

    /// <summary>GET /api/v1/visit-return-schedules — Worklist phiếu hẹn (màn hẹn trả kết quả).</summary>
    [HttpGet("/api/v1/visit-return-schedules")]
    [HttpGet("/api/v1/diagnostic/return-schedules")]
    [ProducesResponseType<VisitReturnScheduleListResponseDto>(StatusCodes.Status200OK)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status400BadRequest)]
    [ProducesResponseType(StatusCodes.Status401Unauthorized)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status403Forbidden)]
    public async Task<ActionResult<VisitReturnScheduleListResponseDto>> List(
        [FromQuery] GetVisitReturnSchedulesRequest? request = null,
        CancellationToken ct = default)
        => Ok(await _service.ListAsync(GetUserId(), request, ct));

    /// <summary>GET /api/v1/visit-return-schedules/{idOrCode} — Chi tiết phiếu hẹn.</summary>
    [HttpGet("/api/v1/visit-return-schedules/{idOrCode}")]
    [HttpGet("/api/v1/diagnostic/return-schedules/{idOrCode}")]
    [ProducesResponseType<VisitReturnScheduleDto>(StatusCodes.Status200OK)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status400BadRequest)]
    [ProducesResponseType(StatusCodes.Status401Unauthorized)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status403Forbidden)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status404NotFound)]
    public async Task<ActionResult<VisitReturnScheduleDto>> Get(
        [FromRoute] string idOrCode,
        CancellationToken ct)
        => Ok(await _service.GetAsync(GetUserId(), idOrCode, ct));

    /// <summary>PUT/PATCH /api/v1/visit-return-schedules/{idOrCode}/reschedule — Đổi lịch hẹn quay lại.</summary>
    [HttpPut("/api/v1/visit-return-schedules/{idOrCode}/reschedule")]
    [HttpPatch("/api/v1/visit-return-schedules/{idOrCode}/reschedule")]
    [HttpPut("/api/v1/diagnostic/return-schedules/{idOrCode}/reschedule")]
    [HttpPatch("/api/v1/diagnostic/return-schedules/{idOrCode}/reschedule")]
    [ProducesResponseType<VisitReturnScheduleDto>(StatusCodes.Status200OK)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status400BadRequest)]
    [ProducesResponseType(StatusCodes.Status401Unauthorized)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status403Forbidden)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status404NotFound)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status409Conflict)]
    public async Task<ActionResult<VisitReturnScheduleDto>> Reschedule(
        [FromRoute] string idOrCode,
        [FromBody] RescheduleVisitReturnScheduleRequest request,
        CancellationToken ct)
        => Ok(await _service.RescheduleAsync(GetUserId(), idOrCode, request, GetIp(), ct));

    /// <summary>POST /api/v1/visit-return-schedules/{idOrCode}/arrive — Bệnh nhân đã quay lại theo hẹn.</summary>
    [HttpPost("/api/v1/visit-return-schedules/{idOrCode}/arrive")]
    [HttpPost("/api/v1/diagnostic/return-schedules/{idOrCode}/arrive")]
    [ProducesResponseType<VisitReturnScheduleDto>(StatusCodes.Status200OK)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status400BadRequest)]
    [ProducesResponseType(StatusCodes.Status401Unauthorized)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status403Forbidden)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status404NotFound)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status409Conflict)]
    public async Task<ActionResult<VisitReturnScheduleDto>> Arrive(
        [FromRoute] string idOrCode,
        [FromBody(EmptyBodyBehavior = Microsoft.AspNetCore.Mvc.ModelBinding.EmptyBodyBehavior.Allow)]
        ArriveVisitReturnScheduleRequest? request = null,
        CancellationToken ct = default)
        => Ok(await _service.ArriveAsync(GetUserId(), idOrCode, request, GetIp(), ct));

    /// <summary>POST /api/v1/visit-return-schedules/{idOrCode}/no-show — Đánh dấu bệnh nhân không quay lại.</summary>
    [HttpPost("/api/v1/visit-return-schedules/{idOrCode}/no-show")]
    [HttpPost("/api/v1/diagnostic/return-schedules/{idOrCode}/no-show")]
    [ProducesResponseType<VisitReturnScheduleDto>(StatusCodes.Status200OK)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status400BadRequest)]
    [ProducesResponseType(StatusCodes.Status401Unauthorized)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status403Forbidden)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status404NotFound)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status409Conflict)]
    public async Task<ActionResult<VisitReturnScheduleDto>> MarkNoShow(
        [FromRoute] string idOrCode,
        [FromBody(EmptyBodyBehavior = Microsoft.AspNetCore.Mvc.ModelBinding.EmptyBodyBehavior.Allow)]
        MarkVisitReturnScheduleNoShowRequest? request = null,
        CancellationToken ct = default)
        => Ok(await _service.MarkNoShowAsync(GetUserId(), idOrCode, request, GetIp(), ct));

    /// <summary>POST /api/v1/visit-return-schedules/{idOrCode}/cancel — Huỷ phiếu hẹn trả kết quả (chỉ khi SCHEDULED/RESCHEDULED, bắt buộc lý do) (#1007).</summary>
    [HttpPost("/api/v1/visit-return-schedules/{idOrCode}/cancel")]
    [HttpPost("/api/v1/diagnostic/return-schedules/{idOrCode}/cancel")]
    [ProducesResponseType<VisitReturnScheduleDto>(StatusCodes.Status200OK)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status400BadRequest)]
    [ProducesResponseType(StatusCodes.Status401Unauthorized)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status403Forbidden)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status404NotFound)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status409Conflict)]
    public async Task<ActionResult<VisitReturnScheduleDto>> Cancel(
        [FromRoute] string idOrCode,
        [FromBody] CancelVisitReturnScheduleRequest request,
        CancellationToken ct)
        => Ok(await _service.CancelAsync(GetUserId(), idOrCode, request, GetIp(), ct));

    /// <summary>GET /api/v1/visit-return-schedules/{idOrCode}/ticket — Dữ liệu in phiếu hẹn (Baseline IX.4).</summary>
    [HttpGet("/api/v1/visit-return-schedules/{idOrCode}/ticket")]
    [HttpGet("/api/v1/visit-return-schedules/{idOrCode}/print-data")]
    [HttpGet("/api/v1/diagnostic/return-schedules/{idOrCode}/ticket")]
    [ProducesResponseType<VisitReturnScheduleTicketDto>(StatusCodes.Status200OK)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status400BadRequest)]
    [ProducesResponseType(StatusCodes.Status401Unauthorized)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status403Forbidden)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status404NotFound)]
    public async Task<ActionResult<VisitReturnScheduleTicketDto>> GetTicket(
        [FromRoute] string idOrCode,
        CancellationToken ct)
        => Ok(await _service.GetTicketAsync(GetUserId(), idOrCode, ct));

    /// <summary>POST /api/v1/visit-return-schedules/{idOrCode}/print — Ghi audit in phiếu và trả dữ liệu in.</summary>
    [HttpPost("/api/v1/visit-return-schedules/{idOrCode}/print")]
    [HttpPost("/api/v1/diagnostic/return-schedules/{idOrCode}/print")]
    [ProducesResponseType<VisitReturnScheduleTicketDto>(StatusCodes.Status200OK)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status400BadRequest)]
    [ProducesResponseType(StatusCodes.Status401Unauthorized)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status403Forbidden)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status404NotFound)]
    public async Task<ActionResult<VisitReturnScheduleTicketDto>> PrintTicket(
        [FromRoute] string idOrCode,
        [FromBody(EmptyBodyBehavior = Microsoft.AspNetCore.Mvc.ModelBinding.EmptyBodyBehavior.Allow)]
        PrintVisitReturnScheduleTicketRequest? request = null,
        CancellationToken ct = default)
        => Ok(await _service.PrintTicketAsync(GetUserId(), idOrCode, request, GetIp(), ct));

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
