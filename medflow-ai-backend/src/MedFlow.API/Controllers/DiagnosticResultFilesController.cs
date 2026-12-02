using System.Security.Claims;
using MedFlow.Application.DTOs.Diagnostic;
using MedFlow.Application.Interfaces.Services;
using MedFlow.Domain.Constants;
using MedFlow.Domain.Exceptions;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;

namespace MedFlow.API.Controllers;

/// <summary>
/// Diagnostic result attachments (P2 mục D). Upload is multipart/form-data with a repeated
/// <c>files</c> field. Form value providers are intentionally not registered in Program.cs (the
/// eKYC proxy needs the raw body), so this controller reads <see cref="HttpRequest.ReadFormAsync"/>
/// explicitly instead of binding <c>IFormFile</c> parameters.
/// </summary>
[ApiController]
[Authorize]
public sealed class DiagnosticResultFilesController : ControllerBase
{
    private const long MaxUploadRequestBytes = 60_000_000;

    private readonly IDiagnosticResultFileService _fileService;

    public DiagnosticResultFilesController(IDiagnosticResultFileService fileService)
    {
        _fileService = fileService;
    }

    /// <summary>
    /// POST /api/v1/diagnostic/orders/{idOrCode}/result-files — KTV CLS tải tệp PDF/JPG/PNG cho phiếu.
    /// </summary>
    [Authorize(Roles = RoleNames.DiagnosticStaff)]
    [HttpPost("/api/v1/diagnostic/orders/{idOrCode}/result-files")]
    [RequestSizeLimit(MaxUploadRequestBytes)]
    [RequestFormLimits(MultipartBodyLengthLimit = MaxUploadRequestBytes)]
    [ProducesResponseType<DiagnosticResultFileListResponseDto>(StatusCodes.Status200OK)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status400BadRequest)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status401Unauthorized)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status403Forbidden)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status404NotFound)]
    public async Task<ActionResult<DiagnosticResultFileListResponseDto>> Upload(
        string idOrCode,
        CancellationToken ct = default)
    {
        if (!Request.HasFormContentType)
        {
            throw new ValidationException("[INVALID_FILE_TYPE] Yêu cầu phải là multipart/form-data.");
        }

        var form = await Request.ReadFormAsync(ct);
        var selected = form.Files
            .Where(file => string.Equals(file.Name, "files", StringComparison.OrdinalIgnoreCase))
            .ToList();
        if (selected.Count == 0)
        {
            selected = form.Files.ToList();
        }

        var uploads = selected
            .Select(file => new DiagnosticResultFileUpload(
                file.FileName,
                file.ContentType,
                file.Length,
                _ => Task.FromResult(file.OpenReadStream())))
            .ToList();

        var result = await _fileService.UploadAsync(GetUserId(), idOrCode, uploads, GetIp(), ct);
        return Ok(result);
    }

    /// <summary>
    /// GET /api/v1/diagnostic/orders/{idOrCode}/result-files — metadata (không nội dung, không storage key).
    /// </summary>
    [HttpGet("/api/v1/diagnostic/orders/{idOrCode}/result-files")]
    [ProducesResponseType<DiagnosticResultFileListResponseDto>(StatusCodes.Status200OK)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status401Unauthorized)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status403Forbidden)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status404NotFound)]
    public async Task<ActionResult<DiagnosticResultFileListResponseDto>> List(
        string idOrCode,
        CancellationToken ct = default)
        => Ok(await _fileService.ListAsync(GetUserId(), idOrCode, ct));

    /// <summary>
    /// GET /api/v1/diagnostic/result-files/{id}/content — stream tệp; mỗi lần mở đều ghi audit.
    /// </summary>
    [HttpGet("/api/v1/diagnostic/result-files/{id:long}/content")]
    [ProducesResponseType(StatusCodes.Status200OK)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status401Unauthorized)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status403Forbidden)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status404NotFound)]
    public async Task<IActionResult> Download(long id, CancellationToken ct = default)
    {
        var file = await _fileService.DownloadAsync(GetUserId(), id, GetIp(), ct);
        return File(file.Content, file.ContentType, file.FileName);
    }

    /// <summary>
    /// DELETE /api/v1/diagnostic/result-files/{id} — xoá mềm: người tải trong 30 phút hoặc quản trị.
    /// </summary>
    [HttpDelete("/api/v1/diagnostic/result-files/{id:long}")]
    [ProducesResponseType<DiagnosticResultFileDto>(StatusCodes.Status200OK)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status401Unauthorized)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status403Forbidden)]
    [ProducesResponseType<ProblemDetails>(StatusCodes.Status404NotFound)]
    public async Task<ActionResult<DiagnosticResultFileDto>> Delete(long id, CancellationToken ct = default)
        => Ok(await _fileService.DeleteAsync(GetUserId(), id, GetIp(), ct));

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

    private string? GetIp() => HttpContext.Connection.RemoteIpAddress?.ToString();
}
