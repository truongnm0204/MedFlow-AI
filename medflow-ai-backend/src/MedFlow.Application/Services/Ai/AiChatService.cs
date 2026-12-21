using System.Globalization;
using System.Net.Http.Json;
using System.Text;
using System.Text.Json;
using System.Text.Json.Serialization;
using MedFlow.Application.DTOs.Ai;
using MedFlow.Application.DTOs.Appointments;
using MedFlow.Application.Interfaces.Persistence;
using MedFlow.Application.Services.Appointments;
using MedFlow.Application.Services.Policies;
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
    private readonly IAppointmentPolicyService _policyService;
    private readonly TimeProvider _timeProvider;
    private readonly ILogger<AiChatService> _logger;

    public AiChatService(
        HttpClient httpClient,
        IApplicationDbContext db,
        IAppointmentSlotService slotService,
        IAppointmentPolicyService policyService,
        TimeProvider timeProvider,
        ILogger<AiChatService> logger)
    {
        _httpClient = httpClient;
        _db = db;
        _slotService = slotService;
        _policyService = policyService;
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

        // Thẻ bác sĩ (B1): dữ kiện hoàn toàn từ DB, KHÔNG phụ thuộc LLM — nên Ollama chậm/lỗi
        // (answerSource=fallback) thẻ vẫn đầy đủ. Không gợi ý bác sĩ khi câu hỏi urgent.
        var doctors = isUrgent
            ? []
            : await BuildDoctorCardsAsync(trimmed, departmentCodes, ct);

        if (doctors.Count > 0)
        {
            // Khi đã có thẻ bác sĩ (dữ kiện thật từ DB), câu trả lời phải là template cố định —
            // BỎ hoàn toàn văn bản LLM vì LLM thường xuyên khẳng định "không có thông tin lịch
            // khám", mâu thuẫn trực tiếp với các thẻ bên dưới. Thẻ/card mang phần dữ kiện; text
            // không bao giờ được phủ nhận lịch còn chỗ.
            answer = ComposeAnswerWithDoctorFacts(doctors);
        }

        _logger.LogInformation(
            "ai-chat served: userId={UserId} messageLength={MessageLength} answerSource={AnswerSource} isUrgent={IsUrgent} suggestions={SuggestionCount} doctors={DoctorCount}",
            userId, trimmed.Length, answerSource, isUrgent, suggestions.Count, doctors.Count);

        return new AiChatResponse(
            Answer: answer,
            AnswerSource: answerSource,
            IsUrgent: isUrgent,
            NeedsMoreInfo: needsMoreInfo,
            Suggestions: suggestions,
            Doctors: doctors.Count == 0 ? null : doctors);
    }

    /// <summary>
    /// Dựng thẻ bác sĩ từ DB. Nguồn khoa: (1) khoa ai-service gợi ý từ triệu chứng; (2) khoa
    /// người dùng nhắc trực tiếp trong câu hỏi khi có ý định đặt lịch/hỏi bác sĩ (khớp tên khoa
    /// không dấu). Tên bác sĩ trong câu hỏi được khớp với DB bên trong builder.
    /// </summary>
    private async Task<IReadOnlyList<AiChatDoctorCardDto>> BuildDoctorCardsAsync(
        string message,
        IReadOnlyList<string> suggestedDepartmentCodes,
        CancellationToken ct)
    {
        var unaccentedMessage = VietnameseUnaccented.StripLower(message);
        var orderedCodes = new List<string>(suggestedDepartmentCodes);

        if (DoctorBookingIntent.HasDoctorOrBookingIntent(unaccentedMessage))
        {
            var mentionedCodes = await MatchMentionedDepartmentCodesAsync(unaccentedMessage, ct);
            foreach (var code in mentionedCodes)
            {
                if (!orderedCodes.Contains(code, StringComparer.OrdinalIgnoreCase))
                    orderedCodes.Add(code);
            }
        }

        // Không có khoa gợi ý lẫn không intent vẫn gọi builder: khớp tên bác sĩ là trigger độc
        // lập ("Võ Văn Hòa" trần không chứa keyword nào). Builder tự return rỗng khi không khớp gì
        // — chi phí một scan bác sĩ active, chấp nhận được ở quy mô demo.
        return await AiChatDoctorCardBuilder.BuildAsync(
            _db,
            _policyService,
            _timeProvider,
            new AiChatDoctorCardBuilder.Request(orderedCodes, unaccentedMessage),
            ct);
    }

    /// <summary>
    /// Khớp tên khoa trong câu hỏi (không dấu) với danh sách khoa active trong DB —
    /// ví dụ "khoa tieu hoa" khớp "Khoa Tiêu hóa". Bỏ tiền tố "khoa" trong tên trước khi khớp
    /// để người dùng chỉ cần gõ tên chuyên khoa ("tieu hoa", "tim mach").
    /// </summary>
    private async Task<IReadOnlyList<string>> MatchMentionedDepartmentCodesAsync(
        string unaccentedLowerMessage,
        CancellationToken ct)
    {
        var departments = await _db.Departments
            .AsNoTracking()
            .Where(d => d.IsActive == true)
            .Select(d => new { d.DepartmentCode, d.Name })
            .ToListAsync(ct);

        var matched = new List<string>();
        foreach (var dept in departments)
        {
            var nameKey = VietnameseUnaccented.StripLower(dept.Name).Trim();
            if (nameKey.StartsWith("khoa ", StringComparison.Ordinal))
                nameKey = nameKey["khoa ".Length..].TrimStart();

            if (nameKey.Length < 3)
                continue;

            if (unaccentedLowerMessage.Contains(nameKey, StringComparison.Ordinal))
                matched.Add(dept.DepartmentCode);
        }

        return matched;
    }

    /// <summary>
    /// Câu trả lời thay thế hoàn toàn văn bản LLM khi có thẻ bác sĩ: template cố định, không qua
    /// LLM. Format text ngắn gọn để hiển thị kể cả khi frontend chưa render thẻ: mỗi bác sĩ một
    /// dòng tên + khoa, kèm các ca còn chỗ dạng "dd/MM HH:mm–HH:mm (còn N chỗ)". Kết bằng
    /// disclaimer tham khảo / không chẩn đoán.
    /// </summary>
    private static string ComposeAnswerWithDoctorFacts(IReadOnlyList<AiChatDoctorCardDto> doctors)
    {
        var sb = new StringBuilder("Dưới đây là các bác sĩ và ca khám còn chỗ:");

        foreach (var doc in doctors)
        {
            sb.Append('\n').Append("• ").Append(doc.FullName);
            if (!string.IsNullOrWhiteSpace(doc.DepartmentName))
                sb.Append(" — ").Append(doc.DepartmentName);

            if (doc.NextShifts.Count == 0)
            {
                continue;
            }

            var shiftTexts = doc.NextShifts.Select(s =>
            {
                // date yyyy-MM-dd → dd/MM cho gọn.
                var displayDate = s.Date.Length == 10 ? $"{s.Date[8..10]}/{s.Date[5..7]}" : s.Date;
                return string.Create(CultureInfo.InvariantCulture, $"{displayDate} {s.Label} (còn {s.Remaining} chỗ)");
            });
            sb.Append(": ").Append(string.Join("; ", shiftTexts));
        }

        sb.Append("\nThông tin chỉ để tham khảo, không thay thế ý kiến bác sĩ.");
        return sb.ToString();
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
