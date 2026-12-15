using System.Net;
using System.Text.Json;
using MedFlow.Application.Common.Persistence;
using MedFlow.Domain.Exceptions;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;

namespace MedFlow.API.Middleware;

public class ExceptionMiddleware
{
    private readonly RequestDelegate _next;
    private readonly ILogger<ExceptionMiddleware> _logger;

    public ExceptionMiddleware(RequestDelegate next, ILogger<ExceptionMiddleware> logger)
    {
        _next = next;
        _logger = logger;
    }

    public async Task InvokeAsync(HttpContext context)
    {
        try
        {
            await _next(context);
        }
        catch (Exception ex)
        {
            await HandleExceptionAsync(context, ex);
        }
    }

    private async Task HandleExceptionAsync(HttpContext context, Exception ex)
    {
        var (statusCode, problemDetails) = ex switch
        {
            ValidationException ve => (HttpStatusCode.BadRequest,
                new ProblemDetails { Status = 400, Title = "Lỗi xác thực", Detail = ve.Message }),
            NotFoundException nf => (HttpStatusCode.NotFound,
                new ProblemDetails { Status = 404, Title = "Không tìm thấy", Detail = nf.Message }),
            UnauthorizedAccessException ua => (HttpStatusCode.Unauthorized,
                new ProblemDetails { Status = 401, Title = "Không được phép", Detail = ua.Message }),
            AiServiceUnavailableException ai => (HttpStatusCode.ServiceUnavailable,
                new ProblemDetails
                {
                    Status = 503,
                    Title = "Dịch vụ trợ lý AI tạm thời không khả dụng",
                    Detail = ai.Message,
                }),
            ForbiddenException fe => (HttpStatusCode.Forbidden,
                new ProblemDetails { Status = 403, Title = "Không có quyền truy cập", Detail = fe.Message }),
            EkycServiceException ekyc => ((HttpStatusCode)ekyc.StatusCode,
                new ProblemDetails
                {
                    Status = ekyc.StatusCode,
                    Title = "Không thể thực hiện xác minh danh tính",
                    Detail = ekyc.Message,
                    Extensions = { ["code"] = ekyc.Code },
                }),
            ConflictException ce => (HttpStatusCode.Conflict,
                new ProblemDetails { Status = 409, Title = "Xung đột dữ liệu", Detail = ce.Message }),
            DbUpdateConcurrencyException => (HttpStatusCode.Conflict,
                new ProblemDetails
                {
                    Status = 409,
                    Title = "Xung đột dữ liệu",
                    Detail = "Dữ liệu vừa được cập nhật bởi thao tác khác. Vui lòng tải lại và thử lại.",
                }),
            _ when PostgresConcurrencyException.IsDeadlockOrSerializationFailure(ex) => (HttpStatusCode.Conflict,
                new ProblemDetails
                {
                    Status = 409,
                    Title = "Xung đột giao dịch đồng thời",
                    Detail = "Hệ thống đang xử lý thao tác đồng thời trên cùng hồ sơ. Vui lòng thử lại.",
                }),
            _ => (HttpStatusCode.InternalServerError,
                new ProblemDetails { Status = 500, Title = "Lỗi hệ thống", Detail = "Đã xảy ra lỗi không mong muốn" }),
        };

        if (statusCode == HttpStatusCode.InternalServerError)
        {
            _logger.LogError(ex, "Unhandled exception");
        }
        else if (PostgresConcurrencyException.IsTransientConcurrencyConflict(ex))
        {
            _logger.LogWarning(
                "Concurrency conflict mapped to HTTP 409 (SqlState={SqlState}, Path={Path})",
                PostgresConcurrencyException.TryGetSqlState(ex) ?? "xmin",
                context.Request.Path);
        }

        // Message convention "[CODE] ..." → expose machine-readable code alongside detail.
        var errorCode = TryExtractErrorCode(problemDetails.Detail);
        if (errorCode is not null && !problemDetails.Extensions.ContainsKey("code"))
        {
            problemDetails.Extensions["code"] = errorCode;
        }

        context.Response.ContentType = "application/problem+json";
        context.Response.StatusCode = (int)statusCode;
        await context.Response.WriteAsync(JsonSerializer.Serialize(problemDetails));
    }

    private static string? TryExtractErrorCode(string? detail)
    {
        if (string.IsNullOrWhiteSpace(detail) || detail[0] != '[')
        {
            return null;
        }

        var end = detail.IndexOf(']');
        if (end <= 1 || end > 48)
        {
            return null;
        }

        return detail[1..end];
    }
}
