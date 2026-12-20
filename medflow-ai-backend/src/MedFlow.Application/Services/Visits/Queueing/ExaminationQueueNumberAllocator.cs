using MedFlow.Application.Interfaces.Persistence;
using MedFlow.Domain.Entities;
using Microsoft.EntityFrameworkCore;

namespace MedFlow.Application.Services.Visits.Queueing;

/// <summary>
/// Allocates queue numbers safely under <c>uq_queue_entries_service_point_id_queue_date_queue_number</c>
/// when creating a new queue entry or routing an unrouted (<c>ServicePointId == null</c>) entry.
/// </summary>
internal static class ExaminationQueueNumberAllocator
{
    public static async Task<int> AllocateNextAsync(
        IApplicationDbContext db,
        long? servicePointId,
        DateOnly queueDate,
        CancellationToken ct = default)
    {
        var existingMax = servicePointId.HasValue
            ? await db.QueueEntries
                .AsNoTracking()
                .Where(q =>
                    q.QueueDate == queueDate &&
                    (q.ServicePointId == servicePointId.Value ||
                     q.CurrentServicePointId == servicePointId.Value))
                .Select(q => q.QueueNumber)
                .MaxAsync(ct)
            : await db.QueueEntries
                .AsNoTracking()
                .Where(q =>
                    q.QueueDate == queueDate &&
                    q.ServicePointId == null &&
                    q.CurrentServicePointId == null &&
                    (q.QueueType == null ||
                     q.QueueType.ToUpper() == "EXAMINATION" ||
                     q.QueueType.ToUpper() == "RETURN_CONSULTATION"))
                .Select(q => q.QueueNumber)
                .MaxAsync(ct);

        return existingMax is > 0 ? existingMax.Value + 1 : 1;
    }

    /// <summary>
    /// Moves the entry to <paramref name="servicePoint"/> by setting BOTH
    /// <see cref="QueueEntry.ServicePointId"/> and <see cref="QueueEntry.CurrentServicePointId"/> to the
    /// same target — the invariant every other examination/diagnostic routing writer already follows
    /// (compare <c>DiagnosticOrderRoutingService</c>). When the point actually changes (or when
    /// <see cref="QueueEntry.QueueNumber"/> is missing), allocates a fresh queue number for that
    /// service point + date because <c>uq_queue_entries_service_point_id_queue_date_queue_number</c>
    /// is scoped by <c>service_point_id</c>: keeping the origin point's number after moving points
    /// both violates the unique index and double-books the destination sequence.
    /// </summary>
    public static async Task<bool> ApplyServicePointAndEnsureQueueNumberAsync(
        IApplicationDbContext db,
        QueueEntry queueEntry,
        QueueServicePoint? servicePoint,
        DateOnly fallbackDate,
        bool ensureQueueNumber,
        CancellationToken ct = default)
    {
        var changed = false;
        var queueDate = queueEntry.QueueDate ?? fallbackDate;
        if (queueEntry.QueueDate != queueDate)
        {
            queueEntry.QueueDate = queueDate;
        }

        if (servicePoint is not null)
        {
            if (queueEntry.ServicePointId != servicePoint.Id)
            {
                changed = true;
            }

            if (queueEntry.CurrentServicePointId != servicePoint.Id)
            {
                changed = true;
            }

            queueEntry.ServicePointId = servicePoint.Id;
            queueEntry.CurrentServicePointId = servicePoint.Id;

            if (changed && ensureQueueNumber)
            {
                queueEntry.QueueNumber = await AllocateNextAsync(db, servicePoint.Id, queueDate, ct);
            }
        }

        if (ensureQueueNumber && !queueEntry.QueueNumber.HasValue)
        {
            queueEntry.QueueNumber = await AllocateNextAsync(
                db,
                queueEntry.ServicePointId ?? servicePoint?.Id,
                queueDate,
                ct);
            changed = true;
        }

        return changed;
    }
}
