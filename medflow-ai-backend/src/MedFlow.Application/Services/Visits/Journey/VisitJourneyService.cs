using System.Globalization;
using MedFlow.Application.DTOs.Visits;
using MedFlow.Application.Interfaces.Persistence;
using MedFlow.Application.Interfaces.Services;
using MedFlow.Application.Services.Appointments;
using MedFlow.Application.Services.Doctors;
using MedFlow.Application.Services.Payments;
using MedFlow.Application.Services.Services;
using MedFlow.Domain.Constants;
using MedFlow.Domain.Entities;
using Microsoft.EntityFrameworkCore;

namespace MedFlow.Application.Services.Visits.Journey;

/// <summary>
/// Dựng journey hiển thị cho cổng bệnh nhân từ dữ liệu vận hành thật.
/// Một lượt gọi batch cho cả danh sách lịch hẹn: số truy vấn cố định theo bảng, không phụ thuộc số lượt khám.
/// Không sửa visit/diagnostic_orders/queue_entries/visit_charges/payments.
/// </summary>
public sealed partial class VisitJourneyService : IVisitJourneyService
{
    private static readonly HashSet<string> TerminalOrderStatuses = new(StringComparer.OrdinalIgnoreCase)
    {
        "COMPLETED",
        "DONE",
        "FINALIZED",
        "VERIFIED",
        "CANCELLED",
        "SKIPPED_AFTER_PAID",
    };

    private static readonly HashSet<string> InProgressOrderStatuses = new(StringComparer.OrdinalIgnoreCase)
    {
        "IN_PROGRESS",
        "PERFORMED_AWAITING_RESULT",
        "SERVING",
    };

    private static readonly HashSet<string> ActiveQueueStatuses = new(StringComparer.OrdinalIgnoreCase)
    {
        "WAITING",
        "READY",
        "CALLED",
        "IN_PROGRESS",
        "IN_CONSULTATION",
        "SERVING",
    };

    private static readonly HashSet<string> CompletedVisitStatuses = new(StringComparer.OrdinalIgnoreCase)
    {
        "COMPLETED",
        "DONE",
    };

    private readonly IApplicationDbContext _db;
    private readonly TimeProvider _timeProvider;

    public VisitJourneyService(IApplicationDbContext db, TimeProvider timeProvider)
    {
        _db = db;
        _timeProvider = timeProvider;
    }

    public async Task<IReadOnlyDictionary<long, VisitJourneyDto>> GetJourneysAsync(
        IReadOnlyCollection<Visit> visits,
        CancellationToken ct = default)
    {
        if (visits.Count == 0)
            return new Dictionary<long, VisitJourneyDto>();

        var batch = await LoadBatchAsync(visits, ct);
        var nowLocal = GetNowLocal();
        var result = new Dictionary<long, VisitJourneyDto>(visits.Count);
        foreach (var visit in visits)
            result[visit.Id] = Build(visit, batch, nowLocal);

        return result;
    }

    public async Task<VisitJourneyDto?> GetJourneyAsync(
        Visit visit,
        CancellationToken ct = default)
    {
        var journeys = await GetJourneysAsync([visit], ct);
        return journeys.TryGetValue(visit.Id, out var journey) ? journey : null;
    }

    public async Task<VisitTimelineDto> GetTimelineAsync(
        Visit visit,
        CancellationToken ct = default)
    {
        var batch = await LoadBatchAsync([visit], ct, includeTimelineData: true);
        var nowLocal = GetNowLocal();
        var journey = Build(visit, batch, nowLocal);
        return BuildTimeline(visit, journey, batch, nowLocal);
    }

    public async Task<IReadOnlyDictionary<long, VisitUnpaidSummaryDto>> GetUnpaidSummariesAsync(
        IReadOnlyCollection<long> visitIds,
        CancellationToken ct = default)
    {
        var ids = visitIds.Where(id => id > 0).Distinct().ToList();
        if (ids.Count == 0)
            return new Dictionary<long, VisitUnpaidSummaryDto>();

        var charges = await _db.VisitCharges.AsNoTracking()
            .Where(c => c.VisitId != null && ids.Contains(c.VisitId.Value))
            .OrderBy(c => c.Id)
            .ToListAsync(ct);
        var payments = await _db.Payments.AsNoTracking()
            .Where(p => p.VisitId != null && ids.Contains(p.VisitId.Value))
            .OrderByDescending(p => p.Id)
            .ToListAsync(ct);
        var allocations = await _db.PaymentAllocations.AsNoTracking()
            .Where(a => ids.Contains(a.VisitId))
            .OrderByDescending(a => a.Id)
            .ToListAsync(ct);

        var chargesByVisitId = charges
            .Where(c => c.VisitId.HasValue)
            .GroupBy(c => c.VisitId!.Value)
            .ToDictionary(g => g.Key, g => g.ToList());
        var paymentsByVisitId = payments
            .Where(p => p.VisitId.HasValue)
            .GroupBy(p => p.VisitId!.Value)
            .ToDictionary(g => g.Key, g => g.ToList());
        var allocationsByVisitId = allocations
            .GroupBy(a => a.VisitId)
            .ToDictionary(g => g.Key, g => g.ToList());

        var nowLocal = GetNowLocal();
        var result = new Dictionary<long, VisitUnpaidSummaryDto>(ids.Count);
        foreach (var visitId in ids)
        {
            var visitCharges = chargesByVisitId.GetValueOrDefault(visitId) ?? [];
            var visitPayments = paymentsByVisitId.GetValueOrDefault(visitId) ?? [];
            var visitAllocations = allocationsByVisitId.GetValueOrDefault(visitId) ?? [];
            var activeCharges = visitCharges
                .Where(c => VisitBillingReadModel.Normalize(c.Status) == VisitChargeStatuses.Active)
                .ToList();
            var (effectiveAllocations, _) =
                PaymentAllocationLookup.BuildEffectiveAllocations(visitId, visitPayments, visitAllocations);

            decimal unpaidAmount = 0m;
            var unpaidCount = 0;
            foreach (var charge in activeCharges)
            {
                var settlement = VisitBillingReadModel.Resolve(
                    charge,
                    effectiveAllocations,
                    activeCharges,
                    visitPayments,
                    nowLocal);
                if (settlement.Status is VisitJourneyDiagnosticPaymentStatuses.Unpaid or
                    VisitJourneyDiagnosticPaymentStatuses.PaymentPending)
                {
                    unpaidAmount += charge.UnitPrice ?? 0m;
                    unpaidCount++;
                }
            }

            result[visitId] = new VisitUnpaidSummaryDto(unpaidAmount, unpaidCount);
        }

        return result;
    }

    private async Task<JourneyBatch> LoadBatchAsync(
        IReadOnlyCollection<Visit> visits,
        CancellationToken ct,
        bool includeTimelineData = false)
    {
        var visitIds = visits.Select(v => v.Id).Distinct().ToList();

        var queues = await _db.QueueEntries.AsNoTracking()
            .Where(q => q.VisitId != null && visitIds.Contains(q.VisitId.Value))
            .ToListAsync(ct);

        var orders = await _db.DiagnosticOrders.AsNoTracking()
            .Where(o => o.VisitId != null && visitIds.Contains(o.VisitId.Value))
            .OrderBy(o => o.SequenceNo ?? int.MaxValue)
            .ThenBy(o => o.OrderedAt)
            .ThenBy(o => o.Id)
            .ToListAsync(ct);

        var charges = await _db.VisitCharges.AsNoTracking()
            .Where(c => c.VisitId != null && visitIds.Contains(c.VisitId.Value))
            .OrderBy(c => c.Id)
            .ToListAsync(ct);

        var payments = await _db.Payments.AsNoTracking()
            .Where(p => p.VisitId != null && visitIds.Contains(p.VisitId.Value))
            .OrderByDescending(p => p.Id)
            .ToListAsync(ct);

        var allocations = await _db.PaymentAllocations.AsNoTracking()
            .Where(a => visitIds.Contains(a.VisitId))
            .OrderByDescending(a => a.Id)
            .ToListAsync(ct);

        var prescriptions = await _db.Prescriptions.AsNoTracking()
            .Where(p => p.VisitId != null && visitIds.Contains(p.VisitId.Value))
            .OrderBy(p => p.Id)
            .ToListAsync(ct);

        var prescriptionIds = prescriptions.Select(p => p.Id).ToList();
        List<MedicationDispense> dispenses = prescriptionIds.Count == 0
            ? []
            : await _db.MedicationDispenses.AsNoTracking()
                .Where(d => d.PrescriptionId != null && prescriptionIds.Contains(d.PrescriptionId.Value))
                .ToListAsync(ct);

        var appointmentsById = new Dictionary<long, Appointment>();
        var slotsById = new Dictionary<long, ExaminationSlot>();
        var medicalRecordsByVisitId = new Dictionary<long, MedicalRecord>();
        var doctorsById = new Dictionary<long, Doctor>();
        var dateOfBirthByVisitId = new Dictionary<long, DateOnly?>();
        List<VisitReturnSchedule> returnSchedules = [];
        List<QueueEntry> queuePositionCandidates = [];

        // Kết quả CLS cần cho cả journey (PendingResults) lẫn timeline; giữ batch cố định, không N+1.
        var orderIds = orders.Select(o => o.Id).ToList();
        var resultsByOrderId = new Dictionary<long, DiagnosticResult>();
        try
        {
            var results = orderIds.Count == 0
                ? []
                : await _db.DiagnosticResults.AsNoTracking()
                    .Where(r => r.DiagnosticOrderId != null && orderIds.Contains(r.DiagnosticOrderId.Value))
                    .OrderByDescending(r => r.FinalizedAt)
                    .ThenByDescending(r => r.Id)
                    .ToListAsync(ct);
            resultsByOrderId = results
                .Where(r => r.DiagnosticOrderId.HasValue)
                .GroupBy(r => r.DiagnosticOrderId!.Value)
                .ToDictionary(g => g.Key, g => g.First());
        }
        catch (NotSupportedException)
        {
            // Minimal unit-test context without DiagnosticResults DbSet.
        }

        if (includeTimelineData)
        {
            var appointmentIds = visits
                .Where(v => v.AppointmentId.HasValue)
                .Select(v => v.AppointmentId!.Value)
                .Distinct()
                .ToList();
            var appointments = appointmentIds.Count == 0
                ? []
                : await _db.Appointments.AsNoTracking()
                    .Where(a => appointmentIds.Contains(a.Id))
                    .ToListAsync(ct);
            appointmentsById = appointments.ToDictionary(a => a.Id);

            var slotIds = appointments
                .Where(a => a.SlotId.HasValue)
                .Select(a => a.SlotId!.Value)
                .Distinct()
                .ToList();
            var slots = slotIds.Count == 0
                ? []
                : await _db.ExaminationSlots.AsNoTracking()
                    .Where(s => slotIds.Contains(s.Id))
                    .ToListAsync(ct);
            slotsById = slots.ToDictionary(s => s.Id);
        }

        try
        {
            var records = await _db.MedicalRecords.AsNoTracking()
                .Where(r => r.VisitId != null && visitIds.Contains(r.VisitId.Value))
                .ToListAsync(ct);
            medicalRecordsByVisitId = records
                .Where(r => r.VisitId.HasValue)
                .GroupBy(r => r.VisitId!.Value)
                .ToDictionary(g => g.Key, g => g.OrderByDescending(r => r.FinalizedAt).First());
        }
        catch (NotSupportedException)
        {
            // Minimal unit-test context without MedicalRecords DbSet.
        }

        try
        {
            returnSchedules = await _db.VisitReturnSchedules.AsNoTracking()
                .Where(r => visitIds.Contains(r.VisitId))
                .OrderByDescending(r => r.ScheduledReturnAt)
                .ThenByDescending(r => r.Id)
                .ToListAsync(ct);
        }
        catch (NotSupportedException)
        {
            // Minimal unit-test context without VisitReturnSchedules DbSet.
        }

        var followUpDoctorIds = visits
            .Where(v =>
                v.AssignedDoctorId.HasValue &&
                returnSchedules.Any(r => r.VisitId == v.Id))
            .Select(v => v.AssignedDoctorId!.Value)
            .Distinct()
            .ToList();
        if (followUpDoctorIds.Count > 0)
        {
            var doctors = await _db.Doctors.AsNoTracking()
                .Include(d => d.Staff)
                .Where(d => followUpDoctorIds.Contains(d.Id))
                .ToListAsync(ct);
            doctorsById = doctors.ToDictionary(d => d.Id);
        }

        var activeJourneyQueues = visits
            .Select(v => ResolveActiveJourneyQueue(queues.Where(q => q.VisitId == v.Id).ToList()))
            .Where(q => q is not null)
            .Select(q => q!)
            .ToList();
        var queueScopePointIds = activeJourneyQueues
            .Select(ResolveQueueEntryServicePointId)
            .Where(id => id.HasValue)
            .Select(id => id!.Value)
            .Distinct()
            .ToList();
        var queueScopeDates = activeJourneyQueues
            .Where(q => q.QueueDate.HasValue)
            .Select(q => q.QueueDate!.Value)
            .Distinct()
            .ToList();
        if (queueScopePointIds.Count > 0 && queueScopeDates.Count > 0)
        {
            queuePositionCandidates = await _db.QueueEntries.AsNoTracking()
                .Where(q =>
                    q.QueueDate != null &&
                    queueScopeDates.Contains(q.QueueDate.Value) &&
                    ((q.CurrentServicePointId != null && queueScopePointIds.Contains(q.CurrentServicePointId.Value)) ||
                     (q.ServicePointId != null && queueScopePointIds.Contains(q.ServicePointId.Value))))
                .ToListAsync(ct);

            var allQueueVisitIds = visitIds
                .Concat(queuePositionCandidates
                    .Where(q => q.VisitId.HasValue)
                    .Select(q => q.VisitId!.Value))
                .Distinct()
                .ToList();
            var visitPatientRows = await _db.Visits.AsNoTracking()
                .Where(v => allQueueVisitIds.Contains(v.Id))
                .Select(v => new { v.Id, v.PatientId })
                .ToListAsync(ct);
            var patientIds = visitPatientRows
                .Where(row => row.PatientId.HasValue)
                .Select(row => row.PatientId!.Value)
                .Distinct()
                .ToList();
            var dateOfBirthByPatientId = patientIds.Count == 0
                ? new Dictionary<long, DateOnly?>()
                : await _db.Patients.AsNoTracking()
                    .Where(p => patientIds.Contains(p.Id))
                    .ToDictionaryAsync(p => p.Id, p => p.DateOfBirth, ct);
            dateOfBirthByVisitId = visitPatientRows.ToDictionary(
                row => row.Id,
                row => row.PatientId is long patientId
                    ? dateOfBirthByPatientId.GetValueOrDefault(patientId)
                    : null);
        }

        var serviceIds = orders
            .Where(o => o.ServiceId.HasValue)
            .Select(o => o.ServiceId!.Value)
            .Concat(charges.Where(c => c.ServiceId.HasValue).Select(c => c.ServiceId!.Value))
            .Concat(slotsById.Values.Where(s => s.ServiceId.HasValue).Select(s => s.ServiceId!.Value))
            .Distinct()
            .ToList();
        var services = serviceIds.Count == 0
            ? new Dictionary<long, Service>()
            : await _db.Services.AsNoTracking()
                .Where(s => serviceIds.Contains(s.Id))
                .ToDictionaryAsync(s => s.Id, ct);

        var pointIds = orders
            .Where(o => o.AssignedServicePointId.HasValue)
            .Select(o => o.AssignedServicePointId!.Value)
            .Concat(queues
                .SelectMany(q => new long?[] { q.ServicePointId, q.CurrentServicePointId })
                .Where(id => id.HasValue)
                .Select(id => id!.Value))
            .Distinct()
            .ToList();
        var points = pointIds.Count == 0
            ? new Dictionary<long, QueueServicePoint>()
            : await _db.QueueServicePoints.AsNoTracking()
                .Where(p => pointIds.Contains(p.Id))
                .ToDictionaryAsync(p => p.Id, ct);

        var roomIds = visits
            .Where(v => v.ExaminationRoomId.HasValue)
            .Select(v => v.ExaminationRoomId!.Value)
            .Concat(points.Values.Where(p => p.RoomId.HasValue).Select(p => p.RoomId!.Value))
            .Concat(slotsById.Values.Where(s => s.RoomId.HasValue).Select(s => s.RoomId!.Value))
            .Distinct()
            .ToList();
        var rooms = roomIds.Count == 0
            ? new Dictionary<long, HospitalRoom>()
            : await _db.HospitalRooms.AsNoTracking()
                .Where(r => roomIds.Contains(r.Id))
                .ToDictionaryAsync(r => r.Id, ct);

        // PM: medicine money is collected at the pharmacy counter, so the journey needs the
        // facility's PHARMACY service point even before a pharmacy queue entry is created.
        var hospitalIds = visits
            .Select(v => v.ExaminationRoomId)
            .Where(id => id.HasValue)
            .Select(id => rooms.GetValueOrDefault(id!.Value)?.HospitalId)
            .Where(id => id.HasValue)
            .Select(id => id!.Value)
            .Distinct()
            .ToList();

        if (hospitalIds.Count > 0)
        {
            var pharmacyPoints = await _db.QueueServicePoints.AsNoTracking()
                .Where(p => p.HospitalId.HasValue && hospitalIds.Contains(p.HospitalId.Value))
                .Where(p => p.PointType != null && p.PointType.ToUpper() == "PHARMACY")
                .Where(p => p.IsActive == null || p.IsActive == true)
                .OrderBy(p => p.Id)
                .ToListAsync(ct);

            foreach (var pharmacyPoint in pharmacyPoints)
            {
                points.TryAdd(pharmacyPoint.Id, pharmacyPoint);
            }

            var missingPharmacyRoomIds = pharmacyPoints
                .Where(p => p.RoomId.HasValue && !rooms.ContainsKey(p.RoomId.Value))
                .Select(p => p.RoomId!.Value)
                .Distinct()
                .ToList();
            if (missingPharmacyRoomIds.Count > 0)
            {
                var pharmacyRooms = await _db.HospitalRooms.AsNoTracking()
                    .Where(r => missingPharmacyRoomIds.Contains(r.Id))
                    .ToDictionaryAsync(r => r.Id, ct);
                foreach (var (roomId, room) in pharmacyRooms)
                {
                    rooms.TryAdd(roomId, room);
                }
            }
        }

        return new JourneyBatch(
            QueuesByVisitId: queues
                .Where(q => q.VisitId.HasValue)
                .GroupBy(q => q.VisitId!.Value)
                .ToDictionary(g => g.Key, g => g.ToList()),
            OrdersByVisitId: orders
                .Where(o => o.VisitId.HasValue)
                .GroupBy(o => o.VisitId!.Value)
                .ToDictionary(g => g.Key, g => g.ToList()),
            ChargesByVisitId: charges
                .Where(c => c.VisitId.HasValue)
                .GroupBy(c => c.VisitId!.Value)
                .ToDictionary(g => g.Key, g => g.ToList()),
            PaymentsByVisitId: payments
                .Where(p => p.VisitId.HasValue)
                .GroupBy(p => p.VisitId!.Value)
                .ToDictionary(g => g.Key, g => g.ToList()),
            AllocationsByVisitId: allocations
                .GroupBy(a => a.VisitId)
                .ToDictionary(g => g.Key, g => g.ToList()),
            PrescriptionsByVisitId: prescriptions
                .Where(p => p.VisitId.HasValue)
                .GroupBy(p => p.VisitId!.Value)
                .ToDictionary(g => g.Key, g => g.ToList()),
            DispensesByPrescriptionId: dispenses
                .Where(d => d.PrescriptionId.HasValue)
                .GroupBy(d => d.PrescriptionId!.Value)
                .ToDictionary(g => g.Key, g => g.ToList()),
            ServicesById: services,
            PointsById: points,
            RoomsById: rooms,
            AppointmentsById: appointmentsById,
            SlotsById: slotsById,
            DiagnosticResultsByOrderId: resultsByOrderId,
            MedicalRecordsByVisitId: medicalRecordsByVisitId,
            ReturnSchedules: returnSchedules,
            DoctorsById: doctorsById,
            QueuePositionCandidates: queuePositionCandidates,
            DateOfBirthByVisitId: dateOfBirthByVisitId);
    }

    private VisitJourneyDto Build(Visit visit, JourneyBatch batch, DateTime nowLocal)
    {
        var queues = batch.QueuesByVisitId.GetValueOrDefault(visit.Id) ?? [];
        var orders = (batch.OrdersByVisitId.GetValueOrDefault(visit.Id) ?? [])
            .Where(o => VisitBillingReadModel.Normalize(o.Status) != "CANCELLED")
            .ToList();
        var charges = batch.ChargesByVisitId.GetValueOrDefault(visit.Id) ?? [];
        var payments = batch.PaymentsByVisitId.GetValueOrDefault(visit.Id) ?? [];
        var allocations = batch.AllocationsByVisitId.GetValueOrDefault(visit.Id) ?? [];
        var prescriptions = batch.PrescriptionsByVisitId.GetValueOrDefault(visit.Id) ?? [];

        var activeCharges = charges
            .Where(c => VisitBillingReadModel.Normalize(c.Status) == VisitChargeStatuses.Active)
            .ToList();
        var (effectiveAllocations, _) =
            PaymentAllocationLookup.BuildEffectiveAllocations(visit.Id, payments, allocations);

        var visitCode = string.IsNullOrWhiteSpace(visit.VisitCode) ? $"#{visit.Id}" : visit.VisitCode!.Trim();
        var diagnostics = BuildPendingDiagnostics(
            visitCode,
            orders,
            charges,
            activeCharges,
            payments,
            effectiveAllocations,
            queues,
            batch,
            nowLocal);
        var queuePosition = BuildQueuePosition(visit, batch);
        var followUp = BuildFollowUp(visit, batch);
        var medicalRecordId = batch.MedicalRecordsByVisitId.GetValueOrDefault(visit.Id)?.Id;

        var status = VisitBillingReadModel.Normalize(visit.Status);
        var activePrescription = ResolveActivePrescription(prescriptions);
        var medicineCharges = activeCharges
            .Where(c => VisitBillingReadModel.Normalize(c.ChargeType) == VisitChargeTypes.Medicine)
            .Where(c => activePrescription is null || c.PrescriptionId == activePrescription.Id)
            .ToList();
        var hasUnpaidMedicine = medicineCharges.Any(c =>
        {
            var settlement = VisitBillingReadModel.Resolve(
                c,
                effectiveAllocations,
                activeCharges,
                payments,
                nowLocal);
            return settlement.Status is VisitJourneyDiagnosticPaymentStatuses.Unpaid or
                VisitJourneyDiagnosticPaymentStatuses.PaymentPending;
        });
        var pharmacyPending = IsPharmacyPending(activePrescription, batch);
        var inConsultation = IsInConsultation(status, queues);
        var pendingResults = BuildPendingResults(orders, queues, batch);
        var returnQueue = BuildReturnQueue(queues, batch);
        var allRequiredResultsFinalized = HasAllRequiredResultsFinalized(orders, pendingResults);

        string currentStep;
        if (status is "CANCELLED")
            currentStep = VisitJourneySteps.Cancelled;
        else if (status is "NO_SHOW")
            currentStep = VisitJourneySteps.NoShow;
        else if (inConsultation)
            currentStep = VisitJourneySteps.InConsultation;
        else if (hasUnpaidMedicine)
            currentStep = VisitJourneySteps.PrescriptionPaymentPending;
        else if (pharmacyPending)
            currentStep = VisitJourneySteps.Pharmacy;
        else if (CompletedVisitStatuses.Contains(status))
            currentStep = VisitJourneySteps.Completed;
        else if (diagnostics.Any(d =>
                     d.PaymentStatus is VisitJourneyDiagnosticPaymentStatuses.Unpaid or
                         VisitJourneyDiagnosticPaymentStatuses.PaymentPending))
            currentStep = VisitJourneySteps.ClsPaymentPending;
        else if (status == "RETURN_CONSULTATION" || HasActiveQueue(queues, "RETURN_CONSULTATION"))
            currentStep = VisitJourneySteps.ReturnConsultation;
        else if (allRequiredResultsFinalized)
            // Đủ kết quả bắt buộc: bệnh nhân phải quay lại bác sĩ, không còn "chờ kết quả".
            currentStep = VisitJourneySteps.ReturnConsultation;
        else if (IsAwaitingResults(status, orders, diagnostics))
            currentStep = VisitJourneySteps.AwaitingResults;
        else if (IsClsInProgress(status, orders, diagnostics, queues))
            currentStep = VisitJourneySteps.ClsInProgress;
        else
            currentStep = VisitJourneySteps.WaitingConsultation;

        var nextAction = BuildNextAction(
            visit,
            currentStep,
            diagnostics,
            pendingResults,
            returnQueue,
            allRequiredResultsFinalized,
            queues,
            batch,
            activePrescription);
        var showResultsReadyLabel = allRequiredResultsFinalized &&
            currentStep is VisitJourneySteps.ReturnConsultation or VisitJourneySteps.AwaitingResults;

        return new VisitJourneyDto(
            VisitCode: visitCode,
            VisitStatus: string.IsNullOrWhiteSpace(status) ? "UNKNOWN" : status,
            CurrentStep: currentStep,
            StatusLabel: VisitJourneyLabels.StatusBannerLabel(currentStep, showResultsReadyLabel),
            NextAction: nextAction,
            PendingDiagnostics: diagnostics,
            PendingResults: pendingResults,
            ReturnQueue: returnQueue,
            QueuePosition: queuePosition,
            FollowUp: followUp,
            MedicalRecordId: medicalRecordId);
    }

    private static bool HasAllRequiredResultsFinalized(
        IReadOnlyList<DiagnosticOrder> orders,
        IReadOnlyList<VisitJourneyPendingResultDto> pendingResults)
        => pendingResults.Count == 0 && orders.Any(o => o.RequiredForConclusion != false);

    private static List<VisitJourneyPendingResultDto> BuildPendingResults(
        IReadOnlyList<DiagnosticOrder> orders,
        IReadOnlyList<QueueEntry> queues,
        JourneyBatch batch)
    {
        var pending = new List<VisitJourneyPendingResultDto>();
        foreach (var order in orders)
        {
            if (order.RequiredForConclusion == false)
                continue;

            if (VisitBillingReadModel.Normalize(order.Status) == "CANCELLED")
                continue;

            batch.DiagnosticResultsByOrderId.TryGetValue(order.Id, out var result);
            if (IsResultFinalized(result))
                continue;

            batch.ServicesById.TryGetValue(order.ServiceId ?? 0, out var service);
            var queue = queues.FirstOrDefault(q =>
                q.DiagnosticOrderId == order.Id ||
                (order.QueueEntryId.HasValue && q.Id == order.QueueEntryId.Value));
            var point = ResolveServicePoint(queue, order, batch.PointsById);
            var room = point?.RoomId is long roomId ? batch.RoomsById.GetValueOrDefault(roomId) : null;
            var resultStatus = VisitBillingReadModel.Normalize(result?.Status);
            pending.Add(new VisitJourneyPendingResultDto(
                OrderId: order.Id,
                OrderCode: order.OrderCode,
                ServiceName: service?.Name ?? string.Empty,
                ResultStatus: string.IsNullOrWhiteSpace(resultStatus) ? "NONE" : resultStatus,
                IsFinalized: false,
                RoomName: room?.Name ?? point?.Name,
                RoomLocation: room?.Location,
                ExpectedAt: null));
        }

        return pending;
    }

    private static VisitJourneyReturnQueueDto? BuildReturnQueue(
        IReadOnlyList<QueueEntry> queues,
        JourneyBatch batch)
    {
        var returnQueue = queues
            .Where(q =>
                string.Equals(q.QueueType?.Trim(), "RETURN_CONSULTATION", StringComparison.OrdinalIgnoreCase) &&
                ActiveQueueStatuses.Contains(VisitBillingReadModel.Normalize(q.Status)))
            .OrderByDescending(q => q.Id)
            .FirstOrDefault();
        if (returnQueue is null)
            return null;

        var pointId = returnQueue.CurrentServicePointId ?? returnQueue.ServicePointId;
        QueueServicePoint? point = null;
        if (pointId is long id)
            batch.PointsById.TryGetValue(id, out point);
        var room = point?.RoomId is long roomId ? batch.RoomsById.GetValueOrDefault(roomId) : null;

        return new VisitJourneyReturnQueueDto(
            TicketNo: returnQueue.QueueNumber is int queueNumber && queueNumber > 0
                ? $"C{queueNumber:D3}"
                : null,
            Status: VisitBillingReadModel.Normalize(returnQueue.Status),
            RoomName: room?.Name ?? point?.Name,
            RoomLocation: room?.Location,
            QueueEntryId: returnQueue.Id);
    }

    private static List<VisitJourneyDiagnosticItemDto> BuildPendingDiagnostics(
        string visitCode,
        IReadOnlyList<DiagnosticOrder> orders,
        IReadOnlyList<VisitCharge> charges,
        IReadOnlyList<VisitCharge> activeCharges,
        IReadOnlyList<Payment> payments,
        IReadOnlyList<EffectiveChargeAllocation> effectiveAllocations,
        IReadOnlyList<QueueEntry> queues,
        JourneyBatch batch,
        DateTime nowLocal)
    {
        var result = new List<VisitJourneyDiagnosticItemDto>();
        foreach (var order in orders)
        {
            var orderStatus = VisitBillingReadModel.Normalize(order.Status);
            var selectionStatus = VisitBillingReadModel.Normalize(order.SelectionStatus);
            // UNDECIDED/REVIEW_REQUIRED vẫn là chỉ định bệnh nhân còn phải xử lý; chỉ loại chỉ định
            // bệnh nhân đã từ chối hoặc đã đóng sau thanh toán.
            if (TerminalOrderStatuses.Contains(orderStatus) ||
                selectionStatus is DiagnosticSelectionStatuses.Declined or DiagnosticSelectionStatuses.SkippedAfterPaid)
            {
                continue;
            }

            var charge = charges.FirstOrDefault(c => c.DiagnosticOrderId == order.Id);
            var settlement = VisitBillingReadModel.Resolve(
                charge,
                effectiveAllocations,
                activeCharges,
                payments,
                nowLocal);

            batch.ServicesById.TryGetValue(order.ServiceId ?? 0, out var service);
            var queue = queues.FirstOrDefault(q =>
                q.DiagnosticOrderId == order.Id ||
                (order.QueueEntryId.HasValue && q.Id == order.QueueEntryId.Value));
            var point = ResolveServicePoint(queue, order, batch.PointsById);
            var room = point?.RoomId is long roomId ? batch.RoomsById.GetValueOrDefault(roomId) : null;

            var totalAmount = 0m;
            foreach (var orderCharge in activeCharges.Where(c => c.DiagnosticOrderId == order.Id))
            {
                var orderSettlement = VisitBillingReadModel.Resolve(
                    orderCharge,
                    effectiveAllocations,
                    activeCharges,
                    payments,
                    nowLocal);
                if (orderSettlement.Status is VisitJourneyDiagnosticPaymentStatuses.Unpaid or
                    VisitJourneyDiagnosticPaymentStatuses.PaymentPending)
                {
                    totalAmount += orderCharge.UnitPrice ?? 0m;
                }
            }

            result.Add(new VisitJourneyDiagnosticItemDto(
                OrderId: order.Id,
                OrderCode: order.OrderCode,
                ServiceId: service?.Id ?? order.ServiceId ?? 0,
                ServiceCode: service?.ServiceCode ?? string.Empty,
                ServiceName: service?.Name ?? string.Empty,
                RoomCode: room?.RoomCode,
                RoomName: room?.Name ?? point?.Name,
                RoomLocation: room?.Location,
                OrderStatus: string.IsNullOrWhiteSpace(orderStatus) ? "ORDERED" : orderStatus,
                PaymentStatus: settlement.Status,
                PaymentStatusLabel: VisitBillingReadModel.PaymentStatusLabel(settlement.Status),
                Amount: charge?.UnitPrice ?? 0m,
                HasQr: settlement.HasQr,
                RequiresFasting: service?.RequiresFasting == true,
                TotalAmount: totalAmount,
                SlipUrl: $"/api/v1/visits/{Uri.EscapeDataString(visitCode)}/diagnostic-request-slip"));
        }

        return result;
    }

    private static VisitJourneyQueuePositionDto? BuildQueuePosition(Visit visit, JourneyBatch batch)
    {
        var queues = batch.QueuesByVisitId.GetValueOrDefault(visit.Id) ?? [];
        var entry = ResolveActiveJourneyQueue(queues);
        if (entry is null)
            return null;

        var servicePointId = ResolveQueueEntryServicePointId(entry);
        var queueDate = entry.QueueDate;
        var waitingAhead = 0;
        if (servicePointId is long pointId && queueDate is DateOnly date)
        {
            waitingAhead = batch.QueuePositionCandidates.Count(other =>
                other.Id != entry.Id &&
                other.VisitId != entry.VisitId &&
                other.QueueDate == date &&
                ResolveQueueEntryServicePointId(other) == pointId &&
                VisitBillingReadModel.Normalize(other.Status) is "WAITING" or "READY" &&
                VisitBillingReadModel.Normalize(other.PresenceStatus) != "LEFT" &&
                IsQueueEntryAhead(other, entry, batch.DateOfBirthByVisitId, date));
        }

        var point = servicePointId is long id ? batch.PointsById.GetValueOrDefault(id) : null;
        var room = point?.RoomId is long roomId ? batch.RoomsById.GetValueOrDefault(roomId) : null;
        return new VisitJourneyQueuePositionDto(
            TicketNo: entry.QueueNumber is int queueNumber
                ? queueNumber.ToString("D3", CultureInfo.InvariantCulture)
                : null,
            Status: VisitBillingReadModel.Normalize(entry.Status),
            RoomName: room?.Name ?? point?.Name,
            RoomLocation: room?.Location,
            WaitingAhead: waitingAhead,
            ServicePointId: servicePointId);
    }

    private static VisitJourneyFollowUpDto? BuildFollowUp(Visit visit, JourneyBatch batch)
    {
        var schedule = batch.ReturnSchedules
            .Where(r => r.VisitId == visit.Id)
            .OrderByDescending(r => r.ScheduledReturnAt)
            .ThenByDescending(r => r.Id)
            .FirstOrDefault();
        if (schedule is null)
            return null;

        string? doctorName = null;
        if (visit.AssignedDoctorId is long doctorId &&
            batch.DoctorsById.TryGetValue(doctorId, out var doctor))
        {
            doctorName = DoctorCatalogService.FormatDisplayName(
                doctor.Staff?.FullName,
                doctor.ProfessionalTitle ?? string.Empty);
        }

        return new VisitJourneyFollowUpDto(
            Date: schedule.ScheduledReturnAt.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture),
            DoctorName: doctorName,
            BookingUrl: "/booking");
    }

    private static QueueEntry? ResolveActiveJourneyQueue(IReadOnlyList<QueueEntry> queues)
    {
        static bool IsActive(QueueEntry queue) =>
            ActiveQueueStatuses.Contains(VisitBillingReadModel.Normalize(queue.Status));

        var examination = queues
            .Where(q =>
                IsActive(q) &&
                ClinicalQueueRules.IsClinicalExaminationQueueType(q.QueueType) &&
                ClinicalQueueRules.ResolveQueueType(q.QueueType, null) == ClinicalQueueRules.QueueTypeExamination)
            .OrderByDescending(q => q.Id)
            .FirstOrDefault();
        if (examination is not null)
            return examination;

        return queues
            .Where(q =>
                IsActive(q) &&
                ClinicalQueueRules.IsClinicalExaminationQueueType(q.QueueType) &&
                ClinicalQueueRules.ResolveQueueType(q.QueueType, null) == ClinicalQueueRules.QueueTypeReturnConsultation)
            .OrderByDescending(q => q.Id)
            .FirstOrDefault();
    }

    private static long? ResolveQueueEntryServicePointId(QueueEntry entry)
        => entry.CurrentServicePointId ?? entry.ServicePointId;

    private static bool IsQueueEntryAhead(
        QueueEntry other,
        QueueEntry self,
        IReadOnlyDictionary<long, DateOnly?> dateOfBirthByVisitId,
        DateOnly queueDate)
    {
        var otherRank = QueuePriorityRank(other, dateOfBirthByVisitId, queueDate);
        var selfRank = QueuePriorityRank(self, dateOfBirthByVisitId, queueDate);
        if (otherRank != selfRank)
            return otherRank < selfRank;

        var otherTime = other.ReadyAt ?? other.ArrivedAt ?? other.ScheduledAt ?? DateTime.MaxValue;
        var selfTime = self.ReadyAt ?? self.ArrivedAt ?? self.ScheduledAt ?? DateTime.MaxValue;
        if (otherTime != selfTime)
            return otherTime < selfTime;

        return other.Id < self.Id;
    }

    private static int QueuePriorityRank(
        QueueEntry entry,
        IReadOnlyDictionary<long, DateOnly?> dateOfBirthByVisitId,
        DateOnly queueDate)
    {
        var dateOfBirth = entry.VisitId is long visitId
            ? dateOfBirthByVisitId.GetValueOrDefault(visitId)
            : null;
        var priority = ClinicalQueueRules.ResolveEffectivePriority(
            entry.ManualPriority,
            dateOfBirth,
            queueDate);
        return ClinicalQueueRules.IsElevated(priority) ? 0 : 1;
    }

    private static VisitJourneyNextActionDto? BuildNextAction(
        Visit visit,
        string currentStep,
        IReadOnlyList<VisitJourneyDiagnosticItemDto> diagnostics,
        IReadOnlyList<VisitJourneyPendingResultDto> pendingResults,
        VisitJourneyReturnQueueDto? returnQueue,
        bool allRequiredResultsFinalized,
        IReadOnlyList<QueueEntry> queues,
        JourneyBatch batch,
        Prescription? activePrescription)
    {
        var examinationRoom = ResolveExaminationRoom(visit, queues, batch);
        var examinationDestination = examinationRoom?.Name ?? "Phòng khám";
        var examinationCode = examinationRoom?.RoomCode;
        var examinationLocation = examinationRoom?.Location;

        switch (currentStep)
        {
            case VisitJourneySteps.WaitingConsultation:
                return new VisitJourneyNextActionDto(
                    $"Vui lòng chờ gọi số tại {examinationDestination}.",
                    VisitJourneyDestinationTypes.ExaminationRoom,
                    examinationDestination,
                    examinationCode,
                    examinationLocation);

            case VisitJourneySteps.InConsultation:
                return new VisitJourneyNextActionDto(
                    $"Bác sĩ đang khám. Vui lòng chờ tại {examinationDestination}.",
                    VisitJourneyDestinationTypes.ExaminationRoom,
                    examinationDestination,
                    examinationCode,
                    examinationLocation);

            case VisitJourneySteps.ClsPaymentPending:
                {
                    var amount = diagnostics
                        .Where(d =>
                            d.PaymentStatus is VisitJourneyDiagnosticPaymentStatuses.Unpaid or
                                VisitJourneyDiagnosticPaymentStatuses.PaymentPending)
                        .Sum(d => d.Amount);
                    var amountLabel = amount > 0m
                        ? $" {ExaminationServiceCatalogService.FormatVndPrice(amount)}"
                        : string.Empty;
                    return new VisitJourneyNextActionDto(
                        $"Vui lòng thanh toán phí cận lâm sàng{amountLabel} tại quầy thu ngân để được lấy số thực hiện.",
                        VisitJourneyDestinationTypes.Cashier,
                        "Quầy thu ngân",
                        null,
                        null);
                }

            case VisitJourneySteps.ClsInProgress:
                {
                    var next = diagnostics.FirstOrDefault(d =>
                        d.OrderStatus is "IN_PROGRESS" or "PERFORMED_AWAITING_RESULT" ||
                        !string.IsNullOrWhiteSpace(d.RoomName));
                    if (next is null)
                    {
                        return new VisitJourneyNextActionDto(
                            "Vui lòng đến khu cận lâm sàng để thực hiện các chỉ định đã thanh toán.",
                            VisitJourneyDestinationTypes.DiagnosticRoom,
                            "Khu cận lâm sàng",
                            null,
                            null);
                    }

                    var roomLabel = string.IsNullOrWhiteSpace(next.RoomName)
                        ? "phòng cận lâm sàng"
                        : next.RoomName!;
                    return new VisitJourneyNextActionDto(
                        $"Di chuyển đến {roomLabel} để thực hiện {next.ServiceName}.",
                        VisitJourneyDestinationTypes.DiagnosticRoom,
                        next.RoomName ?? "Khu cận lâm sàng",
                        next.RoomCode,
                        next.RoomLocation);
                }

            case VisitJourneySteps.AwaitingResults:
                {
                    if (pendingResults.Count == 0)
                    {
                        return new VisitJourneyNextActionDto(
                            $"Đã có đủ kết quả cận lâm sàng. Vui lòng liên hệ lễ tân để tạo lượt quay lại {examinationDestination}, sau đó quay lại để bác sĩ đọc kết quả và kết luận.",
                            VisitJourneyDestinationTypes.ExaminationRoom,
                            examinationDestination,
                            examinationCode,
                            examinationLocation);
                    }

                    var pendingNames = string.Join(
                        ", ",
                        pendingResults
                            .Select(p => p.ServiceName)
                            .Where(n => !string.IsNullOrWhiteSpace(n))
                            .Distinct(StringComparer.OrdinalIgnoreCase)
                            .Take(3));
                    var pendingDetail = string.IsNullOrWhiteSpace(pendingNames)
                        ? $"{pendingResults.Count} chỉ định"
                        : $"{pendingResults.Count} chỉ định: {pendingNames}";
                    return new VisitJourneyNextActionDto(
                        $"Vui lòng chờ kết quả cận lâm sàng còn lại ({pendingDetail}), sau đó quay lại {examinationDestination} để bác sĩ kết luận.",
                        VisitJourneyDestinationTypes.ExaminationRoom,
                        examinationDestination,
                        examinationCode,
                        examinationLocation);
                }

            case VisitJourneySteps.ReturnConsultation:
                {
                    if (returnQueue is not null)
                    {
                        var roomName = string.IsNullOrWhiteSpace(returnQueue.RoomName)
                            ? examinationDestination
                            : returnQueue.RoomName!;
                        return new VisitJourneyNextActionDto(
                            string.IsNullOrWhiteSpace(returnQueue.TicketNo)
                                ? $"Vui lòng chờ gọi tại {roomName} để bác sĩ đọc kết quả và kết luận."
                                : $"Số thứ tự {returnQueue.TicketNo}, chờ gọi tại {roomName}.",
                            VisitJourneyDestinationTypes.ExaminationRoom,
                            roomName,
                            examinationCode,
                            returnQueue.RoomLocation ?? examinationLocation);
                    }

                    if (allRequiredResultsFinalized)
                    {
                        return new VisitJourneyNextActionDto(
                            $"Đã đủ kết quả — đến quầy lễ tân để lấy lượt quay lại phòng khám {examinationDestination}.",
                            VisitJourneyDestinationTypes.Reception,
                            "Quầy lễ tân",
                            examinationCode,
                            examinationLocation);
                    }

                    return new VisitJourneyNextActionDto(
                        $"Quay lại {examinationDestination} để bác sĩ đọc kết quả và kết luận.",
                        VisitJourneyDestinationTypes.ExaminationRoom,
                        examinationDestination,
                        examinationCode,
                        examinationLocation);
                }

            case VisitJourneySteps.PrescriptionPaymentPending:
                {
                    var pharmacyCounter = ResolvePharmacyCounterDestination(visit, batch);
                    var paymentInstruction = string.IsNullOrWhiteSpace(pharmacyCounter.Location)
                        ? "Vui lòng đến quầy nhà thuốc để thanh toán tiền thuốc."
                        : $"Vui lòng đến quầy nhà thuốc {pharmacyCounter.Location} để thanh toán tiền thuốc.";
                    return new VisitJourneyNextActionDto(
                        paymentInstruction,
                        VisitJourneyDestinationTypes.Pharmacy,
                        pharmacyCounter.Name,
                        pharmacyCounter.RoomCode,
                        pharmacyCounter.Location);
                }

            case VisitJourneySteps.Pharmacy:
                {
                    var pharmacy = ResolvePharmacyDestination(queues, activePrescription, batch);
                    return new VisitJourneyNextActionDto(
                        pharmacy.Name is null
                            ? "Vui lòng đến nhà thuốc bệnh viện để nhận thuốc."
                            : $"Vui lòng đến {pharmacy.Name} để nhận thuốc.",
                        VisitJourneyDestinationTypes.Pharmacy,
                        pharmacy.Name ?? "Nhà thuốc bệnh viện",
                        pharmacy.RoomCode,
                        pharmacy.Location);
                }

            default:
                return null;
        }
    }

    private static bool IsClsInProgress(
        string visitStatus,
        IReadOnlyList<DiagnosticOrder> orders,
        IReadOnlyList<VisitJourneyDiagnosticItemDto> diagnostics,
        IReadOnlyList<QueueEntry> queues)
    {
        if (visitStatus == "AWAITING_DIAGNOSTIC")
            return true;

        if (orders.Any(o =>
                InProgressOrderStatuses.Contains(VisitBillingReadModel.Normalize(o.Status)) ||
                (!TerminalOrderStatuses.Contains(VisitBillingReadModel.Normalize(o.Status)) &&
                 IsDiagnosticQueueActive(o, queues))))
        {
            return true;
        }

        // Đã thanh toán/miễn phí nhưng chưa xếp hàng hoặc đang chờ tại phòng CLS vẫn là bước CLS.
        return diagnostics.Any(d =>
            d.PaymentStatus is VisitJourneyDiagnosticPaymentStatuses.Paid or VisitJourneyDiagnosticPaymentStatuses.Waived ||
            d.OrderStatus is "IN_PROGRESS" or "PERFORMED_AWAITING_RESULT");
    }

    private static bool IsAwaitingResults(
        string visitStatus,
        IReadOnlyList<DiagnosticOrder> orders,
        IReadOnlyList<VisitJourneyDiagnosticItemDto> diagnostics)
    {
        // Còn chỉ định dang dở thì chưa thể coi là chờ kết quả, kể cả visit.status đã AWAITING_RESULTS.
        if (diagnostics.Count > 0)
            return false;

        if (visitStatus == "AWAITING_RESULTS")
            return true;

        return orders.Count > 0 &&
               orders.Any(o => TerminalOrderStatuses.Contains(VisitBillingReadModel.Normalize(o.Status)) &&
                               VisitBillingReadModel.Normalize(o.Status) is not ("CANCELLED" or "SKIPPED_AFTER_PAID"));
    }

    private static bool IsInConsultation(string visitStatus, IReadOnlyList<QueueEntry> queues)
    {
        if (visitStatus is "IN_CONSULTATION" or "IN_PROGRESS" or "SERVING")
            return true;

        return queues.Any(q =>
            string.Equals(q.QueueType?.Trim(), "EXAMINATION", StringComparison.OrdinalIgnoreCase) &&
            VisitBillingReadModel.Normalize(q.Status) is "IN_CONSULTATION" or "IN_PROGRESS" or "SERVING");
    }

    private static bool HasActiveQueue(IReadOnlyList<QueueEntry> queues, string queueType)
        => queues.Any(q =>
            string.Equals(q.QueueType?.Trim(), queueType, StringComparison.OrdinalIgnoreCase) &&
            ActiveQueueStatuses.Contains(VisitBillingReadModel.Normalize(q.Status)));

    private static bool IsDiagnosticQueueActive(
        DiagnosticOrder order,
        IReadOnlyList<QueueEntry> queues)
        => queues.Any(q =>
            (q.DiagnosticOrderId == order.Id ||
             (order.QueueEntryId.HasValue && q.Id == order.QueueEntryId.Value)) &&
            ActiveQueueStatuses.Contains(VisitBillingReadModel.Normalize(q.Status)));

    private static Prescription? ResolveActivePrescription(IReadOnlyList<Prescription> prescriptions)
    {
        if (prescriptions.Count == 0)
            return null;

        var replacedIds = prescriptions
            .Where(p => p.ReplacesPrescriptionId.HasValue)
            .Select(p => p.ReplacesPrescriptionId!.Value)
            .ToHashSet();

        return prescriptions
            .Where(p =>
                VisitBillingReadModel.Normalize(p.Status) is not ("CANCELLED" or "DRAFT") &&
                !replacedIds.Contains(p.Id))
            .OrderByDescending(p => p.IssuedAt ?? p.CreatedAt ?? DateTime.MinValue)
            .ThenByDescending(p => p.Id)
            .FirstOrDefault();
    }

    private static bool IsPharmacyPending(
        Prescription? prescription,
        JourneyBatch batch)
    {
        if (prescription is null)
            return false;

        var fulfillment = VisitBillingReadModel.Normalize(prescription.FulfillmentChoice);
        if (fulfillment is not ("HOSPITAL" or "HOSPITAL_PHARMACY"))
            return false;

        if (VisitBillingReadModel.Normalize(prescription.Status) == "DISPENSED")
            return false;

        var dispenses = batch.DispensesByPrescriptionId.GetValueOrDefault(prescription.Id) ?? [];
        return !dispenses.Any(d => VisitBillingReadModel.Normalize(d.Status) == "DISPENSED");
    }

    private static QueueServicePoint? ResolveServicePoint(
        QueueEntry? queue,
        DiagnosticOrder order,
        IReadOnlyDictionary<long, QueueServicePoint> points)
    {
        var pointId = queue?.CurrentServicePointId
            ?? queue?.ServicePointId
            ?? order.AssignedServicePointId;
        return pointId is long id ? points.GetValueOrDefault(id) : null;
    }

    private static HospitalRoom? ResolveExaminationRoom(
        Visit visit,
        IReadOnlyList<QueueEntry> queues,
        JourneyBatch batch)
    {
        if (visit.ExaminationRoomId is long visitRoomId &&
            batch.RoomsById.TryGetValue(visitRoomId, out var visitRoom))
        {
            return visitRoom;
        }

        var examQueue = queues
            .Where(q => string.Equals(q.QueueType?.Trim(), "EXAMINATION", StringComparison.OrdinalIgnoreCase))
            .OrderByDescending(q => ActiveQueueStatuses.Contains(VisitBillingReadModel.Normalize(q.Status)))
            .ThenByDescending(q => q.Id)
            .FirstOrDefault();
        var pointId = examQueue?.CurrentServicePointId ?? examQueue?.ServicePointId;
        if (pointId is long id &&
            batch.PointsById.TryGetValue(id, out var point) &&
            point.RoomId is long roomId)
        {
            return batch.RoomsById.GetValueOrDefault(roomId);
        }

        return null;
    }

    private static (string Name, string? RoomCode, string? Location) ResolvePharmacyCounterDestination(
        Visit visit,
        JourneyBatch batch)
    {
        var hospitalId = visit.ExaminationRoomId is long examinationRoomId &&
                         batch.RoomsById.TryGetValue(examinationRoomId, out var examinationRoom)
            ? examinationRoom.HospitalId
            : null;

        var candidates = batch.PointsById.Values
            .Where(p => string.Equals(p.PointType?.Trim(), "PHARMACY", StringComparison.OrdinalIgnoreCase))
            .Where(p => p.IsActive != false)
            .OrderBy(p => p.Id)
            .ToList();

        var point = hospitalId.HasValue
            ? candidates.FirstOrDefault(p => p.HospitalId == hospitalId) ??
              candidates.FirstOrDefault(p => p.HospitalId == null)
            : candidates.FirstOrDefault();

        if (point?.RoomId is long roomId &&
            batch.RoomsById.TryGetValue(roomId, out var room))
        {
            return ("Quầy nhà thuốc", room.RoomCode, room.Location);
        }

        return ("Quầy nhà thuốc", null, null);
    }

    private static (string? Name, string? RoomCode, string? Location) ResolvePharmacyDestination(
        IReadOnlyList<QueueEntry> queues,
        Prescription? prescription,
        JourneyBatch batch)
    {
        var pharmacyQueue = queues
            .Where(q =>
                string.Equals(q.QueueType?.Trim(), "PHARMACY", StringComparison.OrdinalIgnoreCase) &&
                (prescription is null || q.PrescriptionId == null || q.PrescriptionId == prescription.Id))
            .OrderByDescending(q => ActiveQueueStatuses.Contains(VisitBillingReadModel.Normalize(q.Status)))
            .ThenByDescending(q => q.Id)
            .FirstOrDefault();

        var pointId = pharmacyQueue?.CurrentServicePointId ?? pharmacyQueue?.ServicePointId;
        if (pointId is long id && batch.PointsById.TryGetValue(id, out var point))
        {
            var room = point.RoomId is long roomId ? batch.RoomsById.GetValueOrDefault(roomId) : null;
            return (room?.Name ?? point.Name, room?.RoomCode, room?.Location);
        }

        return (null, null, null);
    }

    private DateTime GetNowLocal()
        => AppointmentBookingRules.GetVietnamNow(_timeProvider);

    private sealed record JourneyBatch(
        IReadOnlyDictionary<long, List<QueueEntry>> QueuesByVisitId,
        IReadOnlyDictionary<long, List<DiagnosticOrder>> OrdersByVisitId,
        IReadOnlyDictionary<long, List<VisitCharge>> ChargesByVisitId,
        IReadOnlyDictionary<long, List<Payment>> PaymentsByVisitId,
        IReadOnlyDictionary<long, List<PaymentAllocation>> AllocationsByVisitId,
        IReadOnlyDictionary<long, List<Prescription>> PrescriptionsByVisitId,
        IReadOnlyDictionary<long, List<MedicationDispense>> DispensesByPrescriptionId,
        IReadOnlyDictionary<long, Service> ServicesById,
        IReadOnlyDictionary<long, QueueServicePoint> PointsById,
        IReadOnlyDictionary<long, HospitalRoom> RoomsById,
        IReadOnlyDictionary<long, Appointment> AppointmentsById,
        IReadOnlyDictionary<long, ExaminationSlot> SlotsById,
        IReadOnlyDictionary<long, DiagnosticResult> DiagnosticResultsByOrderId,
        IReadOnlyDictionary<long, MedicalRecord> MedicalRecordsByVisitId,
        IReadOnlyList<VisitReturnSchedule> ReturnSchedules,
        IReadOnlyDictionary<long, Doctor> DoctorsById,
        IReadOnlyList<QueueEntry> QueuePositionCandidates,
        IReadOnlyDictionary<long, DateOnly?> DateOfBirthByVisitId);
}
