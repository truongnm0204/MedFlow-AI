using System.Globalization;
using System.Net;
using System.Text.Json;
using MedFlow.Application.Common.Time;
using MedFlow.Application.DTOs.Visits;
using MedFlow.Application.Interfaces.Persistence;
using MedFlow.Application.Interfaces.Services;
using MedFlow.Application.Options;
using MedFlow.Application.Services.Appointments;
using MedFlow.Application.Services.Payments;
using MedFlow.Application.Services.Scan;
using MedFlow.Application.Services.Policies;
using MedFlow.Domain.Constants;
using MedFlow.Domain.Entities;
using MedFlow.Domain.Exceptions;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Options;

namespace MedFlow.Application.Services.Visits;

/// <summary>
/// Phiếu hẹn trả kết quả CLS (#873 / Baseline IX.4, XII.3).
/// <para>
/// Owner chốt 29/11: Staff CLS lập phiếu; tách <c>expected_result_at</c> (dự kiến có kết quả) và
/// <c>scheduled_return_at</c> (hẹn quay lại). Mốc 7 ngày Incomplete Visit tính từ
/// <c>scheduled_return_at</c>, không phải ngày tạo Visit. Quá hạn chỉ ĐÁNH DẤU Visit chưa hoàn tất:
/// KHÔNG tự hoàn tất hồ sơ lâm sàng, KHÔNG ghi chẩn đoán thay bác sĩ, KHÔNG xoá kết quả CLS.
/// </para>
/// <para>
/// Mọi thao tác thay đổi phiếu đều khóa Level 09 <c>visits</c> trước (ADR-0059); phiếu không có
/// lock target riêng, khóa Visit đủ để tuần tự hóa schedule/reschedule/arrive/no-show/sweep.
/// </para>
/// </summary>
public sealed class VisitReturnScheduleService : IVisitReturnScheduleService
{
    public const string CreatedAction = "VISIT_RETURN_SCHEDULE_CREATED";
    public const string RescheduledAction = "VISIT_RETURN_SCHEDULE_RESCHEDULED";
    public const string ArrivedAction = "VISIT_RETURN_SCHEDULE_ARRIVED";
    public const string NoShowAction = "VISIT_RETURN_SCHEDULE_NO_SHOW";
    public const string IncompleteAction = "VISIT_RETURN_INCOMPLETE_MARKED";
    public const string PrintTicketAction = "PRINT_RETURN_SCHEDULE_TICKET";
    public const string CancelledAction = "VISIT_RETURN_SCHEDULE_CANCELLED";

    public const string ScheduleEntityType = "VISIT_RETURN_SCHEDULE";
    public const string VisitEntityType = "VISIT";

    private const int MaxTextLength = 500;
    private const int MaxReasonLength = 500;
    private const int DefaultListLimit = 100;
    private const int MaxListLimit = 200;
    private const int MaxIdentifierLength = 40;
    private const int MinCopies = 1;
    private const int MaxCopies = 5;
    private const int SweepBatchLimit = 1000;

    private static readonly string[] ActiveStatuses =
    [
        VisitReturnScheduleStatuses.Scheduled,
        VisitReturnScheduleStatuses.Rescheduled,
    ];

    private static readonly HashSet<string> TerminalVisitStatuses = new(StringComparer.OrdinalIgnoreCase)
    {
        "COMPLETED",
        "DONE",
        "CANCELLED",
        "NO_SHOW",
    };

    private static readonly JsonSerializerOptions AuditJsonOptions = new()
    {
        PropertyNamingPolicy = JsonNamingPolicy.CamelCase,
    };

    private readonly IApplicationDbContext _db;
    private readonly TimeProvider _timeProvider;
    private readonly string _publicBaseUrl;
    private readonly IScanCodeValueGenerator _scanCodeGenerator;

    public VisitReturnScheduleService(
        IApplicationDbContext db,
        TimeProvider? timeProvider = null,
        IOptions<ScanOptions>? scanOptions = null,
        IScanCodeValueGenerator? scanCodeGenerator = null)
    {
        _db = db;
        _timeProvider = timeProvider ?? TimeProvider.System;
        _publicBaseUrl = (scanOptions?.Value.PublicBaseUrl ?? ScanOptions.DefaultPublicBaseUrl)
            .Trim()
            .TrimEnd('/');
        _scanCodeGenerator = scanCodeGenerator ?? new ScanCodeValueGenerator();
    }

    public async Task<VisitReturnScheduleDto> CreateAsync(
        long actorUserId,
        CreateVisitReturnScheduleRequest request,
        string? ipAddress = null,
        CancellationToken ct = default)
    {
        ArgumentNullException.ThrowIfNull(request);

        var nowLocal = HospitalClock.GetNow(_timeProvider);
        var nowUtc = HospitalClock.GetUtcNow(_timeProvider);
        var access = await EnsureAccessAsync(actorUserId, nowUtc, ct);

        var visitId = ParsePositiveId(request.VisitId, "Mã lượt khám");
        var orderId = string.IsNullOrWhiteSpace(request.DiagnosticOrderId)
            ? (long?)null
            : ParsePositiveId(request.DiagnosticOrderId, "Mã phiếu chỉ định CLS");
        var expectedResultAt = NormalizeHospitalLocal(request.ExpectedResultAt);
        var scheduledReturnAt = NormalizeHospitalLocal(request.ScheduledReturnAt);
        var instructions = NormalizeOptionalText(request.Instructions, "Hướng dẫn chuẩn bị");
        var note = NormalizeOptionalText(request.Note, "Ghi chú phiếu hẹn");

        if (scheduledReturnAt <= nowLocal)
        {
            throw new ValidationException("Thời gian hẹn quay lại phải sau thời điểm hiện tại.");
        }

        if (expectedResultAt > scheduledReturnAt)
        {
            throw new ValidationException(
                "Thời gian dự kiến có kết quả phải nhỏ hơn hoặc bằng thời gian hẹn quay lại.");
        }

        var tx = await _db.BeginTransactionAsync(ct);
        try
        {
            await _db.TryLockVisitForUpdateAsync(visitId, ct);

            var visit = await _db.Visits
                .FirstOrDefaultAsync(v => v.Id == visitId, ct)
                ?? throw new NotFoundException("Visit", visitId);

            EnsureVisitNotTerminal(visit);
            await EnsureVisitInActorHospitalAsync(visit, access.HospitalId, orderId, ct);

            DiagnosticOrder? order = null;
            if (orderId.HasValue)
            {
                order = await _db.DiagnosticOrders
                    .AsNoTracking()
                    .FirstOrDefaultAsync(o => o.Id == orderId.Value, ct)
                    ?? throw new NotFoundException("DiagnosticOrder", orderId.Value);

                if (order.VisitId != visit.Id)
                {
                    throw new ValidationException(
                        "Phiếu chỉ định CLS không thuộc lượt khám đang lập phiếu hẹn.");
                }

                var normalizedOrderStatus = AppointmentBookingRules.NormalizeStatusKey(order.Status);
                if (normalizedOrderStatus == "CANCELLED")
                {
                    throw new ConflictException("Phiếu chỉ định CLS đã hủy, không thể lập phiếu hẹn trả kết quả.");
                }

                var existingResult = await _db.DiagnosticResults
                    .AsNoTracking()
                    .Where(r => r.DiagnosticOrderId == order.Id)
                    .OrderByDescending(r => r.Id)
                    .FirstOrDefaultAsync(ct);
                if (existingResult is not null)
                {
                    var latestResultVersion = await _db.DiagnosticResultVersions
                        .AsNoTracking()
                        .Where(v => v.DiagnosticResultId == existingResult.Id)
                        .OrderByDescending(v => v.VersionNo ?? 0)
                        .ThenByDescending(v => v.Id)
                        .FirstOrDefaultAsync(ct);
                    if (MedFlow.Application.Services.Diagnostic.DiagnosticOrderLifecycleHelper.IsResultRowFinalized(
                        existingResult,
                        latestResultVersion))
                    {
                        throw new ConflictException(
                            "Phiếu chỉ định CLS đã có kết quả cuối được duyệt, không thể lập phiếu hẹn chờ kết quả.");
                    }
                }
            }

            var hasOpenSchedule = await _db.VisitReturnSchedules
                .AsNoTracking()
                .AnyAsync(s =>
                    s.VisitId == visit.Id &&
                    (s.Status == VisitReturnScheduleStatuses.Scheduled ||
                     s.Status == VisitReturnScheduleStatuses.Rescheduled), ct);

            if (hasOpenSchedule)
            {
                throw new ConflictException(
                    "Lượt khám đã có phiếu hẹn trả kết quả đang hiệu lực. Vui lòng đổi lịch phiếu hiện có thay vì lập phiếu mới.");
            }

            var schedule = new VisitReturnSchedule
            {
                HospitalId = access.HospitalId,
                VisitId = visit.Id,
                DiagnosticOrderId = order?.Id,
                ScheduleCode = BuildScheduleCode(nowLocal),
                ExpectedResultAt = expectedResultAt,
                ScheduledReturnAt = scheduledReturnAt,
                Status = VisitReturnScheduleStatuses.Scheduled,
                Instructions = instructions,
                Note = note,
                CreatedAt = nowLocal,
                CreatedByUserId = actorUserId,
                LastStatusChangedAt = nowLocal,
                Version = 1,
            };

            _db.VisitReturnSchedules.Add(schedule);
            AddAudit(
                actorUserId,
                access.HospitalId,
                CreatedAction,
                ScheduleEntityType,
                null,
                nowUtc,
                new
                {
                    visitId = visit.Id,
                    visitCode = visit.VisitCode,
                    diagnosticOrderId = order?.Id,
                    expectedResultAt,
                    scheduledReturnAt,
                    instructions,
                    note,
                },
                ipAddress);

            await _db.SaveChangesAsync(ct);
            await tx.CommitAsync(ct);

            return await BuildDtoByIdAsync(schedule.Id, nowLocal, ct);
        }
        catch
        {
            await tx.RollbackAsync(ct);
            throw;
        }
        finally
        {
            await tx.DisposeAsync();
        }
    }

    public async Task<VisitReturnScheduleDto> GetAsync(
        long actorUserId,
        string idOrCode,
        CancellationToken ct = default)
    {
        var nowUtc = HospitalClock.GetUtcNow(_timeProvider);
        var nowLocal = HospitalClock.GetNow(_timeProvider);
        var access = await EnsureAccessAsync(actorUserId, nowUtc, ct);

        var schedule = await FindScheduleAsync(idOrCode, tracking: false, ct)
            ?? throw new NotFoundException("VisitReturnSchedule", idOrCode);

        EnsureScheduleInActorHospital(schedule, access.HospitalId);
        return await BuildDtoAsync(schedule, nowLocal, ct);
    }

    public async Task<VisitReturnScheduleListResponseDto> ListAsync(
        long actorUserId,
        GetVisitReturnSchedulesRequest? request = null,
        CancellationToken ct = default)
    {
        var nowUtc = HospitalClock.GetUtcNow(_timeProvider);
        var nowLocal = HospitalClock.GetNow(_timeProvider);
        var access = await EnsureAccessAsync(actorUserId, nowUtc, ct);

        request ??= new GetVisitReturnSchedulesRequest();
        var limit = request.Limit ?? DefaultListLimit;
        if (limit is < 1 or > MaxListLimit)
        {
            throw new ValidationException($"Số lượng phiếu hẹn mỗi lần tải phải từ 1 đến {MaxListLimit}.");
        }

        var query = _db.VisitReturnSchedules
            .AsNoTracking()
            .Where(s => s.HospitalId == access.HospitalId);

        if (!string.IsNullOrWhiteSpace(request.VisitId))
        {
            var visitId = ParsePositiveId(request.VisitId, "Mã lượt khám");
            query = query.Where(s => s.VisitId == visitId);
        }

        if (!string.IsNullOrWhiteSpace(request.Status))
        {
            var status = VisitReturnScheduleStatuses.Normalize(request.Status);
            if (!VisitReturnScheduleStatuses.All.Contains(status))
            {
                throw new ValidationException(
                    "Trạng thái phiếu hẹn không hợp lệ. Chỉ chấp nhận SCHEDULED, RESCHEDULED, ARRIVED, NO_SHOW, INCOMPLETE hoặc CANCELLED.");
            }

            query = query.Where(s => s.Status == status);
        }

        if (request.Date.HasValue)
        {
            var start = request.Date.Value.ToDateTime(TimeOnly.MinValue);
            var end = start.AddDays(1);
            query = query.Where(s => s.ScheduledReturnAt >= start && s.ScheduledReturnAt < end);
        }
        else
        {
            if (request.FromDate.HasValue)
            {
                var from = request.FromDate.Value.ToDateTime(TimeOnly.MinValue);
                query = query.Where(s => s.ScheduledReturnAt >= from);
            }

            if (request.ToDate.HasValue)
            {
                var toExclusive = request.ToDate.Value.AddDays(1).ToDateTime(TimeOnly.MinValue);
                query = query.Where(s => s.ScheduledReturnAt < toExclusive);
            }
        }

        var total = await query.CountAsync(ct);
        var schedules = await query
            .OrderBy(s => s.ScheduledReturnAt)
            .ThenBy(s => s.Id)
            .Take(limit)
            .ToListAsync(ct);

        var context = await LoadDtoContextAsync(schedules, nowUtc, ct);
        var items = schedules
            .Select(s => MapDto(s, context, nowLocal))
            .ToList();

        return new VisitReturnScheduleListResponseDto(items, total);
    }

    public async Task<VisitReturnScheduleDto> RescheduleAsync(
        long actorUserId,
        string idOrCode,
        RescheduleVisitReturnScheduleRequest request,
        string? ipAddress = null,
        CancellationToken ct = default)
    {
        ArgumentNullException.ThrowIfNull(request);

        var nowLocal = HospitalClock.GetNow(_timeProvider);
        var nowUtc = HospitalClock.GetUtcNow(_timeProvider);
        var access = await EnsureAccessAsync(actorUserId, nowUtc, ct);

        var newScheduledReturnAt = NormalizeHospitalLocal(request.ScheduledReturnAt);
        var newExpectedResultAt = request.ExpectedResultAt.HasValue
            ? NormalizeHospitalLocal(request.ExpectedResultAt.Value)
            : (DateTime?)null;
        var reason = NormalizeOptionalText(request.Reason, "Lý do đổi lịch hẹn", MaxReasonLength);

        if (newScheduledReturnAt <= nowLocal)
        {
            throw new ValidationException("Thời gian hẹn quay lại mới phải sau thời điểm hiện tại.");
        }

        var preload = await FindScheduleAsync(idOrCode, tracking: false, ct)
            ?? throw new NotFoundException("VisitReturnSchedule", idOrCode);
        EnsureScheduleInActorHospital(preload, access.HospitalId);

        var tx = await _db.BeginTransactionAsync(ct);
        try
        {
            await _db.TryLockVisitForUpdateAsync(preload.VisitId, ct);
            var schedule = await _db.VisitReturnSchedules
                .FirstOrDefaultAsync(s => s.Id == preload.Id, ct)
                ?? throw new NotFoundException("VisitReturnSchedule", idOrCode);

            EnsureScheduleInActorHospital(schedule, access.HospitalId);
            VisitReturnScheduleRules.EnsureCanTransition(
                schedule.Status,
                VisitReturnScheduleStatuses.Rescheduled);

            var effectiveExpected = newExpectedResultAt ?? schedule.ExpectedResultAt;
            if (effectiveExpected > newScheduledReturnAt)
            {
                throw new ValidationException(
                    "Thời gian dự kiến có kết quả phải nhỏ hơn hoặc bằng thời gian hẹn quay lại.");
            }

            var previousStatus = schedule.Status;
            var previousExpected = schedule.ExpectedResultAt;
            var previousScheduled = schedule.ScheduledReturnAt;

            schedule.ExpectedResultAt = effectiveExpected;
            schedule.ScheduledReturnAt = newScheduledReturnAt;
            schedule.Status = VisitReturnScheduleStatuses.Rescheduled;
            schedule.RescheduleCount += 1;
            schedule.UpdatedAt = nowLocal;
            schedule.UpdatedByUserId = actorUserId;
            schedule.LastStatusChangedAt = nowLocal;
            schedule.Version += 1;

            AddAudit(
                actorUserId,
                access.HospitalId,
                RescheduledAction,
                ScheduleEntityType,
                schedule.Id.ToString(CultureInfo.InvariantCulture),
                nowUtc,
                new
                {
                    previousStatus,
                    previousExpectedResultAt = previousExpected,
                    previousScheduledReturnAt = previousScheduled,
                    expectedResultAt = schedule.ExpectedResultAt,
                    scheduledReturnAt = schedule.ScheduledReturnAt,
                    rescheduleCount = schedule.RescheduleCount,
                    reason,
                },
                ipAddress);

            await _db.SaveChangesAsync(ct);
            await tx.CommitAsync(ct);

            return await BuildDtoByIdAsync(schedule.Id, nowLocal, ct);
        }
        catch
        {
            await tx.RollbackAsync(ct);
            throw;
        }
        finally
        {
            await tx.DisposeAsync();
        }
    }

    public async Task<VisitReturnScheduleDto> ArriveAsync(
        long actorUserId,
        string idOrCode,
        ArriveVisitReturnScheduleRequest? request = null,
        string? ipAddress = null,
        CancellationToken ct = default)
    {
        var nowLocal = HospitalClock.GetNow(_timeProvider);
        var nowUtc = HospitalClock.GetUtcNow(_timeProvider);
        var access = await EnsureAccessAsync(actorUserId, nowUtc, ct);
        var note = NormalizeOptionalText(request?.Note, "Ghi chú khi bệnh nhân quay lại");

        var preload = await FindScheduleAsync(idOrCode, tracking: false, ct)
            ?? throw new NotFoundException("VisitReturnSchedule", idOrCode);
        EnsureScheduleInActorHospital(preload, access.HospitalId);

        var tx = await _db.BeginTransactionAsync(ct);
        try
        {
            await _db.TryLockVisitForUpdateAsync(preload.VisitId, ct);
            var schedule = await _db.VisitReturnSchedules
                .FirstOrDefaultAsync(s => s.Id == preload.Id, ct)
                ?? throw new NotFoundException("VisitReturnSchedule", idOrCode);

            EnsureScheduleInActorHospital(schedule, access.HospitalId);
            VisitReturnScheduleRules.EnsureCanTransition(
                schedule.Status,
                VisitReturnScheduleStatuses.Arrived);

            var visit = await _db.Visits
                .FirstOrDefaultAsync(v => v.Id == schedule.VisitId, ct)
                ?? throw new NotFoundException("Visit", schedule.VisitId);
            EnsureVisitNotTerminal(visit);

            var previousStatus = schedule.Status;
            schedule.Status = VisitReturnScheduleStatuses.Arrived;
            schedule.ArrivedAt = nowLocal;
            schedule.UpdatedAt = nowLocal;
            schedule.UpdatedByUserId = actorUserId;
            schedule.LastStatusChangedAt = nowLocal;
            schedule.Version += 1;

            // Chỉ đánh dấu hiện diện hành chính; KHÔNG tự tạo queue/không đổi status lâm sàng.
            visit.PresenceState = VisitPresenceStates.Present;
            visit.LastPresentDate = DateOnly.FromDateTime(nowLocal);
            visit.LastResumedAt = nowLocal;

            AddAudit(
                actorUserId,
                access.HospitalId,
                ArrivedAction,
                ScheduleEntityType,
                schedule.Id.ToString(CultureInfo.InvariantCulture),
                nowUtc,
                new
                {
                    previousStatus,
                    visitId = visit.Id,
                    arrivedAt = nowLocal,
                    note,
                },
                ipAddress);

            await _db.SaveChangesAsync(ct);
            await tx.CommitAsync(ct);

            return await BuildDtoByIdAsync(schedule.Id, nowLocal, ct);
        }
        catch
        {
            await tx.RollbackAsync(ct);
            throw;
        }
        finally
        {
            await tx.DisposeAsync();
        }
    }

    public async Task<VisitReturnScheduleDto> MarkNoShowAsync(
        long actorUserId,
        string idOrCode,
        MarkVisitReturnScheduleNoShowRequest? request = null,
        string? ipAddress = null,
        CancellationToken ct = default)
    {
        var nowLocal = HospitalClock.GetNow(_timeProvider);
        var nowUtc = HospitalClock.GetUtcNow(_timeProvider);
        var access = await EnsureAccessAsync(actorUserId, nowUtc, ct);
        var reason = NormalizeOptionalText(request?.Reason, "Lý do không quay lại", MaxReasonLength);

        var preload = await FindScheduleAsync(idOrCode, tracking: false, ct)
            ?? throw new NotFoundException("VisitReturnSchedule", idOrCode);
        EnsureScheduleInActorHospital(preload, access.HospitalId);

        if (nowLocal < preload.ScheduledReturnAt)
        {
            throw new ConflictException(
                "Chưa đến thời gian hẹn quay lại, không thể đánh dấu No-show.");
        }

        var tx = await _db.BeginTransactionAsync(ct);
        try
        {
            await _db.TryLockVisitForUpdateAsync(preload.VisitId, ct);
            var schedule = await _db.VisitReturnSchedules
                .FirstOrDefaultAsync(s => s.Id == preload.Id, ct)
                ?? throw new NotFoundException("VisitReturnSchedule", idOrCode);

            EnsureScheduleInActorHospital(schedule, access.HospitalId);
            VisitReturnScheduleRules.EnsureCanTransition(
                schedule.Status,
                VisitReturnScheduleStatuses.NoShow);

            var previousStatus = schedule.Status;
            schedule.Status = VisitReturnScheduleStatuses.NoShow;
            schedule.NoShowAt = nowLocal;
            schedule.UpdatedAt = nowLocal;
            schedule.UpdatedByUserId = actorUserId;
            schedule.LastStatusChangedAt = nowLocal;
            schedule.Version += 1;

            AddAudit(
                actorUserId,
                access.HospitalId,
                NoShowAction,
                ScheduleEntityType,
                schedule.Id.ToString(CultureInfo.InvariantCulture),
                nowUtc,
                new
                {
                    previousStatus,
                    scheduledReturnAt = schedule.ScheduledReturnAt,
                    noShowAt = nowLocal,
                    reason,
                },
                ipAddress);

            await _db.SaveChangesAsync(ct);
            await tx.CommitAsync(ct);

            return await BuildDtoByIdAsync(schedule.Id, nowLocal, ct);
        }
        catch
        {
            await tx.RollbackAsync(ct);
            throw;
        }
        finally
        {
            await tx.DisposeAsync();
        }
    }

    public async Task<VisitReturnScheduleDto> CancelAsync(
        long actorUserId,
        string idOrCode,
        CancelVisitReturnScheduleRequest request,
        string? ipAddress = null,
        CancellationToken ct = default)
    {
        ArgumentNullException.ThrowIfNull(request);

        var nowLocal = HospitalClock.GetNow(_timeProvider);
        var nowUtc = HospitalClock.GetUtcNow(_timeProvider);
        var access = await EnsureAccessAsync(actorUserId, nowUtc, ct);

        if (string.IsNullOrWhiteSpace(request.Reason))
        {
            throw new ValidationException("Lý do huỷ phiếu hẹn là bắt buộc.");
        }

        var reason = NormalizeOptionalText(request.Reason, "Lý do huỷ phiếu hẹn", MaxReasonLength);
        var note = NormalizeOptionalText(request.Note, "Ghi chú huỷ phiếu hẹn");

        var preload = await FindScheduleAsync(idOrCode, tracking: false, ct)
            ?? throw new NotFoundException("VisitReturnSchedule", idOrCode);
        EnsureScheduleInActorHospital(preload, access.HospitalId);

        var tx = await _db.BeginTransactionAsync(ct);
        try
        {
            await _db.TryLockVisitForUpdateAsync(preload.VisitId, ct);
            var schedule = await _db.VisitReturnSchedules
                .FirstOrDefaultAsync(s => s.Id == preload.Id, ct)
                ?? throw new NotFoundException("VisitReturnSchedule", idOrCode);

            EnsureScheduleInActorHospital(schedule, access.HospitalId);

            if (!VisitReturnScheduleStatuses.IsActive(schedule.Status))
            {
                throw new ConflictException(
                    $"[INVALID_STATE] Phiếu hẹn trả kết quả đang ở trạng thái {VisitReturnScheduleStatuses.GetLabel(schedule.Status)}, chỉ có thể huỷ phiếu đang chờ (SCHEDULED/RESCHEDULED).");
            }

            var previousStatus = schedule.Status;
            schedule.Status = VisitReturnScheduleStatuses.Cancelled;
            schedule.CancelledAt = nowLocal;
            schedule.CancelledByUserId = actorUserId;
            schedule.CancellationReason = reason;
            schedule.UpdatedAt = nowLocal;
            schedule.UpdatedByUserId = actorUserId;
            schedule.LastStatusChangedAt = nowLocal;
            schedule.Version += 1;

            AddAudit(
                actorUserId,
                access.HospitalId,
                CancelledAction,
                ScheduleEntityType,
                schedule.Id.ToString(CultureInfo.InvariantCulture),
                nowUtc,
                new
                {
                    scheduleCode = schedule.ScheduleCode,
                    visitId = schedule.VisitId,
                    previousStatus,
                    cancelledAt = nowLocal,
                    reason,
                    note,
                },
                ipAddress);

            await _db.SaveChangesAsync(ct);
            await tx.CommitAsync(ct);

            return await BuildDtoByIdAsync(schedule.Id, nowLocal, ct);
        }
        catch
        {
            await tx.RollbackAsync(ct);
            throw;
        }
        finally
        {
            await tx.DisposeAsync();
        }
    }

    /// <summary>
    /// Đóng phiếu hẹn SCHEDULED/RESCHEDULED khi lượt khám đã COMPLETED (#1007): phiếu chưa tới hạn
    /// không còn ý nghĩa vì hồ sơ đã hoàn tất. Phiếu ARRIVED giữ nguyên (sự kiện quay lại đã xảy ra).
    /// <para>
    /// Gọi TRONG cùng transaction + sau khi đã khóa <c>visits</c> (Level 09, ADR-0059) của đường
    /// hoàn tất visit; phiếu hẹn không có lock target riêng. Bỏ qua im lặng nếu không còn phiếu active
    /// (idempotent an toàn khi gọi lặp).
    /// </para>
    /// </summary>
    public static async Task<int> CloseActiveSchedulesForCompletedVisitAsync(
        IApplicationDbContext db,
        long visitId,
        long hospitalId,
        long actorUserId,
        DateTime nowLocal,
        DateTime nowUtc,
        string? ipAddress,
        CancellationToken ct)
    {
        List<VisitReturnSchedule> openSchedules;
        try
        {
            openSchedules = await db.VisitReturnSchedules
                .Where(s =>
                    s.VisitId == visitId &&
                    (s.Status == VisitReturnScheduleStatuses.Scheduled ||
                     s.Status == VisitReturnScheduleStatuses.Rescheduled))
                .OrderBy(s => s.Id)
                .ToListAsync(ct);
        }
        catch (NotSupportedException)
        {
            // Minimal unit-test DbContext without VisitReturnSchedules DbSet.
            return 0;
        }

        if (openSchedules.Count == 0)
        {
            return 0;
        }

        const string systemReason =
            "Hệ thống tự đóng phiếu hẹn trả kết quả: lượt khám đã hoàn tất, phiếu hẹn không còn hiệu lực.";

        foreach (var schedule in openSchedules)
        {
            var previousStatus = schedule.Status;
            schedule.Status = VisitReturnScheduleStatuses.Cancelled;
            schedule.CancelledAt = nowLocal;
            schedule.CancelledByUserId = null;
            schedule.CancellationReason = systemReason;
            schedule.UpdatedAt = nowLocal;
            schedule.LastStatusChangedAt = nowLocal;
            schedule.Version += 1;

            db.AuditLogs.Add(new AuditLog
            {
                ActorUserId = actorUserId,
                HospitalId = hospitalId,
                Action = CancelledAction,
                EntityType = ScheduleEntityType,
                EntityId = schedule.Id.ToString(CultureInfo.InvariantCulture),
                ChangeData = JsonSerializer.Serialize(
                    new
                    {
                        scheduleCode = schedule.ScheduleCode,
                        visitId,
                        previousStatus,
                        cancelledAt = nowLocal,
                        reason = systemReason,
                        trigger = "VISIT_COMPLETED",
                    },
                    AuditJsonOptions),
                IpAddress = IPAddress.TryParse(ipAddress, out var ip) ? ip : null,
                OccurredAt = DateTime.SpecifyKind(nowUtc, DateTimeKind.Utc),
            });
        }

        return openSchedules.Count;
    }

    public async Task<VisitReturnScheduleTicketDto> GetTicketAsync(
        long actorUserId,
        string idOrCode,
        CancellationToken ct = default)
    {
        var nowUtc = HospitalClock.GetUtcNow(_timeProvider);
        var nowLocal = HospitalClock.GetNow(_timeProvider);
        var access = await EnsureAccessAsync(actorUserId, nowUtc, ct);

        var schedule = await FindScheduleAsync(idOrCode, tracking: false, ct)
            ?? throw new NotFoundException("VisitReturnSchedule", idOrCode);
        EnsureScheduleInActorHospital(schedule, access.HospitalId);

        return await BuildTicketAsync(schedule, nowLocal, copies: 1, access, actorUserId, ct);
    }

    public async Task<VisitReturnScheduleTicketDto> PrintTicketAsync(
        long actorUserId,
        string idOrCode,
        PrintVisitReturnScheduleTicketRequest? request = null,
        string? ipAddress = null,
        CancellationToken ct = default)
    {
        var nowUtc = HospitalClock.GetUtcNow(_timeProvider);
        var nowLocal = HospitalClock.GetNow(_timeProvider);
        var access = await EnsureAccessAsync(actorUserId, nowUtc, ct);

        request ??= new PrintVisitReturnScheduleTicketRequest();
        var copies = request.Copies ?? 1;
        if (copies is < MinCopies or > MaxCopies)
        {
            throw new ValidationException("Số bản in phải từ 1 đến 5.");
        }

        var reason = NormalizeOptionalText(request.Reason, "Lý do in phiếu hẹn", 250);

        var schedule = await FindScheduleAsync(idOrCode, tracking: false, ct)
            ?? throw new NotFoundException("VisitReturnSchedule", idOrCode);
        EnsureScheduleInActorHospital(schedule, access.HospitalId);

        var ticket = await BuildTicketAsync(schedule, nowLocal, copies, access, actorUserId, ct);

        AddAudit(
            actorUserId,
            access.HospitalId,
            PrintTicketAction,
            ScheduleEntityType,
            schedule.Id.ToString(CultureInfo.InvariantCulture),
            nowUtc,
            new
            {
                scheduleCode = schedule.ScheduleCode,
                copies,
                reason,
            },
            ipAddress);

        await _db.SaveChangesAsync(ct);
        return ticket;
    }

    public async Task<VisitReturnScheduleSweepSummary> ProcessDueSchedulesAsync(
        DateTime nowLocal,
        CancellationToken ct = default)
    {
        nowLocal = DateTime.SpecifyKind(nowLocal, DateTimeKind.Unspecified);
        var nowUtc = _timeProvider.GetUtcNow().UtcDateTime;

        // Lọc TRONG query trước Take (#1007): phiếu NO_SHOW chỉ còn việc khi Visit chưa bị
        // đánh dấu chưa hoàn tất và chưa kết thúc; phiếu NO_SHOW đã xử lý xong (hoặc của visit
        // terminal) sẽ chiếm chỗ batch mãi mãi và làm nghẹt sweep nếu không loại ngay trong SQL.
        var schedules = await _db.VisitReturnSchedules
            .AsNoTracking()
            .Where(s =>
                (s.Status == VisitReturnScheduleStatuses.Scheduled ||
                 s.Status == VisitReturnScheduleStatuses.Rescheduled) ||
                (s.Status == VisitReturnScheduleStatuses.NoShow &&
                 _db.Visits.Any(v =>
                     v.Id == s.VisitId &&
                     v.ReturnIncompleteAt == null &&
                     v.Status != "COMPLETED" &&
                     v.Status != "DONE" &&
                     v.Status != "CANCELLED" &&
                     v.Status != "NO_SHOW")))
            .OrderBy(s => s.ScheduledReturnAt)
            .ThenBy(s => s.Id)
            .Take(SweepBatchLimit)
            .ToListAsync(ct);

        if (schedules.Count == 0)
        {
            return new VisitReturnScheduleSweepSummary(0, 0, 0);
        }

        var activeVisitIds = schedules
            .Where(s => VisitReturnScheduleStatuses.IsActive(s.Status))
            .Select(s => s.VisitId)
            .ToHashSet();

        var hospitalIds = schedules.Select(s => s.HospitalId).Distinct().ToList();
        var windowByHospital = await LoadReturnWindowsAsync(hospitalIds, nowUtc, ct);

        var visitIds = schedules.Select(s => s.VisitId).Distinct().ToList();
        var visits = await _db.Visits
            .AsNoTracking()
            .Where(v => visitIds.Contains(v.Id))
            .ToListAsync(ct);
        var visitsById = visits.ToDictionary(v => v.Id);

        var orders = await _db.DiagnosticOrders
            .AsNoTracking()
            .Where(o => o.VisitId.HasValue && visitIds.Contains(o.VisitId.Value))
            .ToListAsync(ct);
        var ordersByVisit = orders
            .Where(o => o.VisitId.HasValue)
            .GroupBy(o => o.VisitId!.Value)
            .ToDictionary(g => g.Key, g => g.ToList());

        var orderIds = orders.Select(o => o.Id).ToList();
        List<DiagnosticResult> results = orderIds.Count == 0
            ? new List<DiagnosticResult>()
            : await _db.DiagnosticResults
                .AsNoTracking()
                .Where(r => r.DiagnosticOrderId.HasValue && orderIds.Contains(r.DiagnosticOrderId.Value))
                .ToListAsync(ct);
        var finalizedAtByOrder = new Dictionary<long, DateTime>();
        foreach (var result in results)
        {
            if (!IsResultFinalized(result) || !result.DiagnosticOrderId.HasValue)
            {
                continue;
            }

            var finalizedAt = result.FinalizedAt ?? nowLocal;
            var orderId = result.DiagnosticOrderId.Value;
            if (!finalizedAtByOrder.TryGetValue(orderId, out var existing) || finalizedAt > existing)
            {
                finalizedAtByOrder[orderId] = finalizedAt;
            }
        }

        var incompleteCandidates = new List<(VisitReturnSchedule Schedule, int WindowDays)>();
        var incompleteVisitOnlyCandidates = new List<(VisitReturnSchedule Schedule, int WindowDays)>();
        var terminalCloseCandidates = new List<(VisitReturnSchedule Schedule, Visit Visit)>();
        var notificationCandidates = new List<PendingNotification>();

        foreach (var schedule in schedules)
        {
            if (!visitsById.TryGetValue(schedule.VisitId, out var visit))
            {
                continue;
            }

            if (IsTerminalVisit(visit))
            {
                // #1007: phiếu còn hiệu lực của visit đã kết thúc phải được đóng (CANCELLED),
                // giữ nguyên phiếu đã ARRIVED/NO_SHOW — đây cũng là cơ chế tự dọn dữ liệu legacy
                // trước khi đường hoàn tất visit tự đóng phiếu trong cùng transaction.
                if (VisitReturnScheduleStatuses.IsActive(schedule.Status))
                {
                    terminalCloseCandidates.Add((schedule, visit));
                }

                continue;
            }

            var windowDays = windowByHospital.GetValueOrDefault(schedule.HospitalId, 7);
            var isDue = VisitReturnScheduleRules.IsIncompleteDue(
                schedule.ScheduledReturnAt,
                nowLocal,
                windowDays);

            if (schedule.Status == VisitReturnScheduleStatuses.NoShow)
            {
                // No-show đã ghi nhận nhưng Visit vẫn phải chuyển diện chưa hoàn tất sau 7 ngày,
                // trừ khi bệnh nhân đã có phiếu hẹn mới đang hiệu lực hoặc Visit đã được đánh dấu.
                if (isDue &&
                    !activeVisitIds.Contains(visit.Id) &&
                    !visit.ReturnIncompleteAt.HasValue)
                {
                    incompleteVisitOnlyCandidates.Add((schedule, windowDays));
                }

                continue;
            }

            if (isDue)
            {
                incompleteCandidates.Add((schedule, windowDays));
                continue;
            }

            var relevantOrderIds = ResolveRelevantOrderIds(schedule, ordersByVisit);
            if (relevantOrderIds.Count == 0)
            {
                continue;
            }

            var allFinalized = relevantOrderIds.All(finalizedAtByOrder.ContainsKey);
            if (allFinalized)
            {
                var lastFinalizedAt = relevantOrderIds.Max(id => finalizedAtByOrder[id]);
                if (lastFinalizedAt < schedule.ExpectedResultAt)
                {
                    notificationCandidates.Add(BuildNotification(
                        schedule,
                        visit,
                        nowLocal,
                        early: true,
                        expectedResultAt: schedule.ExpectedResultAt));
                }

                continue;
            }

            if (nowLocal > schedule.ExpectedResultAt)
            {
                notificationCandidates.Add(BuildNotification(
                    schedule,
                    visit,
                    nowLocal,
                    early: false,
                    expectedResultAt: schedule.ExpectedResultAt));
            }
        }

        var incompleteMarked = 0;
        foreach (var (candidate, windowDays) in incompleteCandidates)
        {
            var marked = await TryMarkIncompleteAsync(candidate, windowDays, nowLocal, nowUtc, ct);
            if (marked)
            {
                incompleteMarked++;
            }
        }

        foreach (var (candidate, windowDays) in incompleteVisitOnlyCandidates)
        {
            var marked = await TryMarkVisitIncompleteOnlyAsync(candidate, windowDays, nowLocal, nowUtc, ct);
            if (marked)
            {
                incompleteMarked++;
            }
        }

        foreach (var (candidate, _) in terminalCloseCandidates)
        {
            await TryCloseScheduleForTerminalVisitAsync(candidate, nowLocal, nowUtc, ct);
        }

        var earlyCount = 0;
        var delayedCount = 0;
        if (notificationCandidates.Count > 0)
        {
            var keys = notificationCandidates.Select(n => n.IdempotencyKey).Distinct().ToList();
            var existingKeys = await _db.Notifications
                .AsNoTracking()
                .Where(n => n.IdempotencyKey != null && keys.Contains(n.IdempotencyKey))
                .Select(n => n.IdempotencyKey!)
                .ToListAsync(ct);
            var existingSet = new HashSet<string>(existingKeys, StringComparer.Ordinal);

            foreach (var candidate in notificationCandidates)
            {
                if (!existingSet.Add(candidate.IdempotencyKey))
                {
                    continue;
                }

                _db.Notifications.Add(candidate.Notification);
                if (candidate.IsEarly)
                {
                    earlyCount++;
                }
                else
                {
                    delayedCount++;
                }
            }

            if (earlyCount + delayedCount > 0)
            {
                await _db.SaveChangesAsync(ct);
            }
        }

        return new VisitReturnScheduleSweepSummary(incompleteMarked, earlyCount, delayedCount);
    }

    /// <summary>
    /// Đóng phiếu SCHEDULED/RESCHEDULED của visit đã kết thúc trong sweep (#1007). Khoá visit
    /// Level 09 trong transaction, đọc lại trạng thái mới nhất (phiếu có thể vừa bị huỷ/arrive),
    /// audit đầy đủ previousStatus. Idempotent: không còn active thì bỏ qua.
    /// </summary>
    private async Task<bool> TryCloseScheduleForTerminalVisitAsync(
        VisitReturnSchedule candidate,
        DateTime nowLocal,
        DateTime nowUtc,
        CancellationToken ct)
    {
        var tx = await _db.BeginTransactionAsync(ct);
        try
        {
            var locked = await _db.TryLockVisitForUpdateAsync(candidate.VisitId, ct);
            if (!locked)
            {
                await tx.RollbackAsync(ct);
                return false;
            }

            var schedule = await _db.VisitReturnSchedules
                .FirstOrDefaultAsync(s => s.Id == candidate.Id, ct);
            if (schedule is null || !VisitReturnScheduleStatuses.IsActive(schedule.Status))
            {
                await tx.RollbackAsync(ct);
                return false;
            }

            var visit = await _db.Visits
                .FirstOrDefaultAsync(v => v.Id == schedule.VisitId, ct);
            if (visit is null || !IsTerminalVisit(visit))
            {
                await tx.RollbackAsync(ct);
                return false;
            }

            const string systemReason =
                "Hệ thống tự đóng phiếu hẹn trả kết quả: lượt khám đã kết thúc, phiếu hẹn không còn hiệu lực.";

            var previousStatus = schedule.Status;
            schedule.Status = VisitReturnScheduleStatuses.Cancelled;
            schedule.CancelledAt = nowLocal;
            schedule.CancelledByUserId = null;
            schedule.CancellationReason = systemReason;
            schedule.UpdatedAt = nowLocal;
            schedule.UpdatedByUserId = null;
            schedule.LastStatusChangedAt = nowLocal;
            schedule.Version += 1;

            AddAudit(
                null,
                schedule.HospitalId,
                CancelledAction,
                ScheduleEntityType,
                schedule.Id.ToString(CultureInfo.InvariantCulture),
                nowUtc,
                new
                {
                    scheduleCode = schedule.ScheduleCode,
                    visitId = visit.Id,
                    previousStatus,
                    cancelledAt = nowLocal,
                    reason = systemReason,
                    visitStatus = visit.Status,
                    trigger = "SWEEP_TERMINAL_VISIT",
                },
                null);

            await _db.SaveChangesAsync(ct);
            await tx.CommitAsync(ct);
            return true;
        }
        catch
        {
            await tx.RollbackAsync(ct);
            throw;
        }
        finally
        {
            await tx.DisposeAsync();
        }
    }

    private async Task<bool> TryMarkIncompleteAsync(
        VisitReturnSchedule candidate,
        int windowDays,
        DateTime nowLocal,
        DateTime nowUtc,
        CancellationToken ct)
    {
        var tx = await _db.BeginTransactionAsync(ct);
        try
        {
            var locked = await _db.TryLockVisitForUpdateAsync(candidate.VisitId, ct);
            if (!locked)
            {
                await tx.RollbackAsync(ct);
                return false;
            }

            var schedule = await _db.VisitReturnSchedules
                .FirstOrDefaultAsync(s => s.Id == candidate.Id, ct);
            if (schedule is null ||
                schedule.Status is not (VisitReturnScheduleStatuses.Scheduled or VisitReturnScheduleStatuses.Rescheduled))
            {
                await tx.RollbackAsync(ct);
                return false;
            }

            var visit = await _db.Visits
                .FirstOrDefaultAsync(v => v.Id == schedule.VisitId, ct);
            if (visit is null || IsTerminalVisit(visit))
            {
                await tx.RollbackAsync(ct);
                return false;
            }

            var deadline = VisitReturnScheduleRules.GetIncompleteDeadline(
                schedule.ScheduledReturnAt,
                windowDays);

            schedule.Status = VisitReturnScheduleStatuses.Incomplete;
            schedule.IncompleteAt = nowLocal;
            schedule.UpdatedAt = nowLocal;
            schedule.UpdatedByUserId = null;
            schedule.LastStatusChangedAt = nowLocal;
            schedule.Version += 1;

            var reason =
                $"Lượt khám chưa hoàn tất: quá {windowDays} ngày kể từ ngày hẹn quay lại " +
                $"{schedule.ScheduledReturnAt.ToString("dd/MM/yyyy HH:mm", CultureInfo.InvariantCulture)} " +
                "mà bệnh nhân không quay lại. Hồ sơ lâm sàng, chẩn đoán và kết quả CLS được giữ nguyên.";

            visit.ReturnIncompleteAt ??= nowLocal;
            visit.ReturnIncompleteReason = reason;

            AddAudit(
                null,
                schedule.HospitalId,
                IncompleteAction,
                VisitEntityType,
                visit.Id.ToString(CultureInfo.InvariantCulture),
                nowUtc,
                new
                {
                    scheduleId = schedule.Id,
                    scheduleCode = schedule.ScheduleCode,
                    scheduledReturnAt = schedule.ScheduledReturnAt,
                    deadline,
                    windowDays,
                    visitStatus = visit.Status,
                    action = "MARK_INCOMPLETE_ONLY",
                },
                null);

            await _db.SaveChangesAsync(ct);
            await tx.CommitAsync(ct);
            return true;
        }
        catch
        {
            await tx.RollbackAsync(ct);
            throw;
        }
        finally
        {
            await tx.DisposeAsync();
        }
    }

    private async Task<bool> TryMarkVisitIncompleteOnlyAsync(
        VisitReturnSchedule candidate,
        int windowDays,
        DateTime nowLocal,
        DateTime nowUtc,
        CancellationToken ct)
    {
        var tx = await _db.BeginTransactionAsync(ct);
        try
        {
            var locked = await _db.TryLockVisitForUpdateAsync(candidate.VisitId, ct);
            if (!locked)
            {
                await tx.RollbackAsync(ct);
                return false;
            }

            var hasActiveSchedule = await _db.VisitReturnSchedules
                .AsNoTracking()
                .AnyAsync(s =>
                    s.VisitId == candidate.VisitId &&
                    (s.Status == VisitReturnScheduleStatuses.Scheduled ||
                     s.Status == VisitReturnScheduleStatuses.Rescheduled), ct);
            var hasArrivedSchedule = await _db.VisitReturnSchedules
                .AsNoTracking()
                .AnyAsync(s =>
                    s.VisitId == candidate.VisitId &&
                    s.Status == VisitReturnScheduleStatuses.Arrived, ct);
            if (hasActiveSchedule || hasArrivedSchedule)
            {
                await tx.RollbackAsync(ct);
                return false;
            }

            var visit = await _db.Visits
                .FirstOrDefaultAsync(v => v.Id == candidate.VisitId, ct);
            if (visit is null || IsTerminalVisit(visit) || visit.ReturnIncompleteAt.HasValue)
            {
                await tx.RollbackAsync(ct);
                return false;
            }

            var deadline = VisitReturnScheduleRules.GetIncompleteDeadline(
                candidate.ScheduledReturnAt,
                windowDays);
            var reason =
                $"Lượt khám chưa hoàn tất: quá {windowDays} ngày kể từ ngày hẹn quay lại " +
                $"{candidate.ScheduledReturnAt.ToString("dd/MM/yyyy HH:mm", CultureInfo.InvariantCulture)} " +
                "mà bệnh nhân không quay lại. Hồ sơ lâm sàng, chẩn đoán và kết quả CLS được giữ nguyên.";

            visit.ReturnIncompleteAt = nowLocal;
            visit.ReturnIncompleteReason = reason;

            AddAudit(
                null,
                candidate.HospitalId,
                IncompleteAction,
                VisitEntityType,
                visit.Id.ToString(CultureInfo.InvariantCulture),
                nowUtc,
                new
                {
                    scheduleId = candidate.Id,
                    scheduleCode = candidate.ScheduleCode,
                    previousScheduleStatus = candidate.Status,
                    scheduledReturnAt = candidate.ScheduledReturnAt,
                    deadline,
                    windowDays,
                    visitStatus = visit.Status,
                    action = "MARK_VISIT_INCOMPLETE_ONLY",
                },
                null);

            await _db.SaveChangesAsync(ct);
            await tx.CommitAsync(ct);
            return true;
        }
        catch
        {
            await tx.RollbackAsync(ct);
            throw;
        }
        finally
        {
            await tx.DisposeAsync();
        }
    }

    private static List<long> ResolveRelevantOrderIds(
        VisitReturnSchedule schedule,
        IReadOnlyDictionary<long, List<DiagnosticOrder>> ordersByVisit)
    {
        if (schedule.DiagnosticOrderId.HasValue)
        {
            return [schedule.DiagnosticOrderId.Value];
        }

        if (!ordersByVisit.TryGetValue(schedule.VisitId, out var orders))
        {
            return [];
        }

        return orders
            .Where(o => AppointmentBookingRules.NormalizeStatusKey(o.Status) != "CANCELLED")
            .Select(o => o.Id)
            .ToList();
    }

    private static bool IsResultFinalized(DiagnosticResult result)
    {
        if (result.FinalizedAt.HasValue)
        {
            return true;
        }

        var status = AppointmentBookingRules.NormalizeStatusKey(result.Status);
        return status is "FINALIZED" or "VERIFIED";
    }

    private sealed record PendingNotification(
        string IdempotencyKey,
        bool IsEarly,
        Notification Notification);

    private static PendingNotification BuildNotification(
        VisitReturnSchedule schedule,
        Visit visit,
        DateTime nowLocal,
        bool early,
        DateTime expectedResultAt)
    {
        var visitCode = string.IsNullOrWhiteSpace(visit.VisitCode)
            ? $"#{visit.Id}"
            : visit.VisitCode.Trim();
        var stamp = expectedResultAt.ToString("yyyyMMddHHmmss", CultureInfo.InvariantCulture);
        var prefix = early ? "visit-result-early" : "visit-result-delayed";
        var key = $"{prefix}:{schedule.Id}:{stamp}";
        var expectedLabel = expectedResultAt.ToString("HH:mm dd/MM/yyyy", CultureInfo.InvariantCulture);

        var subject = early
            ? "Kết quả cận lâm sàng đã có sớm hơn dự kiến"
            : "Kết quả cận lâm sàng chậm hơn dự kiến";
        var body = early
            ? $"Kết quả cận lâm sàng của lượt khám {visitCode} đã có sớm hơn dự kiến (dự kiến {expectedLabel}). Vui lòng đến Quầy Tiếp Đón để được hướng dẫn khám kết luận."
            : $"Kết quả cận lâm sàng của lượt khám {visitCode} dự kiến có lúc {expectedLabel} nhưng hiện chưa hoàn tất. Bệnh viện sẽ thông báo ngay khi có kết quả; vui lòng chờ hoặc liên hệ Quầy Tiếp Đón.";

        return new PendingNotification(
            key,
            early,
            new Notification
            {
                PatientId = visit.PatientId,
                AppointmentId = visit.AppointmentId,
                VisitId = visit.Id,
                Channel = Notification.ChannelInApp,
                NotificationType = early
                    ? Notification.TypeVisitResultEarly
                    : Notification.TypeVisitResultDelayed,
                Subject = subject,
                Body = body,
                Status = Notification.StatusPending,
                RetryCount = 0,
                IdempotencyKey = key,
                ScheduledAt = nowLocal,
                CreatedAt = nowLocal,
            });
    }

    private async Task<Dictionary<long, int>> LoadReturnWindowsAsync(
        IReadOnlyCollection<long> hospitalIds,
        DateTime nowUtc,
        CancellationToken ct)
    {
        var result = new Dictionary<long, int>();
        foreach (var hospitalId in hospitalIds)
        {
            try
            {
                var policy = await CrossDayVisitPolicyReader.LoadAsync(_db, hospitalId, nowUtc, ct);
                result[hospitalId] = policy.ReturnConsultationWindowDays;
            }
            catch (NotSupportedException)
            {
                result[hospitalId] = 7;
            }
        }

        return result;
    }

    private async Task<ActorAccess> EnsureAccessAsync(
        long actorUserId,
        DateTime nowUtc,
        CancellationToken ct)
    {
        await VisitPaymentAccess.RequireActiveUserAsync(_db, actorUserId, _timeProvider, ct);
        var (roleIds, roleCodes) = await VisitPaymentAccess.LoadActorRolesAsync(_db, actorUserId, ct);

        var isDiagnosticStaff = roleCodes.Contains(RoleNames.DiagnosticStaff);
        var isReception = roleCodes.Contains(RoleNames.Reception);
        if (!isDiagnosticStaff && !isReception)
        {
            throw new ForbiddenException(
                "Chỉ nhân viên Cận lâm sàng hoặc Quầy Tiếp Đón được thao tác phiếu hẹn trả kết quả.");
        }

        var permissionCodes = await VisitPaymentAccess.LoadRolePermissionCodesAsync(_db, roleIds, ct);
        if (!permissionCodes.Contains(PermissionCodes.VisitReturnSchedule))
        {
            throw new ForbiddenException(
                "[VISIT_RETURN_SCHEDULE_REQUIRED] Tài khoản chưa được cấp quyền lập/điều phối phiếu hẹn trả kết quả.");
        }

        var staff = await _db.Staff
            .AsNoTracking()
            .FirstOrDefaultAsync(s => s.UserId == actorUserId, ct)
            ?? throw new ForbiddenException("Tài khoản nhân viên chưa được gán hồ sơ nhân sự.");

        if (!string.Equals(staff.Status, "ACTIVE", StringComparison.OrdinalIgnoreCase) ||
            !staff.HospitalId.HasValue ||
            staff.HospitalId.Value <= 0)
        {
            throw new ForbiddenException("Hồ sơ nhân sự chưa hoạt động hoặc chưa được gán cơ sở y tế.");
        }

        var hospital = await _db.Hospitals
            .AsNoTracking()
            .FirstOrDefaultAsync(h => h.Id == staff.HospitalId.Value, ct)
            ?? throw new NotFoundException("Hospital", staff.HospitalId.Value);

        if (hospital.IsActive == false)
        {
            throw new ForbiddenException("Cơ sở y tế của nhân sự hiện đang ngừng hoạt động.");
        }

        return new ActorAccess(staff.Id, hospital.Id, isDiagnosticStaff, isReception);
    }

    private async Task EnsureVisitInActorHospitalAsync(
        Visit visit,
        long actorHospitalId,
        long? diagnosticOrderId,
        CancellationToken ct)
    {
        var hospitalIds = await VisitHospitalResolver.CollectAsync(_db, visit, ct);

        if (diagnosticOrderId.HasValue)
        {
            var orderHospitalId = await _db.DiagnosticOrders
                .AsNoTracking()
                .Where(o => o.Id == diagnosticOrderId.Value && o.ServiceId.HasValue)
                .Join(
                    _db.Services.AsNoTracking(),
                    o => o.ServiceId!.Value,
                    s => s.Id,
                    (_, s) => s.HospitalId)
                .FirstOrDefaultAsync(ct);
            if (orderHospitalId.HasValue)
            {
                hospitalIds.Add(orderHospitalId.Value);
            }
        }

        if (!hospitalIds.Contains(actorHospitalId))
        {
            throw new ForbiddenException("Bạn không có quyền thao tác phiếu hẹn của lượt khám thuộc cơ sở khác.");
        }
    }

    private static void EnsureScheduleInActorHospital(VisitReturnSchedule schedule, long actorHospitalId)
    {
        if (schedule.HospitalId != actorHospitalId)
        {
            throw new ForbiddenException("Bạn không có quyền thao tác phiếu hẹn của cơ sở y tế khác.");
        }
    }

    private static void EnsureVisitNotTerminal(Visit visit)
    {
        if (IsTerminalVisit(visit))
        {
            throw new ConflictException(
                "Lượt khám đã ở trạng thái kết thúc, không thể lập/điều phối phiếu hẹn trả kết quả.");
        }
    }

    private static bool IsTerminalVisit(Visit visit) =>
        TerminalVisitStatuses.Contains(AppointmentBookingRules.NormalizeStatusKey(visit.Status));

    private async Task<VisitReturnSchedule?> FindScheduleAsync(
        string? idOrCode,
        bool tracking,
        CancellationToken ct)
    {
        if (string.IsNullOrWhiteSpace(idOrCode))
        {
            throw new ValidationException("Mã phiếu hẹn không hợp lệ.");
        }

        var trimmed = idOrCode.Trim();
        if (trimmed.StartsWith('#'))
        {
            trimmed = trimmed[1..].Trim();
        }

        if (trimmed.Length == 0 || trimmed.Length > MaxIdentifierLength)
        {
            throw new ValidationException("Mã phiếu hẹn không hợp lệ.");
        }

        IQueryable<VisitReturnSchedule> query = tracking
            ? _db.VisitReturnSchedules
            : _db.VisitReturnSchedules.AsNoTracking();

        if (trimmed.All(char.IsAsciiDigit))
        {
            if (!long.TryParse(trimmed, NumberStyles.None, CultureInfo.InvariantCulture, out var id) || id <= 0)
            {
                throw new ValidationException("Mã phiếu hẹn không hợp lệ.");
            }

            return await query.FirstOrDefaultAsync(s => s.Id == id, ct);
        }

        var code = trimmed.ToUpperInvariant();
        return await query.FirstOrDefaultAsync(s => s.ScheduleCode.ToUpper() == code, ct);
    }

    private async Task<VisitReturnScheduleDto> BuildDtoByIdAsync(
        long scheduleId,
        DateTime nowLocal,
        CancellationToken ct)
    {
        var schedule = await _db.VisitReturnSchedules
            .AsNoTracking()
            .FirstOrDefaultAsync(s => s.Id == scheduleId, ct)
            ?? throw new NotFoundException("VisitReturnSchedule", scheduleId);

        return await BuildDtoAsync(schedule, nowLocal, ct);
    }

    private async Task<VisitReturnScheduleDto> BuildDtoAsync(
        VisitReturnSchedule schedule,
        DateTime nowLocal,
        CancellationToken ct)
    {
        var context = await LoadDtoContextAsync([schedule], _timeProvider.GetUtcNow().UtcDateTime, ct);
        return MapDto(schedule, context, nowLocal);
    }

    private async Task<DtoContext> LoadDtoContextAsync(
        IReadOnlyList<VisitReturnSchedule> schedules,
        DateTime nowUtc,
        CancellationToken ct)
    {
        var visitIds = schedules.Select(s => s.VisitId).Distinct().ToList();
        List<Visit> visits = visitIds.Count == 0
            ? new List<Visit>()
            : await _db.Visits.AsNoTracking()
                .Where(v => visitIds.Contains(v.Id))
                .ToListAsync(ct);
        var visitsById = visits.ToDictionary(v => v.Id);

        var patientIds = visits
            .Where(v => v.PatientId.HasValue)
            .Select(v => v.PatientId!.Value)
            .Distinct()
            .ToList();
        List<Patient> patients = patientIds.Count == 0
            ? new List<Patient>()
            : await _db.Patients.AsNoTracking()
                .Where(p => patientIds.Contains(p.Id))
                .ToListAsync(ct);
        var patientsById = patients.ToDictionary(p => p.Id);

        var orderIds = schedules
            .Where(s => s.DiagnosticOrderId.HasValue)
            .Select(s => s.DiagnosticOrderId!.Value)
            .Distinct()
            .ToList();
        List<DiagnosticOrder> orders = orderIds.Count == 0
            ? new List<DiagnosticOrder>()
            : await _db.DiagnosticOrders.AsNoTracking()
                .Where(o => orderIds.Contains(o.Id))
                .ToListAsync(ct);
        var ordersById = orders.ToDictionary(o => o.Id);

        var creatorUserIds = schedules
            .Where(s => s.CreatedByUserId.HasValue)
            .Select(s => s.CreatedByUserId!.Value)
            .Distinct()
            .ToList();
        List<Staff> creators = creatorUserIds.Count == 0
            ? new List<Staff>()
            : await _db.Staff.AsNoTracking()
                .Where(s => s.UserId.HasValue && creatorUserIds.Contains(s.UserId.Value))
                .ToListAsync(ct);
        var creatorsByUserId = creators
            .Where(s => s.UserId.HasValue)
            .GroupBy(s => s.UserId!.Value)
            .ToDictionary(g => g.Key, g => g.First());

        var hospitalIds = schedules.Select(s => s.HospitalId).Distinct().ToList();
        var windowByHospital = await LoadReturnWindowsAsync(hospitalIds, nowUtc, ct);

        // Giữ chỗ hàng quay lại (migration 068): nạp lượt RETURN_CONSULTATION đang hoạt động của các visit
        // để phiếu hẹn hiển thị giờ dự kiến được gọi + mốc hết ân hạn giữ chỗ.
        var nowLocal = HospitalClock.GetNow(_timeProvider);
        var todayLocal = DateOnly.FromDateTime(nowLocal);
        var estimateDurationMinutes = MedFlow.Application.Services.Policies.QueuePolicyKeys.DefaultExpectedDurationMinutes;
        var activeReturnsByVisitId = new Dictionary<long, QueueEntry>();
        var aheadCountByQueueEntryId = new Dictionary<long, int>();

        if (visitIds.Count > 0)
        {
            List<QueueEntry> todayEntries;
            try
            {
                todayEntries = await _db.QueueEntries.AsNoTracking()
                    .Where(q =>
                        q.QueueDate == todayLocal &&
                        q.QueueType != null &&
                        q.QueueType.ToUpper() == "RETURN_CONSULTATION" &&
                        q.VisitId.HasValue &&
                        visitIds.Contains(q.VisitId.Value) &&
                        q.Status != null &&
                        (q.Status.ToUpper() == "WAITING" || q.Status.ToUpper() == "READY" ||
                         q.Status.ToUpper() == "CALLED" || q.Status.ToUpper() == "IN_PROGRESS"))
                    .ToListAsync(ct);
            }
            catch (NotSupportedException)
            {
                todayEntries = [];
            }

            foreach (var entry in todayEntries.OrderByDescending(e => e.Id))
            {
                if (entry.VisitId.HasValue && !activeReturnsByVisitId.ContainsKey(entry.VisitId.Value))
                {
                    activeReturnsByVisitId[entry.VisitId.Value] = entry;
                }
            }

            var firstHospitalId = hospitalIds.Count > 0 ? hospitalIds[0] : 0;
            if (firstHospitalId > 0)
            {
                try
                {
                    var orderingPolicies = await MedFlow.Application.Services.Visits.Queueing.QueueOrderingPolicyLoader.LoadAsync(
                        _db, firstHospitalId, nowUtc, ct);
                    estimateDurationMinutes = orderingPolicies.ForServicePoint(null).ExpectedDurationMinutes
                        ?? estimateDurationMinutes;
                }
                catch (NotSupportedException)
                {
                    // Giữ mặc định.
                }
            }

            // Ước tính số lượt phía trước tại cùng điểm phục vụ: cùng ngày, còn hoạt động, FIFO theo ReadyAt.
            var spIds = activeReturnsByVisitId.Values
                .Select(e => e.CurrentServicePointId ?? e.ServicePointId)
                .Where(id => id.HasValue)
                .Select(id => id!.Value)
                .Distinct()
                .ToList();
            if (spIds.Count > 0)
            {
                List<QueueEntry> spEntries;
                try
                {
                    spEntries = await _db.QueueEntries.AsNoTracking()
                        .Where(q =>
                            q.QueueDate == todayLocal &&
                            !q.CompletedAt.HasValue &&
                            q.Status != null &&
                            (q.Status.ToUpper() == "WAITING" || q.Status.ToUpper() == "READY" ||
                             q.Status.ToUpper() == "CALLED" || q.Status.ToUpper() == "IN_PROGRESS") &&
                            spIds.Contains(q.CurrentServicePointId ?? q.ServicePointId ?? -1))
                        .ToListAsync(ct);
                }
                catch (NotSupportedException)
                {
                    spEntries = [];
                }

                foreach (var entry in activeReturnsByVisitId.Values)
                {
                    var spId = entry.CurrentServicePointId ?? entry.ServicePointId ?? 0;
                    var selfTime = entry.ReadyAt ?? entry.ArrivedAt ?? DateTime.MaxValue;
                    var ahead = spEntries.Count(other =>
                        other.Id != entry.Id &&
                        (other.CurrentServicePointId ?? other.ServicePointId ?? 0) == spId &&
                        (other.Status?.Trim().ToUpperInvariant() is "CALLED" or "IN_PROGRESS" ||
                         (other.ReadyAt ?? other.ArrivedAt ?? DateTime.MaxValue) < selfTime));
                    aheadCountByQueueEntryId[entry.Id] = ahead;
                }
            }
        }

        return new DtoContext(
            visitsById,
            patientsById,
            ordersById,
            creatorsByUserId,
            windowByHospital,
            activeReturnsByVisitId,
            aheadCountByQueueEntryId,
            estimateDurationMinutes,
            nowLocal);
    }

    private static VisitReturnScheduleDto MapDto(
        VisitReturnSchedule schedule,
        DtoContext context,
        DateTime nowLocal)
    {
        context.VisitsById.TryGetValue(schedule.VisitId, out var visit);
        Patient? patient = null;
        if (visit?.PatientId is long patientId)
        {
            context.PatientsById.TryGetValue(patientId, out patient);
        }

        context.OrdersById.TryGetValue(schedule.DiagnosticOrderId ?? 0, out var order);
        context.CreatorsByUserId.TryGetValue(schedule.CreatedByUserId ?? 0, out var creator);

        var windowDays = context.WindowByHospital.GetValueOrDefault(schedule.HospitalId, 7);
        var deadline = VisitReturnScheduleRules.GetIncompleteDeadline(
            schedule.ScheduledReturnAt,
            windowDays);

        // Giữ chỗ hàng quay lại (migration 068): phiếu hẹn phản ánh lượt quay lại đang hoạt động (nếu đã cấp).
        string? estimatedCallAt = null;
        string? holdExpiresAt = null;
        if (context.ActiveReturnEntriesByVisitId is not null &&
            context.ActiveReturnEntriesByVisitId.TryGetValue(schedule.VisitId, out var returnEntry))
        {
            holdExpiresAt = MedFlow.Application.Services.Visits.Queueing.QueueHoldClock.ToIso8601(returnEntry.HoldExpiresAt);

            var entryStatus = returnEntry.Status?.Trim().ToUpperInvariant();
            if (entryStatus is "WAITING" or "READY" &&
                context.EstimateNowLocal != default &&
                context.ReturnAheadCountsByQueueEntryId is not null &&
                context.ReturnAheadCountsByQueueEntryId.TryGetValue(returnEntry.Id, out var aheadCount))
            {
                estimatedCallAt = MedFlow.Application.Services.Visits.Queueing.QueueHoldClock.ToIso8601(
                    context.EstimateNowLocal.AddMinutes(aheadCount * context.EstimateDurationMinutes));
            }
        }

        return new VisitReturnScheduleDto(
            Id: schedule.Id,
            ScheduleCode: schedule.ScheduleCode,
            HospitalId: schedule.HospitalId,
            VisitId: schedule.VisitId,
            VisitCode: visit?.VisitCode,
            PatientId: visit?.PatientId,
            PatientCode: patient?.PatientCode,
            PatientName: patient?.FullName,
            DiagnosticOrderId: schedule.DiagnosticOrderId,
            DiagnosticOrderCode: order?.OrderCode,
            ExpectedResultAt: schedule.ExpectedResultAt,
            ScheduledReturnAt: schedule.ScheduledReturnAt,
            Status: schedule.Status,
            StatusLabel: ResolveStatusLabel(schedule.Status),
            Instructions: schedule.Instructions,
            Note: schedule.Note,
            ArrivedAt: schedule.ArrivedAt,
            NoShowAt: schedule.NoShowAt,
            IncompleteAt: schedule.IncompleteAt,
            CancelledAt: schedule.CancelledAt,
            CancellationReason: schedule.CancellationReason,
            RescheduleCount: schedule.RescheduleCount,
            CreatedAt: schedule.CreatedAt,
            CreatedByUserId: schedule.CreatedByUserId,
            CreatedByStaffName: creator?.FullName,
            LastStatusChangedAt: schedule.LastStatusChangedAt,
            Version: schedule.Version,
            IncompleteDeadline: deadline,
            IsIncompleteDue: nowLocal > deadline,
            EstimatedCallAt: estimatedCallAt,
            HoldExpiresAt: holdExpiresAt);
    }

    private async Task<VisitReturnScheduleTicketDto> BuildTicketAsync(
        VisitReturnSchedule schedule,
        DateTime nowLocal,
        int copies,
        ActorAccess access,
        long actorUserId,
        CancellationToken ct)
    {
        var visit = await _db.Visits.AsNoTracking()
            .FirstOrDefaultAsync(v => v.Id == schedule.VisitId, ct)
            ?? throw new NotFoundException("Visit", schedule.VisitId);

        Patient? patient = null;
        if (visit.PatientId is long patientId)
        {
            patient = await _db.Patients.AsNoTracking()
                .FirstOrDefaultAsync(p => p.Id == patientId, ct);
        }

        var hospital = await _db.Hospitals.AsNoTracking()
            .FirstOrDefaultAsync(h => h.Id == access.HospitalId, ct)
            ?? throw new NotFoundException("Hospital", access.HospitalId);

        Department? department = null;
        if (visit.ExaminationRoomId.HasValue)
        {
            var room = await _db.HospitalRooms.AsNoTracking()
                .Include(r => r.Department)
                .FirstOrDefaultAsync(r => r.Id == visit.ExaminationRoomId.Value, ct);
            department = room?.Department;
        }

        Doctor? doctor = null;
        if (visit.AssignedDoctorId.HasValue)
        {
            doctor = await _db.Doctors.AsNoTracking()
                .Include(d => d.Staff)
                    .ThenInclude(s => s!.Department)
                .FirstOrDefaultAsync(d => d.Id == visit.AssignedDoctorId.Value, ct);
        }

        department ??= doctor?.Staff?.Department;

        var ordersQuery = _db.DiagnosticOrders.AsNoTracking()
            .Where(o => o.VisitId == visit.Id);
        if (schedule.DiagnosticOrderId.HasValue)
        {
            ordersQuery = ordersQuery.Where(o => o.Id == schedule.DiagnosticOrderId.Value);
        }
        else
        {
            ordersQuery = ordersQuery.Where(o =>
                o.Status == null || o.Status.ToUpper() != "CANCELLED");
        }

        var orders = await ordersQuery.OrderBy(o => o.Id).ToListAsync(ct);
        var serviceIds = orders
            .Where(o => o.ServiceId.HasValue)
            .Select(o => o.ServiceId!.Value)
            .Distinct()
            .ToList();
        List<Service> services = serviceIds.Count == 0
            ? new List<Service>()
            : await _db.Services.AsNoTracking()
                .Where(s => serviceIds.Contains(s.Id))
                .ToListAsync(ct);
        var serviceNamesById = services.ToDictionary(s => s.Id, s => s.Name);

        Staff? creator = null;
        if (schedule.CreatedByUserId.HasValue)
        {
            creator = await _db.Staff.AsNoTracking()
                .FirstOrDefaultAsync(s => s.UserId == schedule.CreatedByUserId.Value, ct);
        }

        var windowDays = (await LoadReturnWindowsAsync([access.HospitalId], _timeProvider.GetUtcNow().UtcDateTime, ct))
            .GetValueOrDefault(access.HospitalId, 7);
        var deadline = VisitReturnScheduleRules.GetIncompleteDeadline(
            schedule.ScheduledReturnAt,
            windowDays);

        var scanCode = await ScanCodeIssuer.GetOrCreateAsync(
            _db,
            _scanCodeGenerator,
            ScanCodeTargetTypes.ReturnSchedule,
            schedule.Id,
            access.HospitalId,
            actorUserId,
            nowLocal,
            ct);

        return new VisitReturnScheduleTicketDto(
            TicketTitle: "PHIẾU HẸN TRẢ KẾT QUẢ CẬN LÂM SÀNG",
            ScheduleCode: schedule.ScheduleCode,
            VisitCode: visit.VisitCode,
            HospitalName: hospital.Name,
            HospitalAddress: hospital.Address,
            DepartmentName: department?.Name,
            PatientCode: patient?.PatientCode ?? string.Empty,
            PatientFullName: patient?.FullName ?? string.Empty,
            DateOfBirth: patient?.DateOfBirth,
            Gender: patient?.Gender,
            Phone: patient?.Phone,
            DoctorName: doctor?.Staff?.FullName,
            DoctorTitle: doctor?.ProfessionalTitle,
            OrderCodes: orders
                .Where(o => !string.IsNullOrWhiteSpace(o.OrderCode))
                .Select(o => o.OrderCode!.Trim())
                .ToList(),
            ServiceNames: orders
                .Where(o => o.ServiceId.HasValue && serviceNamesById.ContainsKey(o.ServiceId.Value))
                .Select(o => serviceNamesById[o.ServiceId!.Value])
                .Distinct(StringComparer.OrdinalIgnoreCase)
                .ToList(),
            ExpectedResultAt: schedule.ExpectedResultAt,
            ScheduledReturnAt: schedule.ScheduledReturnAt,
            IncompleteDeadline: deadline,
            Status: schedule.Status,
            StatusLabel: ResolveStatusLabel(schedule.Status),
            Instructions: schedule.Instructions,
            Note: schedule.Note,
            ReturnLocation: "Quầy Tiếp Đón",
            CreatedByStaffName: creator?.FullName,
            CreatedAt: schedule.CreatedAt,
            PrintedAt: nowLocal,
            Copies: copies,
            ScanCode: scanCode.Code,
            ScanUrl: $"{_publicBaseUrl}/s/{scanCode.Code}");
    }

    private void AddAudit(
        long? actorUserId,
        long hospitalId,
        string action,
        string entityType,
        string? entityId,
        DateTime nowUtc,
        object changeData,
        string? ipAddress)
    {
        _db.AuditLogs.Add(new AuditLog
        {
            ActorUserId = actorUserId,
            HospitalId = hospitalId,
            Action = action,
            EntityType = entityType,
            EntityId = entityId,
            ChangeData = JsonSerializer.Serialize(changeData, AuditJsonOptions),
            IpAddress = IPAddress.TryParse(ipAddress, out var ip) ? ip : null,
            OccurredAt = DateTime.SpecifyKind(nowUtc, DateTimeKind.Utc),
        });
    }

    private static string BuildScheduleCode(DateTime nowLocal)
        => ($"RTS-{nowLocal:yyyyMMddHHmmss}-{Guid.NewGuid():N}")[..27].ToUpperInvariant();

    private static string ResolveStatusLabel(string? status)
        => VisitReturnScheduleStatuses.GetLabel(status);

    private static DateTime NormalizeHospitalLocal(DateTime value)
        => value.Kind == DateTimeKind.Utc
            ? HospitalClock.ConvertUtcToHospitalLocal(value)
            : DateTime.SpecifyKind(value, DateTimeKind.Unspecified);

    private static long ParsePositiveId(string? raw, string fieldLabel)
    {
        if (string.IsNullOrWhiteSpace(raw) ||
            !long.TryParse(raw.Trim(), NumberStyles.None, CultureInfo.InvariantCulture, out var id) ||
            id <= 0)
        {
            throw new ValidationException($"{fieldLabel} không hợp lệ.");
        }

        return id;
    }

    private static string? NormalizeOptionalText(string? raw, string fieldLabel, int maxLength = MaxTextLength)
    {
        if (string.IsNullOrWhiteSpace(raw))
        {
            return null;
        }

        var trimmed = raw.Trim();
        if (trimmed.Length > maxLength)
        {
            throw new ValidationException($"{fieldLabel} tối đa {maxLength} ký tự.");
        }

        return trimmed;
    }

    private sealed record ActorAccess(
        long StaffId,
        long HospitalId,
        bool IsDiagnosticStaff,
        bool IsReception);

    private sealed record DtoContext(
        IReadOnlyDictionary<long, Visit> VisitsById,
        IReadOnlyDictionary<long, Patient> PatientsById,
        IReadOnlyDictionary<long, DiagnosticOrder> OrdersById,
        IReadOnlyDictionary<long, Staff> CreatorsByUserId,
        IReadOnlyDictionary<long, int> WindowByHospital,
        IReadOnlyDictionary<long, QueueEntry>? ActiveReturnEntriesByVisitId = null,
        IReadOnlyDictionary<long, int>? ReturnAheadCountsByQueueEntryId = null,
        int EstimateDurationMinutes = 20,
        DateTime EstimateNowLocal = default);
}
