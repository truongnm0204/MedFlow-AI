using System.Globalization;
using System.Net.Http.Json;
using System.Text.Json;
using System.Text.Json.Serialization;
using MedFlow.Application.DTOs.Ai;
using MedFlow.Application.DTOs.Appointments;
using MedFlow.Application.Interfaces.Persistence;
using MedFlow.Application.Services.Appointments;
using MedFlow.Domain.Exceptions;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging;

namespace MedFlow.Application.Services.Ai;

/// <summary>
/// Trợ lý AI patient-facing (POST /api/v1/ai/chat). Gọi ai-service nội bộ (FastAPI) rồi enrich
/// bằng dữ liệu đặt lịch thật từ DB: mỗi khoa gợi ý → dịch vụ khám lần đầu đặt online được →
/// tối đa 3 ca còn nhiều chỗ nhất trong 7 ngày tới (qua <see cref="IAppointmentSlotService"/>).
/// Không bao giờ log nội dung câu hỏi — chỉ log meta (độ dài, số suggestion).
/// </summary>
public sealed class AiChatService : IAiChatService
{
    private const int MaxMessageLength = 1000;
    private const int MaxDepartments = 3;
    private const int MaxShiftsPerSuggestion = 3;
    private const int ShiftScanDays = 7;
    private const string DepartmentSourcePrefix = "department:";
    private const string ExaminationServiceType = "EXAMINATION";
    private const string FirstVisitCodeSuffix = "-01";

    private static readonly string[] AllowedAnswerSources = ["llm", "fallback", "safety", "clarification"];

    private static readonly JsonSerializerOptions UpstreamJsonOptions = new()
    {
        PropertyNameCaseInsensitive = true,
        NumberHandling = JsonNumberHandling.AllowReadingFromString,
    };

    private readonly HttpClient _httpClient;
    private readonly IApplicationDbContext _db;
    private readonly IAppointmentSlotService _slotService;
    private readonly TimeProvider _timeProvider;
    private readonly ILogger<AiChatService> _logger;

    public AiChatService(
        HttpClient httpClient,
        IApplicationDbContext db,
        IAppointmentSlotService slotService,
        TimeProvider timeProvider,
        ILogger<AiChatService> logger)
    {
        _httpClient = httpClient;
        _db = db;
        _slotService = slotService;
        _timeProvider = timeProvider;
        _logger = logger;
    }

    public async Task<AiChatResponse> ChatAsync(long userId, string message, CancellationToken ct = default)
    {
        if (userId <= 0)
            throw new UnauthorizedAccessException("Thông tin định danh người dùng không hợp lệ.");

        if (string.IsNullOrWhiteSpace(message))
            throw new ValidationException("Vui lòng nhập câu hỏi.");

        var trimmed = message.Trim();
        if (trimmed.Length > MaxMessageLength)
            throw new ValidationException($"Câu hỏi không được vượt quá {MaxMessageLength} ký tự.");

        var upstream = await CallUpstreamAsync(trimmed, ct);

        var isUrgent = upstream.Analysis?.Safety?.UrgentWarning == true;
        var needsMoreInfo = upstream.Analysis?.Safety?.RequiresClarification == true ||
            upstream.Analysis?.Ml?.Predictions?.Any(p => p.NeedsMoreInfo) == true;

        var answerSource = ResolveAnswerSource(upstream.AnswerSource, isUrgent, needsMoreInfo);
        var answer = string.IsNullOrWhiteSpace(upstream.Answer)
            ? "Mình chưa có thông tin cho câu hỏi này, bạn vui lòng hỏi quầy lễ tân."
            : upstream.Answer!;

        var departmentCodes = ExtractDepartmentCodes(upstream.Sources);
        var suggestions = isUrgent || departmentCodes.Count == 0
            ? []
            : await BuildSuggestionsAsync(userId, departmentCodes, ct);

        _logger.LogInformation(
            "ai-chat served: userId={UserId} messageLength={MessageLength} answerSource={AnswerSource} isUrgent={IsUrgent} suggestions={SuggestionCount}",
            userId, trimmed.Length, answerSource, isUrgent, suggestions.Count);

        return new AiChatResponse(
            Answer: answer,
            AnswerSource: answerSource,
            IsUrgent: isUrgent,
            NeedsMoreInfo: needsMoreInfo,
            Suggestions: suggestions);
    }

    private async Task<UpstreamChatResponse> CallUpstreamAsync(string message, CancellationToken ct)
    {
        HttpResponseMessage response;
        try
        {
            response = await _httpClient.PostAsJsonAsync(
                "chat",
                new UpstreamChatRequest { Text = message },
                UpstreamJsonOptions,
                ct);
        }
        catch (HttpRequestException ex)
        {
            // Connection refused/unreachable — không log message vì là thông tin sức khỏe.
            _logger.LogWarning("ai-chat upstream unreachable: {ExceptionType}", ex.GetType().Name);
            throw new AiServiceUnavailableException(
                "Trợ lý AI tạm thời không khả dụng. Vui lòng thử lại sau ít phút hoặc liên hệ quầy lễ tân.",
                ex);
        }
        catch (OperationCanceledException ex) when (!ct.IsCancellationRequested)
        {
            // Timeout của typed client (không phải caller hủy request) → 503 theo hợp đồng.
            _logger.LogWarning("ai-chat upstream timeout");
            throw new AiServiceUnavailableException(
                "Trợ lý AI tạm thời không khả dụng. Vui lòng thử lại sau ít phút hoặc liên hệ quầy lễ tân.",
                ex);
        }

        using (response)
        {
            if (!response.IsSuccessStatusCode)
            {
                _logger.LogWarning("ai-chat upstream returned {StatusCode}", (int)response.StatusCode);
                throw new AiServiceUnavailableException(
                    "Trợ lý AI tạm thời không khả dụng. Vui lòng thử lại sau ít phút hoặc liên hệ quầy lễ tân.");
            }

            UpstreamChatResponse? payload;
            try
            {
                payload = await response.Content.ReadFromJsonAsync<UpstreamChatResponse>(UpstreamJsonOptions, ct);
            }
            catch (JsonException ex)
            {
                _logger.LogWarning("ai-chat upstream payload invalid: {ExceptionType}", ex.GetType().Name);
                throw new AiServiceUnavailableException(
                    "Trợ lý AI tạm thời không khả dụng. Vui lòng thử lại sau ít phút hoặc liên hệ quầy lễ tân.",
                    ex);
            }
            catch (OperationCanceledException ex) when (!ct.IsCancellationRequested)
            {
                _logger.LogWarning("ai-chat upstream timeout while reading payload");
                throw new AiServiceUnavailableException(
                    "Trợ lý AI tạm thời không khả dụng. Vui lòng thử lại sau ít phút hoặc liên hệ quầy lễ tân.",
                    ex);
            }

            if (payload is null)
                throw new AiServiceUnavailableException(
                    "Trợ lý AI tạm thời không khả dụng. Vui lòng thử lại sau ít phút hoặc liên hệ quầy lễ tân.");

            return payload;
        }
    }

    /// <summary>
    /// Ưu tiên theo hợp đồng: "safety" khi urgent, else "clarification" khi cần hỏi thêm,
    /// else pass-through <c>answer_source</c> của ai-service (llm/fallback). Giá trị lạ → "fallback".
    /// </summary>
    private static string ResolveAnswerSource(string? upstreamSource, bool isUrgent, bool needsMoreInfo)
    {
        if (isUrgent)
            return "safety";
        if (needsMoreInfo)
            return "clarification";

        var normalized = upstreamSource?.Trim().ToLowerInvariant();
        return normalized is not null && AllowedAnswerSources.Contains(normalized)
            ? normalized
            : "fallback";
    }

    private static IReadOnlyList<string> ExtractDepartmentCodes(IReadOnlyList<string>? sources)
    {
        if (sources is null || sources.Count == 0)
            return [];

        return sources
            .Where(s => s.StartsWith(DepartmentSourcePrefix, StringComparison.OrdinalIgnoreCase))
            .Select(s => s[DepartmentSourcePrefix.Length..].Trim())
            .Where(code => code.Length > 0)
            .Distinct(StringComparer.OrdinalIgnoreCase)
            .Take(MaxDepartments)
            .ToList();
    }

    private async Task<IReadOnlyList<AiChatSuggestionDto>> BuildSuggestionsAsync(
        long userId,
        IReadOnlyList<string> departmentCodes,
        CancellationToken ct)
    {
        var upperCodes = departmentCodes.Select(c => c.ToUpperInvariant()).ToList();

        var departments = await _db.Departments
            .AsNoTracking()
            .Where(d => d.IsActive == true && upperCodes.Contains(d.DepartmentCode.ToUpper()))
            .Select(d => new { d.Id, d.DepartmentCode, d.Name })
            .ToListAsync(ct);

        if (departments.Count == 0)
            return [];

        // Giữ thứ tự khoa theo thứ tự ai-service gợi ý (quan trọng trước).
        var ordered = new List<(long Id, string Code, string Name)>();
        foreach (var code in upperCodes)
        {
            var match = departments.FirstOrDefault(
                d => string.Equals(d.DepartmentCode, code, StringComparison.OrdinalIgnoreCase));
            if (match is not null)
                ordered.Add((match.Id, match.DepartmentCode, match.Name));
        }

        var departmentIds = ordered.Select(d => d.Id).ToList();

        // Dịch vụ khám lần đầu đặt online được: ServiceType EXAMINATION, AllowsOnlineBooking, IsActive.
        // Ưu tiên mã kết thúc "-01" (khám lần đầu theo convention catalog) rồi Id nhỏ nhất — 1 dịch vụ/khoa.
        var candidates = await _db.Services
            .AsNoTracking()
            .Where(s =>
                s.DepartmentId != null &&
                departmentIds.Contains(s.DepartmentId.Value) &&
                s.ServiceType.ToUpper() == ExaminationServiceType &&
                s.AllowsOnlineBooking == true &&
                s.IsActive == true)
            .Select(s => new { s.Id, s.DepartmentId, s.ServiceCode, s.Name })
            .ToListAsync(ct);

        var nowLocal = AppointmentBookingRules.GetVietnamNow(_timeProvider);
        var today = DateOnly.FromDateTime(nowLocal);

        var suggestions = new List<AiChatSuggestionDto>(ordered.Count);
        foreach (var dept in ordered)
        {
            ct.ThrowIfCancellationRequested();

            var service = candidates
                .Where(s => s.DepartmentId == dept.Id)
                .OrderBy(s => s.ServiceCode.EndsWith(FirstVisitCodeSuffix, StringComparison.OrdinalIgnoreCase) ? 0 : 1)
                .ThenBy(s => s.Id)
                .FirstOrDefault();

            if (service is null)
                continue;

            var shifts = await LoadTopShiftsAsync(userId, service.Id, today, ct);

            suggestions.Add(new AiChatSuggestionDto(
                DepartmentCode: dept.Code,
                DepartmentName: dept.Name,
                ServiceId: service.Id.ToString(CultureInfo.InvariantCulture),
                ServiceName: service.Name,
                Shifts: shifts));
        }

        return suggestions;
    }

    /// <summary>
    /// Quét từng ngày trong 7 ngày tới bằng logic service-shifts sẵn có (không viết lại), gom
    /// các ca còn chỗ, lấy tối đa 3 ca có <c>remainingCapacity</c> lớn nhất. Ca không mở lịch /
    /// hết chỗ (RemainingCapacity = 0) bị loại.
    /// </summary>
    private async Task<IReadOnlyList<AiChatShiftDto>> LoadTopShiftsAsync(
        long userId,
        long serviceId,
        DateOnly today,
        CancellationToken ct)
    {
        var serviceIdText = serviceId.ToString(CultureInfo.InvariantCulture);
        var collected = new List<AiChatShiftDto>();

        for (var offset = 0; offset < ShiftScanDays; offset++)
        {
            var date = today.AddDays(offset);
            var request = new GetServiceShiftsRequest
            {
                ServiceId = serviceIdText,
                DateIso = date.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture),
            };

            ServiceShiftsResponse response;
            try
            {
                response = await _slotService.GetServiceShiftsAsync(userId, request, ct);
            }
            catch (ValidationException)
            {
                // Dịch vụ đổi trạng thái đặt online giữa chừng — bỏ qua ngày này thay vì làm hỏng cả gợi ý.
                continue;
            }

            var dateText = date.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture);
            foreach (var shift in response.Shifts)
            {
                if (shift.RemainingCapacity <= 0)
                    continue;

                collected.Add(new AiChatShiftDto(
                    Date: dateText,
                    ShiftId: shift.Id,
                    Title: shift.Title,
                    TimeRange: shift.TimeRange,
                    RemainingCapacity: shift.RemainingCapacity));
            }
        }

        return collected
            .OrderByDescending(s => s.RemainingCapacity)
            .ThenBy(s => s.Date, StringComparer.Ordinal)
            .Take(MaxShiftsPerSuggestion)
            .ToList();
    }

    // ---- Upstream ai-service contract (snake_case, khớp app/chat.py của medflow-ai-service) ----

    private sealed class UpstreamChatRequest
    {
        [JsonPropertyName("text")]
        public string Text { get; set; } = string.Empty;
    }

    private sealed class UpstreamChatResponse
    {
        [JsonPropertyName("answer")]
        public string? Answer { get; set; }

        [JsonPropertyName("answer_source")]
        public string? AnswerSource { get; set; }

        [JsonPropertyName("sources")]
        public List<string>? Sources { get; set; }

        [JsonPropertyName("analysis")]
        public UpstreamAnalysis? Analysis { get; set; }
    }

    private sealed class UpstreamAnalysis
    {
        [JsonPropertyName("safety")]
        public UpstreamSafety? Safety { get; set; }

        [JsonPropertyName("ml")]
        public UpstreamMl? Ml { get; set; }
    }

    private sealed class UpstreamSafety
    {
        [JsonPropertyName("urgent_warning")]
        public bool UrgentWarning { get; set; }

        [JsonPropertyName("requires_clarification")]
        public bool RequiresClarification { get; set; }
    }

    private sealed class UpstreamMl
    {
        [JsonPropertyName("predictions")]
        public List<UpstreamPrediction>? Predictions { get; set; }
    }

    private sealed class UpstreamPrediction
    {
        [JsonPropertyName("needs_more_info")]
        public bool NeedsMoreInfo { get; set; }
    }
}
