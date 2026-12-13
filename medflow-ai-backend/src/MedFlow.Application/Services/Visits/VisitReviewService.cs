using MedFlow.Application.Common.Time;
using MedFlow.Application.DTOs.Visits;
using MedFlow.Application.Interfaces.Persistence;
using MedFlow.Application.Interfaces.Services;
using MedFlow.Application.Options;
using MedFlow.Application.Services.Appointments;
using MedFlow.Application.Services.Payments;
using MedFlow.Domain.Constants;
using MedFlow.Domain.Entities;
using MedFlow.Domain.Exceptions;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Options;

namespace MedFlow.Application.Services.Visits;

/// <summary>
/// Danh sách rà soát visit chưa hoàn tất (#1006 / plan đợt 3).
/// <para>
/// Mục đích: khi bệnh nhân đã ARRIVED rồi bỏ về (phiếu hẹn giữ ARRIVED), lễ tân/quản trị cần một
/// danh sách các lượt khám còn treo để xử lý — độc lập với phiếu hẹn trả kết quả. Endpoint CHỈ ĐỌC:
/// KHÔNG đổi status, KHÔNG huỷ chỉ định, KHÔNG auto-close visit.
/// </para>
/// <para>
/// Một visit vào danh sách khi đồng thời:
/// <list type="number">
/// <item>status thuộc tập chưa kết thúc (allowlist, không gồm COMPLETED/CANCELLED/NO_SHOW);</item>
/// <item>lần hoạt động gần nhất (last_resumed_at / ready_for_return_at / checked_in_at) quá mốc cấu hình;</item>
/// <item>KHÔNG có chỉ định CLS ĐÃ THỰC HIỆN (đã start/đã lấy mẫu) mà chưa trả kết quả đã chốt;</item>
/// <item>KHÔNG có phiếu hẹn quay lại SCHEDULED/RESCHEDULED từ hôm nay trở đi.</item>
/// </list>
/// Toàn bộ điều kiện lọc chạy trong SQL trước khi phân trang/Take.
/// </para>
/// </summary>
public sealed class VisitReviewService : IVisitReviewService
{
    private const int DefaultPage = 1;
    private const int DefaultPageSize = 20;
    private const int MaxPageSize = 100;

    private static readonly string[] UnfinishedStatuses =
    [
        "CHECKED_IN",
        "WAITING",
        "CALLED",
        "IN_PROGRESS",
        "IN_CONSULTATION",
        "AWAITING_DIAGNOSTIC",
        "AWAITING_RESULTS",
        "RETURN_CONSULTATION",
    ];

    // Chỉ định ở các trạng thái này đã bỏ dở/huỷ — KHÔNG bao giờ che visit khỏi danh sách rà soát.
    private static readonly string[] OrderNonShadowingStatuses =
    [
        "CANCELLED",
        "DEFERRED",
        "SKIPPED_AFTER_PAID",
    ];

    // Trạng thái chỉ định cho thấy kỹ thuật ĐÃ thực hiện (bắt đầu/đã lấy mẫu/hoàn tất thực hiện).
    private static readonly string[] OrderStartedStatuses =
    [
        "IN_PROGRESS",
        "PERFORMED_AWAITING_RESULT",
        "COMPLETED",
        "DONE",
    ];

    // Vé hàng đợi ở các trạng thái này cho thấy kỹ thuật đang/đã thực hiện.
    private static readonly string[] QueueStartedStatuses =
    [
        "IN_PROGRESS",
        "IN_CONSULTATION",
        "SERVING",
        "COMPLETED",
    ];

    // Vé đã đóng mà chưa phục vụ — chỉ định bỏ dở, không che visit.
    private static readonly string[] QueueNonShadowingStatuses =
    [
        "DEFERRED",
        "CANCELLED",
    ];

    private static readonly HashSet<string> AllowedRoleCodes = new(StringComparer.OrdinalIgnoreCase)
    {
        RoleNames.Reception,
        RoleNames.HospitalAdmin,
        RoleNames.SystemAdmin,
    };

    private readonly IApplicationDbContext _db;
    private readonly TimeProvider _timeProvider;
    private readonly int _pendingThresholdDays;

    public VisitReviewService(
        IApplicationDbContext db,
        TimeProvider? timeProvider = null,
        IOptions<VisitReviewOptions>? options = null)
    {
        _db = db;
        _timeProvider = timeProvider ?? TimeProvider.System;
        _pendingThresholdDays = Math.Max(
            1,
            options?.Value.PendingThresholdDays ?? VisitReviewOptions.DefaultPendingThresholdDays);
    }

    public async Task<PendingVisitReviewListResponseDto> GetPendingReviewListAsync(
        long actorUserId,
        GetPendingVisitReviewRequest? request = null,
        CancellationToken ct = default)
    {
        var nowUtc = HospitalClock.GetUtcNow(_timeProvider);
        var nowLocal = HospitalClock.GetNow(_timeProvider);
        var today = DateOnly.FromDateTime(nowLocal);
        var todayStart = today.ToDateTime(TimeOnly.MinValue, DateTimeKind.Unspecified);
        var cutoff = nowLocal.AddDays(-_pendingThresholdDays);

        var hospitalId = await EnsureAccessAsync(actorUserId, nowUtc, ct);

        request ??= new GetPendingVisitReviewRequest();
        var page = request.Page ?? DefaultPage;
        var pageSize = request.PageSize ?? DefaultPageSize;
        if (page < 1)
        {
            throw new ValidationException("Số trang phải lớn hơn hoặc bằng 1.");
        }

        if (pageSize is < 1 or > MaxPageSize)
        {
            throw new ValidationException($"Số item mỗi trang phải từ 1 đến {MaxPageSize}.");
        }

        string? statusFilter = null;
        if (!string.IsNullOrWhiteSpace(request.Status))
        {
            statusFilter = AppointmentBookingRules.NormalizeStatusKey(request.Status);
            if (!UnfinishedStatuses.Contains(statusFilter))
            {
                throw new ValidationException(
                    "Trạng thái visit không hợp lệ cho danh sách rà soát. Chỉ chấp nhận CHECKED_IN, WAITING, CALLED, IN_PROGRESS, IN_CONSULTATION, AWAITING_DIAGNOSTIC, AWAITING_RESULTS hoặc RETURN_CONSULTATION.");
            }
        }

        var query = _db.Visits
            .AsNoTracking()
            .Where(v =>
                v.Status != null &&
                UnfinishedStatuses.Contains(v.Status.ToUpper()) &&
                // Visit không có cột hospital_id: xác định cơ sở qua phòng khám / bác sĩ / nhân viên tiếp nhận.
                ((v.ExaminationRoomId != null &&
                  _db.HospitalRooms.Any(r => r.Id == v.ExaminationRoomId.Value && r.HospitalId == hospitalId)) ||
                 (v.AssignedDoctorId != null &&
                  _db.Doctors.Any(d => d.Id == v.AssignedDoctorId.Value && d.HospitalId == hospitalId)) ||
                 (v.CheckedInByStaffId != null &&
                  _db.Staff.Any(s => s.Id == v.CheckedInByStaffId.Value && s.HospitalId == hospitalId))) &&
                // Lần hoạt động gần nhất quá mốc cấu hình.
                (v.LastResumedAt ?? v.ReadyForReturnAt ?? v.CheckedInAt) != null &&
                (v.LastResumedAt ?? v.ReadyForReturnAt ?? v.CheckedInAt) < cutoff &&
                // Loại visit đang chờ kết quả: có chỉ định CLS ĐÃ THỰC HIỆN nhưng chưa có kết quả
                // đã chốt/xác nhận. Chỉ định chưa thực hiện (chưa start), đã hoãn (DEFERRED), đã huỷ,
                // hoặc vé hàng đợi quá hạn (queue_date cũ/cross-day) KHÔNG che visit — đúng ca bệnh
                // nhân bỏ về giữa CLS cần rà soát (#1006, cùng tín hiệu "in progress" với #998/journey:
                // order IN_PROGRESS/PERFORMED_AWAITING_RESULT hoặc vé đã StartedAt/IN_PROGRESS/SERVING).
                !_db.DiagnosticOrders.Any(o =>
                    o.VisitId == v.Id &&
                    (o.Status == null || !OrderNonShadowingStatuses.Contains(o.Status.ToUpper())) &&
                    !_db.DiagnosticResults.Any(r =>
                        r.DiagnosticOrderId == o.Id &&
                        (r.FinalizedAt != null ||
                         (r.Status != null &&
                          (r.Status.ToUpper() == "FINALIZED" || r.Status.ToUpper() == "VERIFIED")) ||
                         _db.DiagnosticResultVersions.Any(ver =>
                             ver.DiagnosticResultId == r.Id &&
                             (ver.IsFinalized == true || ver.VerifiedAt != null)))) &&
                    // Bằng chứng "đã thực hiện" từ vé CLS còn sống: không DEFERRED/CANCELLED, không
                    // quá hạn cross-day, không phải bệnh nhân rời viện giữa chừng (LEFT khi chưa hoàn
                    // tất thực hiện) — và đã bắt đầu (StartedAt/CompletedAt/status đang phục vụ).
                    (_db.QueueEntries.Any(q =>
                        (q.DiagnosticOrderId == o.Id ||
                         (o.QueueEntryId != null && q.Id == o.QueueEntryId.Value)) &&
                        (q.Status == null || !QueueNonShadowingStatuses.Contains(q.Status.ToUpper())) &&
                        (q.QueueDate == null || q.QueueDate.Value >= today) &&
                        (q.PresenceStatus == null ||
                         q.PresenceStatus.ToUpper() != "LEFT" ||
                         q.CompletedAt != null ||
                         (q.Status != null && q.Status.ToUpper() == "COMPLETED")) &&
                        (q.StartedAt != null ||
                         q.CompletedAt != null ||
                         (q.Status != null && QueueStartedStatuses.Contains(q.Status.ToUpper())))) ||
                     // Fallback: chưa từng có vé nhưng trạng thái chỉ định cho thấy đã thực hiện.
                     (!_db.QueueEntries.Any(q =>
                         q.DiagnosticOrderId == o.Id ||
                         (o.QueueEntryId != null && q.Id == o.QueueEntryId.Value)) &&
                      o.Status != null &&
                      OrderStartedStatuses.Contains(o.Status.ToUpper())))) &&
                // Loại visit có hẹn quay lại còn hiệu lực từ hôm nay trở đi.
                !_db.VisitReturnSchedules.Any(s =>
                    s.VisitId == v.Id &&
                    (s.Status == VisitReturnScheduleStatuses.Scheduled ||
                     s.Status == VisitReturnScheduleStatuses.Rescheduled) &&
                    s.ScheduledReturnAt >= todayStart));

        if (statusFilter is not null)
        {
            query = query.Where(v => v.Status != null && v.Status.ToUpper() == statusFilter);
        }

        var total = await query.CountAsync(ct);
        var visits = await query
            .OrderBy(v => v.LastResumedAt ?? v.ReadyForReturnAt ?? v.CheckedInAt)
            .ThenBy(v => v.Id)
            .Skip((page - 1) * pageSize)
            .Take(pageSize)
            .ToListAsync(ct);

        if (visits.Count == 0)
        {
            return new PendingVisitReviewListResponseDto(
                [],
                total,
                page,
                pageSize,
                _pendingThresholdDays,
                nowLocal);
        }

        var visitIds = visits.Select(v => v.Id).ToList();

        var patientsById = await LoadPatientsAsync(visits, ct);
        var doctorsById = await LoadDoctorsAsync(visits, ct);
        var roomsById = await LoadRoomsAsync(visits, ct);
        var queueTicketsByVisit = await LoadLatestQueueTicketsAsync(visitIds, ct);

        var items = new List<PendingVisitReviewItemDto>(visits.Count);
        foreach (var visit in visits)
        {
            var lastActivityAt = visit.LastResumedAt ?? visit.ReadyForReturnAt ?? visit.CheckedInAt!.Value;
            Patient? patient = null;
            if (visit.PatientId is long patientId)
            {
                patientsById.TryGetValue(patientId, out patient);
            }

            Doctor? doctor = null;
            if (visit.AssignedDoctorId is long doctorId)
            {
                doctorsById.TryGetValue(doctorId, out doctor);
            }

            HospitalRoom? room = null;
            if (visit.ExaminationRoomId is long roomId)
            {
                roomsById.TryGetValue(roomId, out room);
            }

            queueTicketsByVisit.TryGetValue(visit.Id, out var ticket);

            items.Add(new PendingVisitReviewItemDto(
                VisitId: visit.Id,
                VisitCode: visit.VisitCode,
                PatientId: visit.PatientId,
                PatientCode: patient?.PatientCode,
                PatientName: patient?.FullName,
                Status: AppointmentBookingRules.NormalizeStatusKey(visit.Status),
                StatusLabel: ResolveStatusLabel(visit.Status),
                PresenceState: AppointmentBookingRules.NormalizeStatusKey(visit.PresenceState),
                CheckedInAt: visit.CheckedInAt,
                LastActivityAt: lastActivityAt,
                DaysPending: Math.Max(0, (today.DayNumber - DateOnly.FromDateTime(lastActivityAt).DayNumber)),
                AssignedDoctorName: doctor?.Staff?.FullName,
                ExaminationRoomName: room?.Name,
                QueueTicket: ticket));
        }

        return new PendingVisitReviewListResponseDto(
            items,
            total,
            page,
            pageSize,
            _pendingThresholdDays,
            nowLocal);
    }

    private async Task<long> EnsureAccessAsync(long actorUserId, DateTime nowUtc, CancellationToken ct)
    {
        await VisitPaymentAccess.RequireActiveUserAsync(_db, actorUserId, _timeProvider, ct);

        var (_, roleCodes) = await VisitPaymentAccess.LoadActorRolesAsync(_db, actorUserId, ct);
        if (!roleCodes.Any(code => AllowedRoleCodes.Contains(code)))
        {
            throw new ForbiddenException(
                "Chỉ Quầy Tiếp Đón hoặc Quản trị được xem danh sách visit chưa hoàn tất.");
        }

        var staff = await _db.Staff
            .AsNoTracking()
            .FirstOrDefaultAsync(s => s.UserId == actorUserId, ct)
            ?? throw new ForbiddenException("Tài khoản nhân viên chưa được gán hồ sơ nhân sự.");

        if (!string.Equals(staff.Status, "ACTIVE", StringComparison.OrdinalIgnoreCase))
        {
            throw new ForbiddenException("Hồ sơ nhân sự của người dùng hiện không ở trạng thái hoạt động.");
        }

        if (!staff.HospitalId.HasValue || staff.HospitalId.Value <= 0)
        {
            throw new ForbiddenException("Tài khoản nhân sự chưa được gán cơ sở y tế.");
        }

        var hospital = await _db.Hospitals
            .AsNoTracking()
            .FirstOrDefaultAsync(h => h.Id == staff.HospitalId.Value, ct)
            ?? throw new ForbiddenException("Không tìm thấy cơ sở y tế của nhân sự.");

        if (hospital.IsActive == false)
        {
            throw new ForbiddenException("Cơ sở y tế của nhân sự hiện đang ngừng hoạt động.");
        }

        return hospital.Id;
    }

    private async Task<Dictionary<long, Patient>> LoadPatientsAsync(
        IReadOnlyList<Visit> visits,
        CancellationToken ct)
    {
        var patientIds = visits
            .Where(v => v.PatientId.HasValue)
            .Select(v => v.PatientId!.Value)
            .Distinct()
            .ToList();

        if (patientIds.Count == 0)
        {
            return [];
        }

        return await _db.Patients
            .AsNoTracking()
            .Where(p => patientIds.Contains(p.Id))
            .ToDictionaryAsync(p => p.Id, ct);
    }

    private async Task<Dictionary<long, Doctor>> LoadDoctorsAsync(
        IReadOnlyList<Visit> visits,
        CancellationToken ct)
    {
        var doctorIds = visits
            .Where(v => v.AssignedDoctorId.HasValue)
            .Select(v => v.AssignedDoctorId!.Value)
            .Distinct()
            .ToList();

        if (doctorIds.Count == 0)
        {
            return [];
        }

        return await _db.Doctors
            .AsNoTracking()
            .Include(d => d.Staff)
            .Where(d => doctorIds.Contains(d.Id))
            .ToDictionaryAsync(d => d.Id, ct);
    }

    private async Task<Dictionary<long, HospitalRoom>> LoadRoomsAsync(
        IReadOnlyList<Visit> visits,
        CancellationToken ct)
    {
        var roomIds = visits
            .Where(v => v.ExaminationRoomId.HasValue)
            .Select(v => v.ExaminationRoomId!.Value)
            .Distinct()
            .ToList();

        if (roomIds.Count == 0)
        {
            return [];
        }

        return await _db.HospitalRooms
            .AsNoTracking()
            .Where(r => roomIds.Contains(r.Id))
            .ToDictionaryAsync(r => r.Id, ct);
    }

    private async Task<Dictionary<long, PendingVisitReviewQueueTicketDto>> LoadLatestQueueTicketsAsync(
        IReadOnlyList<long> visitIds,
        CancellationToken ct)
    {
        var entries = await _db.QueueEntries
            .AsNoTracking()
            .Where(q => q.VisitId.HasValue && visitIds.Contains(q.VisitId.Value))
            .OrderByDescending(q => q.QueueDate)
            .ThenByDescending(q => q.Id)
            .ToListAsync(ct);

        if (entries.Count == 0)
        {
            return [];
        }

        // Vé mới nhất theo (queue_date, id) cho mỗi visit — ổn định như journey (#1005).
        var latestByVisit = entries
            .GroupBy(q => q.VisitId!.Value)
            .ToDictionary(g => g.Key, g => g.First());

        var servicePointIds = latestByVisit.Values
            .SelectMany(q => new[] { q.ServicePointId, q.CurrentServicePointId })
            .Where(id => id.HasValue)
            .Select(id => id!.Value)
            .Distinct()
            .ToList();

        var servicePointsById = servicePointIds.Count == 0
            ? new Dictionary<long, QueueServicePoint>()
            : await _db.QueueServicePoints
                .AsNoTracking()
                .Where(p => servicePointIds.Contains(p.Id))
                .ToDictionaryAsync(p => p.Id, ct);

        var roomIds = servicePointsById.Values
            .Where(p => p.RoomId.HasValue)
            .Select(p => p.RoomId!.Value)
            .Distinct()
            .ToList();

        var roomsById = roomIds.Count == 0
            ? new Dictionary<long, HospitalRoom>()
            : await _db.HospitalRooms
                .AsNoTracking()
                .Where(r => roomIds.Contains(r.Id))
                .ToDictionaryAsync(r => r.Id, ct);

        var result = new Dictionary<long, PendingVisitReviewQueueTicketDto>(latestByVisit.Count);
        foreach (var (visitId, entry) in latestByVisit)
        {
            var pointId = entry.CurrentServicePointId ?? entry.ServicePointId;
            QueueServicePoint? point = null;
            if (pointId is long id)
            {
                servicePointsById.TryGetValue(id, out point);
            }

            HospitalRoom? room = null;
            if (point?.RoomId is long roomId)
            {
                roomsById.TryGetValue(roomId, out room);
            }

            var queueType = AppointmentBookingRules.NormalizeStatusKey(entry.QueueType);
            result[visitId] = new PendingVisitReviewQueueTicketDto(
                QueueEntryId: entry.Id,
                TicketNo: FormatTicketNo(queueType, entry.QueueNumber),
                QueueNumber: entry.QueueNumber,
                QueueType: queueType,
                Status: AppointmentBookingRules.NormalizeStatusKey(entry.Status),
                QueueDate: entry.QueueDate,
                ServicePointName: point?.Name,
                RoomCode: room?.RoomCode,
                RoomName: room?.Name);
        }

        return result;
    }

    private static string FormatTicketNo(string? queueType, int? queueNumber)
    {
        var number = queueNumber ?? 0;
        if (number <= 0)
        {
            return string.Empty;
        }

        var prefix = queueType switch
        {
            "DIAGNOSTIC" => "C",
            "PHARMACY" => "P",
            "RETURN_CONSULTATION" => "R",
            _ => "A",
        };

        return $"{prefix}{number:D3}";
    }

    private static string ResolveStatusLabel(string? status) =>
        AppointmentBookingRules.NormalizeStatusKey(status) switch
        {
            "CHECKED_IN" => "Đã tiếp nhận",
            "WAITING" => "Đang chờ khám",
            "CALLED" => "Đã gọi",
            "IN_PROGRESS" or "IN_CONSULTATION" => "Đang khám",
            "AWAITING_DIAGNOSTIC" => "Chờ thực hiện CLS",
            "AWAITING_RESULTS" => "Chờ kết quả CLS",
            "RETURN_CONSULTATION" => "Khám kết luận",
            _ => "Chưa hoàn tất",
        };
}
