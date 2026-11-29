using MedFlow.Application.Interfaces.Persistence;
using MedFlow.Domain.Constants;
using Microsoft.EntityFrameworkCore;

namespace MedFlow.Application.Services.Visits;

/// <summary>
/// BF-05 Visit Purpose classification. Follow-up intentionally remains a new Visit;
/// the new row links to the patient's latest completed visit for traceability.
/// </summary>
public static class VisitPurposeResolver
{
    public static async Task<(string Purpose, long? FollowUpOfVisitId)> ResolveAsync(
        IApplicationDbContext db,
        string? requestedPurpose,
        long patientId,
        CancellationToken ct)
    {
        var purpose = VisitPurposes.NormalizeOrThrow(requestedPurpose);

        var priorCompletedVisitId = await db.Visits
            .AsNoTracking()
            .Where(v =>
                v.PatientId == patientId &&
                v.Status != null &&
                v.Status.ToUpper() == "COMPLETED")
            .OrderByDescending(v => v.CompletedAt)
            .ThenByDescending(v => v.CheckedInAt)
            .ThenByDescending(v => v.Id)
            .Select(v => (long?)v.Id)
            .FirstOrDefaultAsync(ct);

        purpose ??= priorCompletedVisitId.HasValue
            ? VisitPurposes.FollowUp
            : VisitPurposes.FirstVisit;

        var followUpOfVisitId = purpose == VisitPurposes.FollowUp
            ? priorCompletedVisitId
            : null;

        return (purpose, followUpOfVisitId);
    }
}
