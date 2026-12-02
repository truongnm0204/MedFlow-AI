using MedFlow.Application.Interfaces.Persistence;
using MedFlow.Domain.Exceptions;
using Microsoft.EntityFrameworkCore;

namespace MedFlow.Application.Services.Diagnostic;

/// <summary>
/// QD5: a patient must not be called/started at a point while already in direct
/// service at a different point on another visit of the same patient.
/// Same-visit consultation nuance is handled by the existing per-visit guards.
/// </summary>
internal static class DiagnosticPatientConcurrencyGuard
{
    public const string BusyAtAnotherPointMessage =
        "[PATIENT_BUSY_AT_ANOTHER_POINT] Bệnh nhân đang trong quá trình khám hoặc thực hiện kỹ thuật cận lâm sàng tại một điểm phục vụ khác, không thể bắt đầu đồng thời tại hai nơi.";

    public static async Task EnsureNotServingAtAnotherPointAsync(
        IApplicationDbContext db,
        long patientId,
        long targetVisitId,
        long? targetAppointmentId,
        long excludeQueueEntryId,
        long? targetServicePointId,
        CancellationToken ct = default)
    {
        if (patientId <= 0)
        {
            return;
        }

        var patientVisitIds = await db.Visits.AsNoTracking()
            .Where(v => v.PatientId == patientId)
            .Select(v => v.Id)
            .ToListAsync(ct);
        if (patientVisitIds.Count == 0)
        {
            return;
        }

        var candidates = await db.QueueEntries.AsNoTracking()
            .Where(q =>
                q.VisitId.HasValue &&
                patientVisitIds.Contains(q.VisitId.Value) &&
                q.Id != excludeQueueEntryId &&
                q.CompletedAt == null &&
                (targetVisitId <= 0 || q.VisitId.Value != targetVisitId) &&
                (!targetAppointmentId.HasValue || q.AppointmentId != targetAppointmentId.Value))
            .Select(q => new
            {
                q.Id,
                q.Status,
                q.CurrentServicePointId,
                q.ServicePointId,
            })
            .ToListAsync(ct);

        foreach (var candidate in candidates)
        {
            var status = candidate.Status?.Trim().ToUpperInvariant();
            if (status is not ("IN_PROGRESS" or "IN_CONSULTATION" or "SERVING"))
            {
                continue;
            }

            var servicePointId = candidate.CurrentServicePointId ?? candidate.ServicePointId;
            if (targetServicePointId.HasValue && servicePointId == targetServicePointId)
            {
                continue;
            }

            throw new ConflictException(BusyAtAnotherPointMessage);
        }
    }
}
