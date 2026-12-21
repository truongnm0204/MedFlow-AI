using System.Globalization;
using MedFlow.Application.DTOs.Ai;
using MedFlow.Application.Interfaces.Persistence;
using MedFlow.Application.Services.Appointments;
using MedFlow.Application.Services.Policies;
using MedFlow.Domain.Entities;
using Microsoft.EntityFrameworkCore;

namespace MedFlow.Application.Services.Ai;

/// <summary>
/// Dựng thẻ bác sĩ (<see cref="AiChatDoctorCardDto"/>) cho câu trả lời AI — READ-ONLY, chỉ dữ
/// liệu công khai: bác sĩ active + nhận đặt online, thuộc khoa được gợi ý; ca còn chỗ theo giờ
/// demo (TimeProvider) tôn trọng lead-time của booking policy; giá theo cấu hình giá bác sĩ+dịch vụ,
/// fallback giá mặc định dịch vụ.
///
/// Quy tắc (plan B1):
/// — Tối đa 3 bác sĩ mỗi khoa, tối đa 3 ca mỗi bác sĩ (ca gần nhất trước).
/// — Bác sĩ không còn ca nào đặt được bị LOẠI khỏi danh sách.
/// — Có tên bác sĩ trong câu hỏi (khớp không dấu) thì thẻ bác sĩ đó đứng đầu.
/// — Ca phải đặt được dưới rule lead-time của policy (demo: 2 giờ).
///
/// Khớp shiftId: cùng shape với booking flow — <c>ShiftId</c> là PK <c>examination_slots</c>
/// dạng chuỗi, truyền thẳng vào <c>CreateAppointmentRequest.SlotOrShiftId</c> ở mode doctor.
///
/// Không bao giờ đọc/ghi dữ liệu bệnh nhân; mọi truy vấn AsNoTracking.
/// </summary>
internal static class AiChatDoctorCardBuilder
{
    internal const int MaxDoctorsPerDepartment = 3;
    internal const int MaxShiftsPerDoctor = 3;
    internal const int MaxTotalDoctors = 6;

    /// <summary>
    /// Dữ liệu đầu vào đã chuẩn bị sẵn từ <c>AiChatService</c>: danh sách mã khoa ưu tiên theo
    /// thứ tự (ai-service gợi ý trước, rồi khoa khớp từ keyword) và câu hỏi đã strip dấu +
    /// lowercase để khớp tên bác sĩ với danh sách trong DB.
    /// </summary>
    internal sealed record Request(
        IReadOnlyList<string> OrderedDepartmentCodes,
        string UnaccentedLowerMessage);

    private sealed record DoctorRow(
        long Id,
        string DoctorCode,
        string? FullName,
        string? ProfessionalTitle,
        long? StaffDepartmentId,
        string? StaffDepartmentName,
        long? DefaultRoomId);

    private sealed record DoctorPriceRow(
        long DoctorId,
        long ServiceId,
        decimal PriceAmount,
        DateTime EffectiveFrom,
        long Id);

    private sealed record ServicePriceRow(
        long? ServiceId,
        decimal? PriceAmount,
        DateTime? EffectiveFrom,
        long Id);

    public static async Task<IReadOnlyList<AiChatDoctorCardDto>> BuildAsync(
        IApplicationDbContext db,
        IAppointmentPolicyService policyService,
        TimeProvider timeProvider,
        Request request,
        CancellationToken ct)
    {
        // Không có khoa gợi ý và câu hỏi trống thì không có gì để dựng thẻ.
        if (request.OrderedDepartmentCodes.Count == 0 &&
            string.IsNullOrWhiteSpace(request.UnaccentedLowerMessage))
            return [];

        var nowLocal = AppointmentBookingRules.GetVietnamNow(timeProvider);
        var today = DateOnly.FromDateTime(nowLocal);

        // ---- 1. Resolve departments theo thứ tự ưu tiên (giữ order ai-service gợi ý). ----
        var upperCodes = request.OrderedDepartmentCodes
            .Select(c => c.ToUpperInvariant())
            .Distinct()
            .ToList();

        var departments = upperCodes.Count == 0
            ? []
            : await db.Departments
                .AsNoTracking()
                .Where(d => d.IsActive == true && upperCodes.Contains(d.DepartmentCode.ToUpper()))
                .Select(d => new { d.Id, d.DepartmentCode, d.Name })
                .ToListAsync(ct);

        var orderedDepartments = new List<(long Id, string Code, string Name)>();
        foreach (var code in upperCodes)
        {
            var match = departments.FirstOrDefault(
                d => string.Equals(d.DepartmentCode, code, StringComparison.OrdinalIgnoreCase));
            if (match is not null)
                orderedDepartments.Add((match.Id, match.DepartmentCode, match.Name));
        }

        var departmentIds = orderedDepartments.Select(d => d.Id).ToList();

        // ---- 2. Load bác sĩ active thuộc các khoa đó + có authorization còn hiệu lực cho
        //         một dịch vụ EXAMINATION online-bookable của khoa. Bác sĩ nhắc tên trong câu
        //         hỏi được load thêm kể cả khi không thuộc khoa gợi ý. ----
        var doctorRows = await db.Doctors
            .AsNoTracking()
            .Where(d => d.IsActive && d.Staff != null && d.Staff.Status == "ACTIVE")
            .Select(d => new DoctorRow(
                d.Id,
                d.DoctorCode,
                d.Staff!.FullName,
                d.ProfessionalTitle,
                d.Staff.DepartmentId,
                d.Staff.Department != null ? d.Staff.Department.Name : null,
                d.DefaultRoomId))
            .ToListAsync(ct);

        // Lọc: chỉ giữ bác sĩ thuộc khoa gợi ý, hoặc bác sĩ được nhắc tên trong câu hỏi (khớp
        // không dấu với danh sách DB — kể cả khi không thuộc khoa gợi ý). Không lọc theo
        // user.AccountStatus ở đây vì FilterSlotsByActiveResourcesAsync đã loại khi lọc slot.
        var message = request.UnaccentedLowerMessage;
        var candidateDoctors = new List<(DoctorRow Row, int MentionedIndex, long? DepartmentId, string? DepartmentName)>();
        foreach (var row in doctorRows)
        {
            var mentionedIndex = IndexOfMentionedName(message, row.FullName);

            var inDepartment = row.StaffDepartmentId.HasValue && departmentIds.Contains(row.StaffDepartmentId.Value);
            if (!inDepartment && mentionedIndex < 0)
                continue;

            candidateDoctors.Add((row, mentionedIndex, row.StaffDepartmentId, row.StaffDepartmentName));
        }

        if (candidateDoctors.Count == 0)
            return [];

        var candidateDoctorIds = candidateDoctors.Select(c => c.Row.Id).ToList();

        // ---- 3. Authorization + service: mỗi bác sĩ lấy dịch vụ khám lần đầu online-bookable
        //         được authorize (ưu tiên mã kết thúc "-01" như convention hiện có). ----
        var authorizations = await db.DoctorServiceAuthorizations
            .AsNoTracking()
            .Where(a => a.IsActive == true && candidateDoctorIds.Contains(a.DoctorId))
            .Select(a => new { a.DoctorId, a.ServiceId })
            .ToListAsync(ct);

        var serviceIds = authorizations.Select(a => a.ServiceId).Distinct().ToList();
        var services = await db.Services
            .AsNoTracking()
            .Where(s =>
                serviceIds.Contains(s.Id) &&
                s.IsActive == true &&
                s.AllowsOnlineBooking == true &&
                s.ServiceType.ToUpper() == "EXAMINATION")
            .Select(s => new { s.Id, s.ServiceCode, s.DepartmentId, s.HospitalId })
            .ToListAsync(ct);

        // doctorId → service ưu tiên (khám lần đầu "-01" trước, rồi Id nhỏ nhất) — cùng rule với
        // AppointmentSlotService.GetAvailableSlotsAsync khi không truyền serviceId.
        var serviceByDoctor = new Dictionary<long, (long ServiceId, string ServiceCode, long? DepartmentId, long? HospitalId)>();
        foreach (var group in authorizations.GroupBy(a => a.DoctorId))
        {
            var authorizedServiceIds = group.Select(a => a.ServiceId).ToHashSet();
            var best = services
                .Where(s => authorizedServiceIds.Contains(s.Id))
                .OrderBy(s => s.ServiceCode.EndsWith("-01", StringComparison.OrdinalIgnoreCase) ? 0 : 1)
                .ThenBy(s => s.Id)
                .FirstOrDefault();
            if (best is not null)
                serviceByDoctor[group.Key] = (best.Id, best.ServiceCode, best.DepartmentId, best.HospitalId);
        }

        // Loại bác sĩ không có dịch vụ online-bookable nào được authorize.
        candidateDoctors = candidateDoctors
            .Where(c => serviceByDoctor.ContainsKey(c.Row.Id))
            .ToList();
        if (candidateDoctors.Count == 0)
            return [];

        // ---- 4. Policy lead-time/window theo hospital của service (fallback hospital 0). ----
        //         Demo chỉ có 1 hospital nên lấy hospital đầu tiên tìm được; đa hospital thì theo
        //         service của từng bác sĩ — ở đây gom 1 lần cho gọn vì thực tế policy giống nhau.
        var hospitalId = serviceByDoctor.Values
            .Select(v => v.HospitalId)
            .FirstOrDefault(h => h.HasValue) ?? 0L;
        var policy = await policyService.GetEffectiveAsync(hospitalId, ct);
        var bookingWindowDays = Math.Clamp(policy.BookingWindowDays, 1, 365);
        var minStartTime = nowLocal.AddHours(policy.BookingLeadHours);
        var maxDate = today.AddDays(bookingWindowDays);
        // Quét tới hết ngày cuối của window — slot ngoài window bị filter ở bước sau nên không
        // cần quét xa hơn.
        var scanEnd = maxDate.AddDays(1).ToDateTime(TimeOnly.MinValue, DateTimeKind.Unspecified);

        // ---- 5. Batch-load slot OPEN/FULL của các bác sĩ candidate trong window, rồi áp đúng
        //         pipeline của booking: window+lead filter → resource-active filter → trừ booking
        //         hiện có. Chỉ giữ slot đúng service ưu tiên của bác sĩ (để thẻ đặt end-to-end). ----
        var stripStart = today.ToDateTime(TimeOnly.MinValue, DateTimeKind.Unspecified);
        var doctorServicePairs = serviceByDoctor.ToDictionary(kvp => kvp.Key, kvp => kvp.Value.ServiceId);

        var rawSlots = await AppointmentBookingService.IncludeResourceGraph(db.ExaminationSlots.AsNoTracking())
            .Where(s =>
                s.DoctorId != null &&
                candidateDoctorIds.Contains(s.DoctorId.Value) &&
                (s.Status.ToUpper() == "OPEN" || s.Status.ToUpper() == "FULL") &&
                s.StartsAt != null &&
                s.EndsAt != null &&
                s.StartsAt >= stripStart &&
                s.StartsAt < scanEnd)
            .OrderBy(s => s.StartsAt)
            .ThenBy(s => s.Id)
            .ToListAsync(ct);

        // Chỉ giữ slot của service ưu tiên theo bác sĩ + trong cửa sổ đặt được.
        var windowSlots = rawSlots
            .Where(s =>
                s.DoctorId.HasValue &&
                doctorServicePairs.TryGetValue(s.DoctorId.Value, out var svcId) &&
                s.ServiceId == svcId &&
                s.StartsAt!.Value > nowLocal &&
                s.StartsAt.Value >= minStartTime &&
                DateOnly.FromDateTime(s.StartsAt.Value) <= maxDate)
            .ToList();

        if (windowSlots.Count == 0)
            return [];

        // requireDoctorAuthorization: true — khớp đúng doctor-mode booking (slot phải thuộc cặp
        // bác sĩ+dịch vụ được authorize và mọi resource còn active).
        var activeSlots = await AppointmentBookingService.FilterSlotsByActiveResourcesAsync(
            db, windowSlots, requireDoctorAuthorization: true, ct);

        if (activeSlots.Count == 0)
            return [];

        var slotIds = activeSlots.Select(s => s.Id).ToList();
        var bookedCounts = await db.Appointments
            .AsNoTracking()
            .Where(a =>
                a.SlotId != null &&
                slotIds.Contains(a.SlotId.Value) &&
                (a.Status == null ||
                 (a.Status.ToUpper() != AppointmentBookingRules.CancelledStatus &&
                  a.Status.ToUpper() != AppointmentBookingRules.NoShowStatus)))
            .GroupBy(a => a.SlotId!.Value)
            .Select(g => new { SlotId = g.Key, Count = g.Count() })
            .ToDictionaryAsync(x => x.SlotId, x => x.Count, ct);

        // doctorId → các ca còn chỗ, theo thời gian tăng dần (ca gần nhất trước — "next shifts").
        var openShiftsByDoctor = new Dictionary<long, List<AiChatDoctorShiftDto>>();
        foreach (var slot in activeSlots.OrderBy(s => s.StartsAt).ThenBy(s => s.Id))
        {
            var booked = bookedCounts.GetValueOrDefault(slot.Id, 0);
            var remaining = Math.Max(0, (slot.Capacity ?? 0) - booked);
            if (remaining <= 0 || slot.DoctorId is null || slot.StartsAt is null || slot.EndsAt is null)
                continue;

            var dateIso = DateOnly.FromDateTime(slot.StartsAt.Value)
                .ToString("yyyy-MM-dd", CultureInfo.InvariantCulture);
            var label = string.Create(
                CultureInfo.InvariantCulture,
                $"{slot.StartsAt.Value:HH:mm}–{slot.EndsAt.Value:HH:mm}");

            if (!openShiftsByDoctor.TryGetValue(slot.DoctorId.Value, out var list))
            {
                list = new List<AiChatDoctorShiftDto>(MaxShiftsPerDoctor);
                openShiftsByDoctor[slot.DoctorId.Value] = list;
            }

            if (list.Count < MaxShiftsPerDoctor)
            {
                list.Add(new AiChatDoctorShiftDto(
                    Date: dateIso,
                    ShiftId: slot.Id.ToString(CultureInfo.InvariantCulture),
                    Label: label,
                    Remaining: remaining));
            }
        }

        // ---- 6. Giá khám theo cấu hình: giá bác sĩ+dịch vụ (đang hiệu lực) thắng, ngược lại
        //         giá mặc định của dịch vụ — cùng rule DoctorCatalogService.ResolveConsultationPrice. ----
        var doctorIdsWithShifts = openShiftsByDoctor.Keys.ToList();
        var priceServiceIds = doctorIdsWithShifts
            .Select(id => doctorServicePairs[id])
            .Distinct()
            .ToList();

        var doctorPrices = (await db.DoctorServicePrices
                .AsNoTracking()
                .Where(p =>
                    doctorIdsWithShifts.Contains(p.DoctorId) &&
                    priceServiceIds.Contains(p.ServiceId) &&
                    p.PriceAmount > 0m &&
                    p.EffectiveFrom <= nowLocal &&
                    (!p.EffectiveTo.HasValue || p.EffectiveTo.Value > nowLocal))
                .Select(p => new { p.DoctorId, p.ServiceId, p.PriceAmount, p.EffectiveFrom, p.Id })
                .ToListAsync(ct))
            .Select(p => new DoctorPriceRow(p.DoctorId, p.ServiceId, p.PriceAmount, p.EffectiveFrom, p.Id))
            .ToList();

        var servicePrices = (await db.ServicePrices
                .AsNoTracking()
                .Where(p =>
                    p.ServiceId != null &&
                    priceServiceIds.Contains(p.ServiceId.Value) &&
                    p.PriceAmount != null &&
                    p.PriceAmount.Value >= 0m &&
                    (!p.EffectiveFrom.HasValue || p.EffectiveFrom.Value <= nowLocal) &&
                    (!p.EffectiveTo.HasValue || p.EffectiveTo.Value >= nowLocal))
                .Select(p => new { p.ServiceId, p.PriceAmount, p.EffectiveFrom, p.Id })
                .ToListAsync(ct))
            .Select(p => new ServicePriceRow(p.ServiceId, p.PriceAmount, p.EffectiveFrom, p.Id))
            .ToList();

        // ---- 7. Room name theo default room (nullable — contract cho phép null). ----
        var roomIds = candidateDoctors
            .Where(c => c.Row.DefaultRoomId.HasValue)
            .Select(c => c.Row.DefaultRoomId!.Value)
            .Distinct()
            .ToList();
        var roomNames = roomIds.Count == 0
            ? new Dictionary<long, string>()
            : await db.HospitalRooms
                .AsNoTracking()
                .Where(r => roomIds.Contains(r.Id))
                .ToDictionaryAsync(r => r.Id, r => r.Name, ct);

        // ---- 8. Assemble: tối đa 3 bác sĩ/khoa (theo thứ tự khoa ưu tiên), bác sĩ được nhắc
        //         tên đứng đầu; bác sĩ không còn ca (không có trong openShiftsByDoctor) bị loại. ----
        var cards = new List<AiChatDoctorCardDto>();
        var usedDoctorIds = new HashSet<long>();

        // Bác sĩ được nhắc tên trước (theo thứ tự xuất hiện trong câu hỏi), rồi theo thứ tự
        // khoa ưu tiên (ai-service gợi ý trước), cuối cùng theo Id cho ổn định.
        var departmentOrder = orderedDepartments
            .Select((dept, index) => (dept.Id, index))
            .ToDictionary(x => x.Id, x => x.index);
        var orderedCandidates = candidateDoctors
            .OrderByDescending(c => c.MentionedIndex >= 0)
            .ThenBy(c => c.MentionedIndex >= 0 ? c.MentionedIndex : int.MaxValue)
            .ThenBy(c => c.DepartmentId.HasValue && departmentOrder.TryGetValue(c.DepartmentId.Value, out var order)
                ? order
                : int.MaxValue)
            .ThenBy(c => c.Row.Id)
            .ToList();

        var perDepartmentCount = new Dictionary<long, int>();

        foreach (var candidate in orderedCandidates)
        {
            ct.ThrowIfCancellationRequested();

            var doctorId = candidate.Row.Id;
            if (usedDoctorIds.Contains(doctorId))
                continue;

            // Rule cứng: không có ca nào đặt được → loại.
            if (!openShiftsByDoctor.TryGetValue(doctorId, out var shifts) || shifts.Count == 0)
                continue;

            // Giới hạn 3 bác sĩ/khoa. Bác sĩ nhắc tên nhưng không rõ khoa (department null)
            // vẫn hiện, tính vào bucket riêng key 0 để không chiếm quota khoa khác.
            var deptKey = candidate.DepartmentId ?? 0L;
            var count = perDepartmentCount.GetValueOrDefault(deptKey, 0);
            var isMentioned = candidate.MentionedIndex >= 0;
            if (!isMentioned && count >= MaxDoctorsPerDepartment)
                continue;

            if (cards.Count >= MaxTotalDoctors)
                break;

            var serviceInfo = serviceByDoctor[doctorId];
            var price = ResolvePrice(doctorId, serviceInfo.ServiceId, doctorPrices, servicePrices);

            var departmentName = candidate.DepartmentName;
            if (string.IsNullOrWhiteSpace(departmentName) && candidate.DepartmentId.HasValue)
            {
                departmentName = orderedDepartments
                    .FirstOrDefault(d => d.Id == candidate.DepartmentId.Value).Name;
            }
            departmentName ??= string.Empty;

            string? roomName = null;
            if (candidate.Row.DefaultRoomId.HasValue &&
                roomNames.TryGetValue(candidate.Row.DefaultRoomId.Value, out var rn))
            {
                roomName = string.IsNullOrWhiteSpace(rn) ? null : rn;
            }

            cards.Add(new AiChatDoctorCardDto(
                DoctorId: doctorId.ToString(CultureInfo.InvariantCulture),
                DoctorCode: candidate.Row.DoctorCode,
                FullName: candidate.Row.FullName ?? string.Empty,
                Title: string.IsNullOrWhiteSpace(candidate.Row.ProfessionalTitle)
                    ? null
                    : candidate.Row.ProfessionalTitle.Trim(),
                DepartmentName: departmentName,
                RoomName: roomName,
                ServiceId: serviceInfo.ServiceId.ToString(CultureInfo.InvariantCulture),
                ExaminationPrice: price,
                NextShifts: shifts));

            usedDoctorIds.Add(doctorId);
            perDepartmentCount[deptKey] = count + 1;
        }

        return cards;
    }

    // Tiền tố học hàm hay đứng đầu full_name trong DB/seed — strip trước khi khớp để người dùng
    // gõ "vo van hoa" (không kèm "bs") vẫn khớp "BS Võ Văn Hòa". Thử cả tên đầy đủ lẫn tên đã
    // strip tiền tố; yêu cầu độ dài tối thiểu để tránh khớp tên quá ngắn gây false-positive.
    private static readonly string[] NameTitlePrefixes =
    [
        "pgsts ", "pgsts.", "gs.ts ", "gs.ts.", "tsbs ", "ts.bs ", "ths bs ", "bsckii ", "bscki ",
        "bs.ckii ", "bs.cki ", "pgsts.", "ths.", "ts.", "gs.", "pgs.", "bs.", "bs ", "bac si ",
    ];

    private const int MinMatchableNameLength = 4;

    internal static int IndexOfMentionedName(string unaccentedLowerMessage, string? doctorFullName)
    {
        if (string.IsNullOrWhiteSpace(unaccentedLowerMessage) || string.IsNullOrWhiteSpace(doctorFullName))
            return -1;

        var nameKey = VietnameseUnaccented.StripLower(doctorFullName).Trim();
        if (nameKey.Length == 0)
            return -1;

        // Ưu tiên khớp tên đầy đủ ("bs vo van hoa"); nếu trượt, strip tiền tố học hàm rồi khớp
        // lại ("vo van hoa"). Cả hai đều phải đứng ở ranh giới từ để tránh khớp substring giữa từ.
        var direct = IndexOfWordBounded(unaccentedLowerMessage, nameKey);
        if (direct >= 0)
            return direct;

        var stripped = StripLeadingTitles(nameKey);
        if (stripped.Length >= MinMatchableNameLength && !string.Equals(stripped, nameKey, StringComparison.Ordinal))
            return IndexOfWordBounded(unaccentedLowerMessage, stripped);

        return -1;
    }

    internal static string StripLeadingTitles(string unaccentedLowerName)
    {
        var result = unaccentedLowerName;
        // Lặp vì tiền tố có thể xếp chồng ("ths bs nguyen van a").
        var changed = true;
        while (changed)
        {
            changed = false;
            foreach (var prefix in NameTitlePrefixes)
            {
                if (result.StartsWith(prefix, StringComparison.Ordinal))
                {
                    result = result[prefix.Length..].TrimStart();
                    changed = true;
                    break;
                }
            }
        }

        return result;
    }

    /// <summary>
    /// IndexOf có kiểm tra ranh giới từ: ký tự liền trước/sau cụm khớp (nếu có) không được là
    /// chữ cái — tránh "ha" khớp giữa từ "thuong" hoặc "nam" khớp trong "nam dinh".
    /// </summary>
    private static int IndexOfWordBounded(string haystack, string needle)
    {
        var start = 0;
        while (start <= haystack.Length - needle.Length)
        {
            var idx = haystack.IndexOf(needle, start, StringComparison.Ordinal);
            if (idx < 0)
                return -1;

            var beforeOk = idx == 0 || !char.IsLetter(haystack[idx - 1]);
            var afterIdx = idx + needle.Length;
            var afterOk = afterIdx >= haystack.Length || !char.IsLetter(haystack[afterIdx]);

            if (beforeOk && afterOk)
                return idx;

            start = idx + 1;
        }

        return -1;
    }

    /// <summary>
    /// Giá bác sĩ+dịch vụ đang hiệu lực thắng; ngược lại giá mặc định của dịch vụ.
    /// Trùng logic <c>DoctorCatalogService.ResolveConsultationPrice</c> nhưng batch — cả hai đều
    /// đã filter hiệu lực ở query, ở đây chỉ chọn bản ghi mới nhất.
    /// </summary>
    private static decimal? ResolvePrice(
        long doctorId,
        long serviceId,
        IReadOnlyList<DoctorPriceRow> doctorPrices,
        IReadOnlyList<ServicePriceRow> servicePrices)
    {
        var doctorPrice = doctorPrices
            .Where(p => p.DoctorId == doctorId && p.ServiceId == serviceId)
            .OrderByDescending(p => p.EffectiveFrom)
            .ThenByDescending(p => p.Id)
            .FirstOrDefault();

        if (doctorPrice is not null)
            return doctorPrice.PriceAmount;

        var servicePrice = servicePrices
            .Where(p => p.ServiceId == serviceId)
            .OrderByDescending(p => p.EffectiveFrom ?? DateTime.MinValue)
            .ThenByDescending(p => p.Id)
            .FirstOrDefault();

        return servicePrice?.PriceAmount;
    }
}
