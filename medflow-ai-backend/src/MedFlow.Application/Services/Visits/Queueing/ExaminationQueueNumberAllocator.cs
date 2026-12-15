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
    /// Updates <see cref="QueueEntry.CurrentServicePointId"/> and, when <see cref="QueueEntry.ServicePointId"/>
    /// transitions from <c>null</c> to a concrete service point (or when <see cref="QueueEntry.QueueNumber"/>
    /// is missing), allocates a fresh queue number for that service point + date.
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
            if (queueEntry.CurrentServicePointId != servicePoint.Id)
            {
                changed = true;
            }

            if (!queueEntry.ServicePointId.HasValue)
            {
                queueEntry.ServicePointId = servicePoint.Id;
                if (ensureQueueNumber)
                {
                    queueEntry.QueueNumber = await AllocateNextAsync(db, servicePoint.Id, queueDate, ct);
                }

                changed = true;
            }

            queueEntry.CurrentServicePointId = servicePoint.Id;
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
