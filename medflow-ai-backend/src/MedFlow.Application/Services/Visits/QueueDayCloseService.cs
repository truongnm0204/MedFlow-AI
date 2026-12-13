using System.Globalization;
using System.Net;
using System.Text.Json;
using MedFlow.Application.Common.Time;
using MedFlow.Application.DTOs.Visits;
using MedFlow.Application.Interfaces.Persistence;
using MedFlow.Application.Interfaces.Services;
using MedFlow.Application.Services.Appointments;
using MedFlow.Application.Services.Payments;
using MedFlow.Domain.Entities;
using Microsoft.EntityFrameworkCore;

namespace MedFlow.Application.Services.Visits;

/// <summary>
/// Job đóng queue entry cuối ngày (#874 / BR-BF02-15, BR-BF05-11: không giữ lượt qua đêm).
/// <para>
/// Chỉ đóng entry CHƯA BẮT ĐẦU (<c>WAITING</c>/<c>READY</c>/<c>CALLED</c>/<c>SKIPPED</c> chưa <c>StartedAt</c>,
/// <c>completed_at IS NULL</c>; #1003 — trước đây CALLED/SKIPPED bị bỏ sót kẹt active vĩnh viễn).
/// <c>IN_PROGRESS</c>/<c>IN_CONSULTATION</c>/<c>SERVING</c>, vé đã <c>StartedAt</c> và mọi trạng thái khác được giữ nguyên.
/// Mỗi entry bị đóng ghi một audit <c>QUEUE_ENTRY_CLOSED_END_OF_DAY</c>.
/// </para>
/// </summary>
public sealed class QueueDayCloseService : IQueueDayCloseService
{
    public const string CloseAction = "QUEUE_ENTRY_CLOSED_END_OF_DAY";
    public const string QueueEntryEntityType = "QUEUE_ENTRY";
    public const string CloseReason =
        "Tự động đóng lượt hàng đợi chưa bắt đầu khi kết thúc ngày phục vụ (BR-BF02-15/BR-BF05-11).";

    private static readonly string[] OpenUnstartedStatuses = ["WAITING", "READY", "CALLED", "SKIPPED"];
    private static readonly string[] InProgressStatuses = ["IN_PROGRESS", "IN_CONSULTATION", "SERVING"];

    private static readonly JsonSerializerOptions AuditJsonOptions = new()
    {
        PropertyNamingPolicy = JsonNamingPolicy.CamelCase,
    };

    private readonly IApplicationDbContext _db;
    private readonly TimeProvider _timeProvider;

    public QueueDayCloseService(
        IApplicationDbContext db,
        TimeProvider? timeProvider = null)
    {
        _db = db;
        _timeProvider = timeProvider ?? TimeProvider.System;
    }

    public async Task<QueueDayCloseSummary> CloseEndOfDayQueueEntriesAsync(
        DateOnly todayLocal,
        bool includeToday,
        DateTime nowLocal,
        CancellationToken ct = default)
    {
        nowLocal = DateTime.SpecifyKind(nowLocal, DateTimeKind.Unspecified);
        var nowUtc = HospitalClock.GetUtcNow(_timeProvider);

        var preserveQuery = _db.QueueEntries
            .AsNoTracking()
            .Where(q =>
                q.QueueDate.HasValue &&
                (q.QueueDate < todayLocal || (includeToday && q.QueueDate == todayLocal)) &&
                q.CompletedAt == null &&
                q.Status != null &&
                InProgressStatuses.Contains(q.Status));

        var preservedInProgress = await preserveQuery.CountAsync(ct);

        var candidateIds = await _db.QueueEntries
            .AsNoTracking()
            .Where(q =>
                q.QueueDate.HasValue &&
                (q.QueueDate < todayLocal || (includeToday && q.QueueDate == todayLocal)) &&
                q.CompletedAt == null &&
                q.Status != null &&
                OpenUnstartedStatuses.Contains(q.Status))
            .OrderBy(q => q.Id)
            .Select(q => q.Id)
            .ToListAsync(ct);

        if (candidateIds.Count == 0)
        {
            return new QueueDayCloseSummary(0, 0, 0, preservedInProgress);
        }

        var hospitalIds = await ResolveHospitalIdsAsync(candidateIds, ct);

        var tx = await _db.BeginTransactionAsync(ct);
        try
        {
            var priorDayClosed = 0;
            var sameDayClosed = 0;

            foreach (var entryId in candidateIds)
            {
                var locked = await _db.TryLockQueueEntryForUpdateAsync(entryId, ct);
                if (!locked)
                {
                    continue;
                }

                // Đọc lại sau khi khoá FOR UPDATE: ca bắt đầu phục vụ (QueueStatusService /
                // DiagnosticServiceExecutionService) khoá cùng hàng trước khi set StartedAt /
                // IN_PROGRESS, nên tới đây trạng thái đã là mới nhất — vé đang phục vụ hoặc đã
                // StartedAt (kể cả CALLED/SKIPPED được start lại) không bao giờ bị đóng nhầm (#1003).
                var entry = await _db.QueueEntries
                    .FirstOrDefaultAsync(q => q.Id == entryId, ct);
                if (entry is null ||
                    entry.CompletedAt.HasValue ||
                    entry.StartedAt.HasValue ||
                    !entry.QueueDate.HasValue ||
                    entry.QueueDate.Value > todayLocal ||
                    (entry.QueueDate.Value == todayLocal && !includeToday) ||
                    entry.Status is not ("WAITING" or "READY" or "CALLED" or "SKIPPED"))
                {
                    continue;
                }

                var previousStatus = entry.Status;
                entry.Status = "DEFERRED";
                entry.PresenceStatus = "LEFT";
                entry.CalledAt = null;
                entry.CompletedAt = nowLocal;
                entry.BlockedReason ??= CloseReason;
                entry.StateVersion = (entry.StateVersion is > 0 ? entry.StateVersion.Value : 1) + 1;

                _db.AuditLogs.Add(new AuditLog
                {
                    ActorUserId = null,
                    HospitalId = hospitalIds.GetValueOrDefault(entry.Id),
                    Action = CloseAction,
                    EntityType = QueueEntryEntityType,
                    EntityId = entry.Id.ToString(CultureInfo.InvariantCulture),
                    ChangeData = JsonSerializer.Serialize(
                        new
                        {
                            previousStatus,
                            queueDate = entry.QueueDate,
                            queueType = entry.QueueType,
                            servicePointId = entry.CurrentServicePointId ?? entry.ServicePointId,
                            visitId = entry.VisitId,
                            closedAt = nowLocal,
                            reason = CloseReason,
                        },
                        AuditJsonOptions),
                    IpAddress = (IPAddress?)null,
                    OccurredAt = DateTime.SpecifyKind(nowUtc, DateTimeKind.Utc),
                });

                if (entry.QueueDate.Value < todayLocal)
                {
                    priorDayClosed++;
                }
                else
                {
                    sameDayClosed++;
                }
            }

            var closedCount = priorDayClosed + sameDayClosed;
            if (closedCount == 0)
            {
                await tx.RollbackAsync(ct);
                return new QueueDayCloseSummary(0, 0, 0, preservedInProgress);
            }

            await _db.SaveChangesAsync(ct);
            await tx.CommitAsync(ct);
            return new QueueDayCloseSummary(closedCount, priorDayClosed, sameDayClosed, preservedInProgress);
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

    private async Task<Dictionary<long, long?>> ResolveHospitalIdsAsync(
        IReadOnlyCollection<long> entryIds,
        CancellationToken ct)
    {
        var entries = await _db.QueueEntries
            .AsNoTracking()
            .Where(q => entryIds.Contains(q.Id))
            .Select(q => new
            {
                q.Id,
                q.VisitId,
                q.ServicePointId,
                q.CurrentServicePointId,
            })
            .ToListAsync(ct);

        var result = new Dictionary<long, long?>();

        var servicePointIds = entries
            .Select(e => e.CurrentServicePointId ?? e.ServicePointId)
            .Where(id => id.HasValue)
            .Select(id => id!.Value)
            .Distinct()
            .ToList();

        var hospitalByServicePoint = new Dictionary<long, long?>();
        var roomByServicePoint = new Dictionary<long, long?>();
        if (servicePointIds.Count > 0)
        {
            var servicePoints = await _db.QueueServicePoints
                .AsNoTracking()
                .Where(sp => servicePointIds.Contains(sp.Id))
                .Select(sp => new { sp.Id, sp.HospitalId, sp.RoomId })
                .ToListAsync(ct);
            foreach (var sp in servicePoints)
            {
                hospitalByServicePoint[sp.Id] = sp.HospitalId;
                roomByServicePoint[sp.Id] = sp.RoomId;
            }
        }

        var roomIds = roomByServicePoint.Values
            .Where(id => id.HasValue)
            .Select(id => id!.Value)
            .Distinct()
            .ToList();
        var hospitalByRoom = roomIds.Count == 0
            ? new Dictionary<long, long?>()
            : await _db.HospitalRooms
                .AsNoTracking()
                .Where(r => roomIds.Contains(r.Id))
                .Select(r => new { r.Id, r.HospitalId })
                .ToDictionaryAsync(r => r.Id, r => r.HospitalId, ct);

        var visitIds = entries
            .Where(e => e.VisitId.HasValue)
            .Select(e => e.VisitId!.Value)
            .Distinct()
            .ToList();
        var hospitalByVisit = new Dictionary<long, long?>();
        if (visitIds.Count > 0)
        {
            var visits = await _db.Visits
                .AsNoTracking()
                .Where(v => visitIds.Contains(v.Id))
                .ToListAsync(ct);
            var collected = await VisitHospitalResolver.CollectManyAsync(_db, visits, ct);
            foreach (var (visitId, ids) in collected)
            {
                hospitalByVisit[visitId] = ids.Count == 1 ? ids.First() : null;
            }
        }

        foreach (var entry in entries)
        {
            long? hospitalId = null;
            var servicePointId = entry.CurrentServicePointId ?? entry.ServicePointId;
            if (servicePointId.HasValue)
            {
                hospitalByServicePoint.TryGetValue(servicePointId.Value, out hospitalId);
                if (!hospitalId.HasValue &&
                    roomByServicePoint.TryGetValue(servicePointId.Value, out var roomId) &&
                    roomId.HasValue)
                {
                    hospitalByRoom.TryGetValue(roomId.Value, out hospitalId);
                }
            }

            if (!hospitalId.HasValue && entry.VisitId.HasValue)
            {
                hospitalByVisit.TryGetValue(entry.VisitId.Value, out hospitalId);
            }

            result[entry.Id] = hospitalId;
        }

        return result;
    }
}
