using MedFlow.Application.Common.Time;
using MedFlow.Application.DTOs.Kpi;
using MedFlow.Domain.Constants;
using MedFlow.Domain.Entities;
using MedFlow.Domain.Exceptions;
using Microsoft.EntityFrameworkCore;

namespace MedFlow.Application.Services.Kpi;

public sealed partial class KpiDashboardService
{
    public async Task<DoctorKpiDashboardResponseDto> GetDoctorKpisAsync(
        long actorUserId,
        GetKpiDashboardRequest request,
        CancellationToken ct = default)
    {
        request ??= new GetKpiDashboardRequest();

        var nowUtc = HospitalClock.GetUtcNow(_timeProvider);
        var nowLocal = HospitalClock.GetNow(_timeProvider);
        var today = DateOnly.FromDateTime(nowLocal);
        var range = KpiMetrics.ResolveRange(request.Period, request.Date, today);

        var actor = await EnsureHospitalActorAsync(
            actorUserId,
            allowedRoles: [RoleNames.Doctor],
            allowedPermissions: DoctorDashboardPermissions,
            roleDeniedMessage: "Người dùng không có quyền truy cập KPI Bác sĩ.",
            permissionDeniedMessage: "Tài khoản bác sĩ chưa được cấp quyền truy cập KPI lâm sàng.",
            ct: ct);

        var doctor = await _db.Doctors
            .AsNoTracking()
            .FirstOrDefaultAsync(candidate => candidate.StaffId == actor.Staff.Id, ct)
            ?? throw new ForbiddenException("Tài khoản chưa được liên kết với hồ sơ bác sĩ lâm sàng.");

        if (!doctor.IsActive)
        {
            throw new ForbiddenException("Hồ sơ hành nghề của bác sĩ hiện đang tạm ngừng hoạt động.");
        }

        if (doctor.HospitalId.HasValue && doctor.HospitalId.Value != actor.Hospital.Id)
        {
            throw new ForbiddenException("Hồ sơ bác sĩ không thuộc cùng cơ sở y tế với hồ sơ nhân sự.");
        }

        var data = await LoadKpiDataAsync(
            hospitalId: actor.Hospital.Id,
            range: range,
            doctorId: doctor.Id,
            includePayments: false,
            includeDiagnosticOrders: true,
            ct: ct);

        var snapshot = await GetDoctorSnapshotCountsAsync(doctor.Id, today, ct);

        var periodVisits = data.Visits;
        var assignedVisits = periodVisits
            .Where(visit =>
                visit.AssignedDoctorId == doctor.Id &&
                KpiMetrics.IsValidVisit(visit) &&
                KpiMetrics.IsInLocalRange(visit.CheckedInAt, range))
            .ToList();

        var assignedPatients = assignedVisits
            .Where(visit => visit.PatientId.HasValue)
            .Select(visit => visit.PatientId!.Value)
            .Distinct()
            .Count();

        var completedVisits = periodVisits.Count(visit =>
            KpiMetrics.IsCompletedVisit(visit) &&
            KpiMetrics.IsInLocalRange(visit.CompletedAt, range));

        var assignedVisitIds = assignedVisits.Select(visit => visit.Id).ToHashSet();
        var diagnosticVisitIds = data.DiagnosticOrders
            .Where(order =>
                order.VisitId.HasValue &&
                assignedVisitIds.Contains(order.VisitId.Value) &&
                IsActiveDiagnosticOrder(order))
            .Select(order => order.VisitId!.Value)
            .Distinct()
            .ToHashSet();

        var periodVisitIds = periodVisits.Select(visit => visit.Id).ToHashSet();
        var examQueueEntries = data.QueueEntries
            .Where(entry =>
                entry.VisitId.HasValue &&
                periodVisitIds.Contains(entry.VisitId.Value) &&
                KpiMetrics.IsExamQueueEntry(entry))
            .ToList();

        var waitSamples = new List<double>();
        foreach (var entry in examQueueEntries)
        {
            var arrivedAt = KpiMetrics.EnsureLocal(entry.ArrivedAt);
            var endAt = KpiMetrics.EnsureLocal(entry.CalledAt ?? entry.StartedAt);

            if (arrivedAt is null ||
                endAt is null ||
                arrivedAt.Value < range.StartLocal ||
                arrivedAt.Value >= range.EndLocalExclusive ||
                endAt.Value < arrivedAt.Value)
            {
                continue;
            }

            waitSamples.Add((endAt.Value - arrivedAt.Value).TotalMinutes);
        }

        var consultationSamples = new List<double>();
        var firstStartedByVisit = new Dictionary<long, DateTime>();

        foreach (var entry in examQueueEntries)
        {
            var startedAt = KpiMetrics.EnsureLocal(entry.StartedAt);
            if (startedAt is null ||
                startedAt.Value < range.StartLocal ||
                startedAt.Value >= range.EndLocalExclusive)
            {
                continue;
            }

            if (entry.VisitId.HasValue &&
                (!firstStartedByVisit.TryGetValue(entry.VisitId.Value, out var first) ||
                 startedAt.Value < first))
            {
                firstStartedByVisit[entry.VisitId.Value] = startedAt.Value;
            }

            var completedAt = KpiMetrics.EnsureLocal(entry.CompletedAt);
            if (completedAt.HasValue && completedAt.Value >= startedAt.Value)
            {
                consultationSamples.Add((completedAt.Value - startedAt.Value).TotalMinutes);
            }
        }

        var visitsByHour = KpiMetrics.BuildHourlyPoints(
            firstStartedByVisit.Values.Select(startedAt => startedAt.Hour));

        var stats = new DoctorKpiStatsDto(
            AssignedPatients: assignedPatients,
            WaitingNow: snapshot.WaitingNow,
            InDiagnosticsNow: snapshot.InDiagnosticsNow,
            AverageConsultationMinutes: KpiMetrics.Average(consultationSamples),
            AverageWaitMinutes: KpiMetrics.Average(waitSamples),
            CompletedInPeriod: completedVisits,
            DiagnosticOrderRatePercent: KpiMetrics.Percent(diagnosticVisitIds.Count, assignedVisits.Count),
            DiagnosticVisitCount: diagnosticVisitIds.Count,
            AssignedVisitCount: assignedVisits.Count,
            VisitsByHour: visitsByHour);

        var doctorCode = string.IsNullOrWhiteSpace(doctor.DoctorCode)
            ? $"DOC-{doctor.Id:D3}"
            : doctor.DoctorCode;

        var doctorName = BuildDoctorName(doctor, actor.Staff.FullName);

        return new DoctorKpiDashboardResponseDto(
            DoctorId: doctor.Id,
            DoctorCode: doctorCode,
            DoctorName: doctorName,
            HospitalId: actor.Hospital.Id,
            HospitalCode: actor.Hospital.HospitalCode,
            HospitalName: actor.Hospital.Name,
            Range: KpiMetrics.BuildRangeDto(range, nowUtc, nowLocal),
            Stats: stats);
    }

    private async Task<(int WaitingNow, int InDiagnosticsNow)> GetDoctorSnapshotCountsAsync(
        long doctorId,
        DateOnly today,
        CancellationToken ct)
    {
        var waitingCandidates = await _db.QueueEntries
            .AsNoTracking()
            .Where(entry =>
                entry.QueueDate == today &&
                entry.VisitId != null &&
                (entry.Status == "WAITING" || entry.Status == "READY"))
            .ToListAsync(ct);

        var waitingVisitIds = waitingCandidates
            .Select(entry => entry.VisitId!.Value)
            .Distinct()
            .ToList();

        var doctorWaitingVisitIds = waitingVisitIds.Count == 0
            ? new HashSet<long>()
            : (await _db.Visits
                .AsNoTracking()
                .Where(visit =>
                    waitingVisitIds.Contains(visit.Id) &&
                    (visit.AssignedDoctorId == doctorId || visit.CompletedByDoctorId == doctorId))
                .Select(visit => visit.Id)
                .ToListAsync(ct))
                .ToHashSet();

        var waitingNow = waitingCandidates
            .Where(entry =>
                entry.VisitId.HasValue &&
                doctorWaitingVisitIds.Contains(entry.VisitId.Value) &&
                KpiMetrics.IsExamQueueEntry(entry))
            .Select(entry => entry.Id)
            .Distinct()
            .Count();

        var awaitingVisits = await _db.Visits
            .AsNoTracking()
            .Where(visit =>
                (visit.AssignedDoctorId == doctorId || visit.CompletedByDoctorId == doctorId) &&
                (visit.Status == "AWAITING_DIAGNOSTIC" || visit.Status == "AWAITING_RESULTS"))
            .Select(visit => visit.Id)
            .ToListAsync(ct);

        var activeDiagnosticQueueEntries = await _db.QueueEntries
            .AsNoTracking()
            .Where(entry =>
                entry.QueueDate == today &&
                entry.VisitId != null &&
                entry.QueueType == "DIAGNOSTIC" &&
                entry.Status != "COMPLETED" &&
                entry.Status != "CANCELLED" &&
                entry.CompletedAt == null)
            .ToListAsync(ct);

        var diagnosticQueueVisitIds = activeDiagnosticQueueEntries
            .Select(entry => entry.VisitId!.Value)
            .Distinct()
            .ToList();

        var doctorDiagnosticQueueVisitIds = diagnosticQueueVisitIds.Count == 0
            ? new HashSet<long>()
            : (await _db.Visits
                .AsNoTracking()
                .Where(visit =>
                    diagnosticQueueVisitIds.Contains(visit.Id) &&
                    (visit.AssignedDoctorId == doctorId || visit.CompletedByDoctorId == doctorId) &&
                    visit.Status != "COMPLETED" &&
                    visit.Status != "DONE" &&
                    visit.Status != "CANCELLED" &&
                    visit.Status != "NO_SHOW")
                .Select(visit => visit.Id)
                .ToListAsync(ct))
                .ToHashSet();

        var inDiagnosticsNow = awaitingVisits
            .Concat(doctorDiagnosticQueueVisitIds)
            .Distinct()
            .Count();

        return (waitingNow, inDiagnosticsNow);
    }

    private static bool IsActiveDiagnosticOrder(DiagnosticOrder order)
    {
        var status = KpiMetrics.NormalizeStatus(order.Status);
        if (status == "CANCELLED")
        {
            return false;
        }

        return !string.Equals(order.SelectionStatus, "DECLINED", StringComparison.OrdinalIgnoreCase);
    }

    private static string BuildDoctorName(Doctor doctor, string fullName)
    {
        var name = string.IsNullOrWhiteSpace(fullName) ? $"Bác sĩ #{doctor.Id}" : fullName.Trim();
        var title = doctor.ProfessionalTitle?.Trim();

        if (string.IsNullOrWhiteSpace(title) ||
            name.StartsWith(title, StringComparison.OrdinalIgnoreCase))
        {
            return name;
        }

        return $"{title} {name}";
    }
}
