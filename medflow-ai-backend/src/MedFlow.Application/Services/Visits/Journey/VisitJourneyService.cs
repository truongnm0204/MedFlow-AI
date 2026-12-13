using System.Globalization;
using MedFlow.Application.Common.Time;
using MedFlow.Application.DTOs.Pharmacy;
using MedFlow.Application.DTOs.Visits;
using MedFlow.Application.Interfaces.Persistence;
using MedFlow.Application.Interfaces.Services;
using MedFlow.Application.Services.Appointments;
using MedFlow.Application.Services.Doctors;
using MedFlow.Application.Services.Payments;
using MedFlow.Application.Services.Pharmacy;
using MedFlow.Application.Services.Policies;
using MedFlow.Application.Services.Services;
using MedFlow.Application.Services.Visits.Queueing;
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
    private readonly IPrescriptionPaymentSummaryReader _paymentReader;

    public VisitJourneyService(
        IApplicationDbContext db,
        TimeProvider timeProvider,
        IPrescriptionPaymentSummaryReader? paymentReader = null)
    {
        _db = db;
        _timeProvider = timeProvider;
        _paymentReader = paymentReader ?? new PrescriptionPaymentSummaryReader(db);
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

    public const string NonPhiFamilyQrDisabledReason =
        "Hồ sơ người thân chưa xác minh độc lập (OTP/Quầy), vui lòng xác minh hồ sơ hoặc thanh toán trực tiếp tại quầy.";

    public async Task<VisitJourneyDto?> GetJourneyAsync(
        Visit visit,
        CancellationToken ct = default)
    {
        var journeys = await GetJourneysAsync([visit], ct);
        return journeys.TryGetValue(visit.Id, out var journey) ? journey : null;
    }

    /// <summary>
    /// Ẩn/khóa nút thanh toán QR trên cổng bệnh nhân khi hồ sơ người thân chưa xác minh PHI (ADR-0045),
    /// đồng bộ với phạm vi cho phép của endpoint thanh toán thay vì hiển thị nút rồi trả 404.
    /// </summary>
    public static VisitJourneyDto ApplyPatientPortalPaymentScope(
        VisitJourneyDto journey,
        bool canPayByQrForPatient)
    {
        if (canPayByQrForPatient)
            return journey;

        var updatedDiagnostics = journey.PendingDiagnostics.Any(d => d.HasQr)
            ? journey.PendingDiagnostics
                .Select(d => d.HasQr ? d with { HasQr = false } : d)
                .ToList()
            : journey.PendingDiagnostics;

        var updatedPayment = journey.Payment;
        if (updatedPayment is not null &&
            (updatedPayment.QrAvailable || updatedPayment.Charges.Any(c => c.CanPayByQr)))
        {
            updatedPayment = updatedPayment with
            {
                Charges = updatedPayment.Charges
                    .Select(c => c.CanPayByQr ? c with { CanPayByQr = false } : c)
                    .ToList(),
                QrAvailable = false,
                Reason = NonPhiFamilyQrDisabledReason,
            };
        }

        return ReferenceEquals(updatedDiagnostics, journey.PendingDiagnostics) &&
               ReferenceEquals(updatedPayment, journey.Payment)
            ? journey
            : journey with
            {
                PendingDiagnostics = updatedDiagnostics,
                Payment = updatedPayment,
            };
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

        var walkInPaymentMethodByVisitId = new Dictionary<long, string?>();
        try
        {
            var walkInAudits = await VisitWalkInAudits.LoadManyAsync(_db, visitIds, ct);
            walkInPaymentMethodByVisitId = walkInAudits.ToDictionary(
                pair => pair.Key,
                pair => VisitWalkInAudits.NormalizePaymentMethod(
                    pair.Value.FirstOrDefault()?.PaymentMethod));
        }
        catch (NotSupportedException)
        {
            // Minimal unit-test context without AuditLogs DbSet.
        }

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

        var prescriptionItems = await TryLoadPrescriptionItemsAsync(prescriptionIds, ct);
        var medicinesById = await TryLoadMedicinesAsync(
            prescriptionItems
                .Where(i => i.MedicineId.HasValue)
                .Select(i => i.MedicineId!.Value)
                .Distinct()
                .ToList(),
            ct);

        var activePrescriptionIds = ResolveActivePrescriptionIds(prescriptions);
        var paymentSummaries = activePrescriptionIds.Count == 0
            ? new Dictionary<long, PharmacyPaymentSummaryDto>()
            : await _paymentReader.LoadAsync(activePrescriptionIds, ct);

        var hospitalIdsByVisit = new Dictionary<long, HashSet<long>>();
        List<QueueServicePoint> pharmacyPoints = [];
        if (activePrescriptionIds.Count > 0)
        {
            hospitalIdsByVisit = await VisitHospitalResolver.CollectManyAsync(_db, visits.ToList(), ct);
            pharmacyPoints = await TryLoadPharmacyPointsAsync(
                hospitalIdsByVisit.Values.SelectMany(ids => ids).Distinct().ToList(),
                ct);
        }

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
            .Concat(pharmacyPoints.Select(p => p.Id))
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
            var facilityPharmacyPoints = await _db.QueueServicePoints.AsNoTracking()
                .Where(p => p.HospitalId.HasValue && hospitalIds.Contains(p.HospitalId.Value))
                .Where(p => p.PointType != null && p.PointType.ToUpper() == "PHARMACY")
                .Where(p => p.IsActive == null || p.IsActive == true)
                .OrderBy(p => p.Id)
                .ToListAsync(ct);

            foreach (var pharmacyPoint in facilityPharmacyPoints)
            {
                points.TryAdd(pharmacyPoint.Id, pharmacyPoint);
            }

            var missingPharmacyRoomIds = facilityPharmacyPoints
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

        // Đợt 2 (#1000): cần hiệu lực chỉ định theo policy từng bệnh viện để nhận diện chỉ định quá hạn.
        var nowUtc = HospitalClock.GetUtcNow(_timeProvider);
        var policyByHospitalId = new Dictionary<long, CrossDayVisitPolicySnapshot>();
        foreach (var hospitalId in hospitalIds)
        {
            policyByHospitalId[hospitalId] = await CrossDayVisitPolicyReader.LoadAsync(
                _db,
                hospitalId,
                nowUtc,
                ct);
        }

        var pharmacyCountersByHospitalId = BuildPharmacyCounters(pharmacyPoints, points, rooms);
        var hospitalIdByVisitId = visits.ToDictionary(
            visit => visit.Id,
            visit => hospitalIdsByVisit.GetValueOrDefault(visit.Id)?
                         .OrderBy(id => id)
                         .FirstOrDefault()
                     ?? (visit.ExaminationRoomId is long roomId
                         ? rooms.GetValueOrDefault(roomId)?.HospitalId
                         : null)
                     ?? 0);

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
            PrescriptionItemsByPrescriptionId: prescriptionItems
                .Where(i => i.PrescriptionId.HasValue)
                .GroupBy(i => i.PrescriptionId!.Value)
                .ToDictionary(g => g.Key, g => g.OrderBy(i => i.Id).ToList()),
            MedicinesById: medicinesById,
            PaymentSummariesByPrescriptionId: paymentSummaries,
            PharmacyCountersByHospitalId: pharmacyCountersByHospitalId,
            HospitalIdByVisitId: hospitalIdByVisitId,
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
            DateOfBirthByVisitId: dateOfBirthByVisitId,
            WalkInPaymentMethodByVisitId: walkInPaymentMethodByVisitId,
            PolicyByHospitalId: policyByHospitalId);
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
        var examinationFee = ExaminationFeeSettlementRules.Evaluate(
            visit.Id,
            charges,
            payments,
            allocations,
            nowLocal);

        var todayLocal = DateOnly.FromDateTime(nowLocal);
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
            nowLocal,
            todayLocal);
        // #998: chỉ định đã hoãn/huỷ vẫn hiện trong PendingDiagnostics để FE theo dõi, nhưng không
        // còn là việc CLS phải làm hôm nay nên không được quyết định step thanh toán/thực hiện.
        var actionableOrders = orders
            .Where(o => IsDiagnosticOrderActionable(o, queues, todayLocal))
            .ToList();
        var actionableOrderIds = actionableOrders.Select(o => o.Id).ToHashSet();
        var actionableDiagnostics = diagnostics
            .Where(d => actionableOrderIds.Contains(d.OrderId))
            .ToList();
        // Hoãn có chủ đích (order DEFERRED / còn DeferredUntilDate) không còn là việc CLS; còn vé bị
        // job đóng ngày (DEFERRED/CANCELLED) vẫn giữ #1000 NEED_REQUEUE_CLS cho lễ tân cấp vé mới.
        var intentionallyDeferredOrderIds = orders
            .Where(o => IsDiagnosticOrderIntentionallyDeferred(o, queues, todayLocal))
            .Select(o => o.Id)
            .ToHashSet();
        var requeueOrders = orders
            .Where(o => !intentionallyDeferredOrderIds.Contains(o.Id))
            .ToList();
        var requeueDiagnostics = diagnostics
            .Where(d => !intentionallyDeferredOrderIds.Contains(d.OrderId))
            .ToList();
        var queuePosition = BuildQueuePosition(visit, batch, todayLocal);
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
        var pendingResults = BuildPendingResults(orders, queues, batch, todayLocal);
        var returnQueue = BuildReturnQueue(queues, batch);
        var allRequiredResultsFinalized = HasAllRequiredResultsFinalized(orders, pendingResults);
        // Đợt 2 (#1000/#1002): vé đã đóng/qua ngày + chỉ định quá hạn -> bước "cần xếp lại/cần bác sĩ xem lại".
        // Chỉ định đã trả phí nhưng CHƯA TỪNG có vé chỉ được coi là "đang làm CLS" khi bệnh nhân có mặt hôm nay.
        var presenceTtlMinutes = batch.PolicyByHospitalId.TryGetValue(
            batch.HospitalIdByVisitId.GetValueOrDefault(visit.Id),
            out var visitPolicy)
            ? visitPolicy.PresenceTtlMinutes
            : null;
        var isPresentToday = VisitPresenceEvaluator.IsPresentToday(
            visit,
            queues,
            todayLocal,
            nowLocal,
            presenceTtlMinutes);
        var requeueStep = ResolveRequeueStep(
            visit,
            status,
            requeueOrders,
            requeueDiagnostics,
            queues,
            batch,
            nowLocal,
            todayLocal,
            isPresentToday);

        string currentStep;
        if (status is "CANCELLED")
            currentStep = VisitJourneySteps.Cancelled;
        else if (status is "NO_SHOW")
            currentStep = VisitJourneySteps.NoShow;
        else if (inConsultation)
            currentStep = VisitJourneySteps.InConsultation;
        else if (status == "CHECKED_IN" &&
                 examinationFee.HasActiveCharge &&
                 !examinationFee.IsSettled &&
                 !HasActiveQueue(queues, "EXAMINATION"))
            currentStep = VisitJourneySteps.ExamPaymentPending;
        else if (hasUnpaidMedicine)
            currentStep = VisitJourneySteps.PrescriptionPaymentPending;
        else if (pharmacyPending)
            currentStep = VisitJourneySteps.Pharmacy;
        else if (CompletedVisitStatuses.Contains(status))
            currentStep = VisitJourneySteps.Completed;
        else if (actionableDiagnostics.Any(d =>
                     d.PaymentStatus is VisitJourneyDiagnosticPaymentStatuses.Unpaid or
                         VisitJourneyDiagnosticPaymentStatuses.PaymentPending))
            currentStep = VisitJourneySteps.ClsPaymentPending;
        else if (status == "RETURN_CONSULTATION" || HasActiveQueue(queues, "RETURN_CONSULTATION"))
            currentStep = VisitJourneySteps.ReturnConsultation;
        else if (allRequiredResultsFinalized)
            // Đủ kết quả bắt buộc: bệnh nhân phải quay lại bác sĩ, không còn "chờ kết quả".
            currentStep = VisitJourneySteps.ReturnConsultation;
        else if (IsAwaitingResults(status, orders, diagnostics, actionableDiagnostics, requeueStep, todayLocal))
            currentStep = VisitJourneySteps.AwaitingResults;
        else if (requeueStep is not null)
            currentStep = requeueStep;
        else if (IsClsInProgress(status, orders, actionableDiagnostics, queues))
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
            activePrescription,
            examinationFee);
        var showResultsReadyLabel = allRequiredResultsFinalized &&
            currentStep is VisitJourneySteps.ReturnConsultation or VisitJourneySteps.AwaitingResults;

        var pharmacyCounter = activePrescription is null
            ? null
            : ResolvePharmacyCounter(visit, batch);
        var prescription = BuildPrescriptionDto(activePrescription, medicineCharges, batch);
        var (pharmacy, pharmacyQueue) = BuildPharmacyDtos(
            activePrescription,
            queues,
            pharmacyCounter,
            batch,
            todayLocal,
            visitEffective: status is not ("CANCELLED" or "NO_SHOW"));
        var unpricedItems = BuildUnpricedItems(activePrescription, medicineCharges, batch);
        var payment = BuildPayment(
            visit,
            visitCode,
            activeCharges,
            orders,
            payments,
            effectiveAllocations,
            activePrescription,
            unpricedItems,
            batch,
            nowLocal);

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
            MedicalRecordId: medicalRecordId,
            Prescription: prescription,
            Pharmacy: pharmacy,
            PharmacyCounter: pharmacyCounter,
            UnpricedItems: unpricedItems,
            PharmacyQueue: pharmacyQueue,
            Payment: payment);
    }

    private static bool HasAllRequiredResultsFinalized(
        IReadOnlyList<DiagnosticOrder> orders,
        IReadOnlyList<VisitJourneyPendingResultDto> pendingResults)
        => pendingResults.Count == 0 && orders.Any(o => o.RequiredForConclusion != false);

    // #1005: chọn vé CLS của một chỉ định. Thứ tự ưu tiên: (1) vé còn hiệu lực (theo
    // ActiveQueueStatuses của codebase) thắng vé đã đóng (CANCELLED/DEFERRED/COMPLETED…) bất kể
    // ngày/Id — vé CANCELLED audit-trail cũng liên kết chỉ định nên không xét trạng thái sẽ che
    // vé đang hoạt động; (2) trong cùng nhóm hiệu lực: vé còn hiệu lực hôm nay (QueueDate ==
    // today hoặc null) trước, sau đó mới nhất theo (QueueDate, Id).
    private static QueueEntry? ResolveDiagnosticOrderQueue(
        DiagnosticOrder order,
        IReadOnlyList<QueueEntry> queues,
        DateOnly todayLocal)
    {
        QueueEntry? best = null;
        foreach (var q in queues)
        {
            if (q.DiagnosticOrderId != order.Id &&
                !(order.QueueEntryId.HasValue && q.Id == order.QueueEntryId.Value))
            {
                continue;
            }

            if (best is null)
            {
                best = q;
                continue;
            }

            var qActive = ActiveQueueStatuses.Contains(VisitBillingReadModel.Normalize(q.Status));
            var bestActive = ActiveQueueStatuses.Contains(VisitBillingReadModel.Normalize(best.Status));
            if (qActive != bestActive)
            {
                if (qActive)
                {
                    best = q;
                }

                continue;
            }

            var qIsToday = q.QueueDate is null || q.QueueDate.Value == todayLocal;
            var bestIsToday = best.QueueDate is null || best.QueueDate.Value == todayLocal;
            if (qIsToday != bestIsToday)
            {
                if (qIsToday)
                {
                    best = q;
                }

                continue;
            }

            var qDate = q.QueueDate ?? DateOnly.MinValue;
            var bestDate = best.QueueDate ?? DateOnly.MinValue;
            if (qDate != bestDate
                ? qDate > bestDate
                : q.Id > best.Id)
            {
                best = q;
            }
        }

        return best;
    }

    private static List<VisitJourneyPendingResultDto> BuildPendingResults(
        IReadOnlyList<DiagnosticOrder> orders,
        IReadOnlyList<QueueEntry> queues,
        JourneyBatch batch,
        DateOnly todayLocal)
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
            var queue = ResolveDiagnosticOrderQueue(order, queues, todayLocal);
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
                ? VisitQueueEnrollmentService.FormatTicketNo(
                    QueueEnrollmentTargets.ReturnConsultation,
                    queueNumber)
                : null,
            Status: VisitBillingReadModel.Normalize(returnQueue.Status),
            RoomName: room?.Name ?? point?.Name,
            RoomLocation: room?.Location,
            QueueEntryId: returnQueue.Id,
            PresenceConfirmed: returnQueue.PresenceConfirmedAt.HasValue);
    }

    /// <summary>
    /// #998: chỉ định đã hoãn có chủ đích (order DEFERRED / còn DeferredUntilDate) không còn là việc
    /// CLS hôm nay. Vé active đúng hôm nay (kể cả vé resume #1005) luôn thắng cờ hoãn cũ.
    /// </summary>
    private static bool IsDiagnosticOrderIntentionallyDeferred(
        DiagnosticOrder order,
        IReadOnlyList<QueueEntry> queues,
        DateOnly todayLocal)
    {
        if (HasActiveDiagnosticQueueToday(order, queues, todayLocal))
            return false;

        // #998 review: DeferredUntilDate chỉ còn hiệu lực khi còn ở tương lai. Đến/qua ngày hẹn thì
        // chỉ định trở lại luồng xử lý thường (trả phí / xếp lại lượt). Chỉ giữ nghĩa "hoãn không kỳ
        // hạn" khi order DEFERRED mà không có DeferredUntilDate.
        if (order.DeferredUntilDate.HasValue)
            return order.DeferredUntilDate.Value > todayLocal;

        return VisitBillingReadModel.Normalize(order.Status) == "DEFERRED";
    }

    /// <summary>
    /// #998: chỉ định CLS còn "phải làm/cần thanh toán" hôm nay — chưa hoãn, chưa huỷ/đóng sau thanh
    /// toán, và không chỉ còn vé DEFERRED/CANCELLED (vé job đóng ngày). Dùng cho step thanh toán/đang
    /// thực hiện; PendingDiagnostics vẫn giữ mọi chỉ định để FE hiển thị.
    /// </summary>
    private static bool IsDiagnosticOrderActionable(
        DiagnosticOrder order,
        IReadOnlyList<QueueEntry> queues,
        DateOnly todayLocal)
    {
        if (TerminalOrderStatuses.Contains(VisitBillingReadModel.Normalize(order.Status)) ||
            IsDiagnosticOrderIntentionallyDeferred(order, queues, todayLocal) ||
            VisitBillingReadModel.Normalize(order.SelectionStatus) is
                DiagnosticSelectionStatuses.Declined or DiagnosticSelectionStatuses.SkippedAfterPaid)
        {
            return false;
        }

        var queue = ResolveDiagnosticOrderQueue(order, queues, todayLocal);
        if (queue is null || WasServed(queue))
            return true;

        var queueStatus = VisitBillingReadModel.Normalize(queue.Status);
        if (queueStatus is not ("DEFERRED" or "CANCELLED"))
            return true;

        // Vé cũ đã đóng vì hoãn có kỳ hạn nhưng nay đã tới/qua ngày hẹn: xử lý như bình thường
        // (chưa trả phí -> CLS_PAYMENT_PENDING; đã trả phí -> NEED_REQUEUE_CLS). Vé bị job đóng ngày
        // không có kỳ hạn vẫn giữ #1000 (không phải việc CLS đang chờ).
        return order.DeferredUntilDate.HasValue;
    }

    private static bool HasActiveDiagnosticQueueToday(
        DiagnosticOrder order,
        IReadOnlyList<QueueEntry> queues,
        DateOnly todayLocal)
    {
        var queue = ResolveDiagnosticOrderQueue(order, queues, todayLocal);
        return queue is not null &&
               ActiveQueueStatuses.Contains(VisitBillingReadModel.Normalize(queue.Status)) &&
               (queue.QueueDate is null || queue.QueueDate.Value == todayLocal);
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
        DateTime nowLocal,
        DateOnly todayLocal)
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
            var queue = ResolveDiagnosticOrderQueue(order, queues, todayLocal);
            var point = ResolveServicePoint(queue, order, batch.PointsById);
            var room = point?.RoomId is long roomId ? batch.RoomsById.GetValueOrDefault(roomId) : null;

            var queuePointId = queue is not null ? ResolveQueueEntryServicePointId(queue) : point?.Id;
            var ticketNo = queue?.QueueNumber is int ticketNumber && ticketNumber > 0
                ? $"C{ticketNumber:D3}"
                : null;
            var queueStatus = queue is not null
                ? VisitBillingReadModel.Normalize(queue.Status)
                : null;
            var (isClosed, closedReason) = ResolveQueueClosedState(queue?.Status);
            var isToday = queue?.QueueDate is DateOnly queueDateToday && queueDateToday == todayLocal;
            // Vé đã đóng/qua ngày nhưng chỉ định còn hiệu lực -> cần cấp vé mới (contract đợt 2).
            var needsNewTicket = queue is not null &&
                                 (isClosed || !isToday) &&
                                 orderStatus is "ORDERED" or "CONFIRMED";
            var waitingAhead = 0;
            if (queue is not null &&
                queue.QueueDate is DateOnly ticketDate &&
                queuePointId is long ticketPointId)
            {
                waitingAhead = batch.QueuePositionCandidates.Count(other =>
                    other.Id != queue.Id &&
                    other.VisitId != queue.VisitId &&
                    other.QueueDate == ticketDate &&
                    ResolveQueueEntryServicePointId(other) == ticketPointId &&
                    VisitBillingReadModel.Normalize(other.Status) is "WAITING" or "READY" &&
                    VisitBillingReadModel.Normalize(other.PresenceStatus) != "LEFT" &&
                    IsQueueEntryAhead(other, queue, batch.DateOfBirthByVisitId, ticketDate));
            }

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
                SlipUrl: $"/api/v1/visits/{Uri.EscapeDataString(visitCode)}/diagnostic-request-slip",
                QueueEntryId: queue?.Id,
                TicketNo: ticketNo,
                QueueStatus: queueStatus,
                WaitingAhead: waitingAhead,
                ServicePointId: queuePointId,
                IsClosed: isClosed,
                IsToday: isToday,
                ClosedReason: closedReason,
                NeedsNewTicket: needsNewTicket));
        }

        return result;
    }

    private static VisitJourneyQueuePositionDto? BuildQueuePosition(Visit visit, JourneyBatch batch, DateOnly todayLocal)
    {
        var queues = batch.QueuesByVisitId.GetValueOrDefault(visit.Id) ?? [];
        var entry = ResolveActiveJourneyQueue(queues);
        if (entry is null)
            return null;
        // Vé active nhưng thuộc ngày cũ (job đóng ngày chưa chạy) không còn hiệu lực hiển thị hôm nay.
        if (entry.QueueDate is DateOnly entryDate && entryDate != todayLocal)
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
        Prescription? activePrescription,
        ExaminationFeeSettlement examinationFee)
    {
        var examinationRoom = ResolveExaminationRoom(visit, queues, batch);
        var examinationDestination = examinationRoom?.Name ?? "Phòng khám";
        var examinationCode = examinationRoom?.RoomCode;
        var examinationLocation = examinationRoom?.Location;

        switch (currentStep)
        {
            case VisitJourneySteps.ExamPaymentPending:
                {
                    var amountLabel = examinationFee.AmountDue > 0m
                        ? $" {ExaminationServiceCatalogService.FormatVndPrice(examinationFee.AmountDue)}"
                        : string.Empty;
                    return new VisitJourneyNextActionDto(
                        $"Thanh toán phí khám{amountLabel} tại quầy lễ tân để được cấp số thứ tự khám.",
                        VisitJourneyDestinationTypes.Reception,
                        "Quầy lễ tân",
                        examinationCode,
                        examinationLocation);
                }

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
                        if (!returnQueue.PresenceConfirmed)
                        {
                            return new VisitJourneyNextActionDto(
                                string.IsNullOrWhiteSpace(returnQueue.TicketNo)
                                    ? $"Đã đủ kết quả — quay lại phòng {roomName}; quét QR khi đến."
                                    : $"Đã đủ kết quả — STT {returnQueue.TicketNo}, quay lại phòng {roomName}; quét QR khi đến.",
                                VisitJourneyDestinationTypes.ExaminationRoom,
                                roomName,
                                examinationCode,
                                returnQueue.RoomLocation ?? examinationLocation);
                        }

                        return new VisitJourneyNextActionDto(
                            string.IsNullOrWhiteSpace(returnQueue.TicketNo)
                                ? $"Vui lòng chờ gọi tại {roomName} để bác sĩ đọc kết quả và kết luận."
                                : $"STT {returnQueue.TicketNo}, chờ gọi tại {roomName}.",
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

            // Đợt 2 (#1000/#1002): vé đã đóng/qua ngày -> hướng dẫn xếp lại lượt tại lễ tân.
            case VisitJourneySteps.NeedRequeueExam:
                return new VisitJourneyNextActionDto(
                    $"Vé khám cũ đã đóng hoặc qua ngày. Vui lòng đến quầy lễ tân để xếp lại lượt khám tại {examinationDestination}.",
                    VisitJourneyDestinationTypes.Reception,
                    "Quầy lễ tân",
                    examinationCode,
                    examinationLocation);

            case VisitJourneySteps.NeedRequeueCls:
                return new VisitJourneyNextActionDto(
                    "Vé cận lâm sàng cũ đã đóng hoặc qua ngày. Vui lòng đến quầy lễ tân để được cấp số cận lâm sàng mới.",
                    VisitJourneyDestinationTypes.Reception,
                    "Quầy lễ tân",
                    null,
                    null);

            case VisitJourneySteps.NeedDoctorReview:
                return new VisitJourneyNextActionDto(
                    "Chỉ định cận lâm sàng đã quá hạn hiệu lực. Vui lòng liên hệ quầy lễ tân để bác sĩ xem lại hoặc ra chỉ định mới.",
                    VisitJourneyDestinationTypes.Reception,
                    "Quầy lễ tân",
                    null,
                    null);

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
        // Visit status chỉ còn là tín hiệu "đang CLS" khi không có order nào để xét. Có order thì
        // trạng thái thật của order/vé quyết định — tránh visit.status cũ giữ CLS_IN_PROGRESS sau khi
        // toàn bộ chỉ định đã hoãn/huỷ (#998 review).
        if (visitStatus == "AWAITING_DIAGNOSTIC" && orders.Count == 0)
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
        IReadOnlyList<VisitJourneyDiagnosticItemDto> diagnostics,
        IReadOnlyList<VisitJourneyDiagnosticItemDto> actionableDiagnostics,
        string? requeueStep,
        DateOnly todayLocal)
    {
        // Visit status có thể còn AWAITING_RESULTS sau khi một phần chỉ định đã hoãn/huỷ. Chỉ mất bước
        // chờ kết quả khi TẤT CẢ chỉ định đều không còn chờ kết quả; còn chỉ định CLS đang actionable
        // thì không phải chờ kết quả. Orders rỗng giữ nguyên hành vi cũ (vẫn chờ kết quả).
        if (visitStatus == "AWAITING_RESULTS")
        {
            if (actionableDiagnostics.Count > 0)
                return false;
            if (orders.Count == 0)
                return true;

            // #998 regression: chỉ định đã trả phí nhưng vé CLS bị đóng/qua ngày chưa phục vụ không còn
            // actionable, nhưng vẫn phải nhường bước NEED_REQUEUE_CLS/NEED_DOCTOR_REVIEW của #1000 —
            // nếu trả AWAITING_RESULTS ở đây sẽ che mất requeueStep đã tính trước đó.
            if (requeueStep is VisitJourneySteps.NeedRequeueCls or VisitJourneySteps.NeedDoctorReview)
                return false;

            return !orders.All(o => IsOrderInactiveForResults(o, todayLocal));
        }

        // Còn chỉ định dang dở thì chưa thể coi là chờ kết quả với các status khác.
        if (diagnostics.Count > 0)
            return false;

        return orders.Count > 0 &&
               orders.Any(o => TerminalOrderStatuses.Contains(VisitBillingReadModel.Normalize(o.Status)) &&
                               VisitBillingReadModel.Normalize(o.Status) is not ("CANCELLED" or "SKIPPED_AFTER_PAID"));
    }

    private static bool IsOrderInactiveForResults(DiagnosticOrder order, DateOnly todayLocal)
        => VisitBillingReadModel.Normalize(order.Status) is "DEFERRED" or "CANCELLED" or "SKIPPED_AFTER_PAID" ||
           (order.DeferredUntilDate.HasValue && order.DeferredUntilDate.Value > todayLocal) ||
           VisitBillingReadModel.Normalize(order.SelectionStatus) is
               DiagnosticSelectionStatuses.Declined or DiagnosticSelectionStatuses.SkippedAfterPaid;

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

    /// <summary>
    /// Contract đợt 2: trạng thái "đã đóng" của vé + lý do. DEFERRED = job đóng ngày; CANCELLED;
    /// COMPLETED/DONE. Vé còn WAITING/CALLED/IN_PROGRESS/... là đang hoạt động (không đóng).
    /// </summary>
    private static (bool IsClosed, string? ClosedReason) ResolveQueueClosedState(string? rawStatus)
    {
        var status = VisitBillingReadModel.Normalize(rawStatus);
        return status switch
        {
            "DEFERRED" => (true, VisitJourneyQueueClosedReasons.DayClose),
            "CANCELLED" => (true, VisitJourneyQueueClosedReasons.Cancelled),
            "COMPLETED" or "DONE" => (true, VisitJourneyQueueClosedReasons.Completed),
            _ => (false, null),
        };
    }

    /// <summary>
    /// #1000/#1002: bước cần xếp lại lượt (khám/CLS) hoặc cần bác sĩ xem lại chỉ định quá hạn.
    /// Chỉ xét sau khi các bước "đang thực hiện / có vé active hôm nay / chờ kết quả" đã không khớp.
    /// Trả null để rơi xuống các bước CLS/khám mặc định.
    /// </summary>
    private static string? ResolveRequeueStep(
        Visit visit,
        string visitStatus,
        IReadOnlyList<DiagnosticOrder> orders,
        IReadOnlyList<VisitJourneyDiagnosticItemDto> diagnostics,
        IReadOnlyList<QueueEntry> queues,
        JourneyBatch batch,
        DateTime nowLocal,
        DateOnly todayLocal,
        bool isPresentToday)
    {
        if (CompletedVisitStatuses.Contains(visitStatus))
            return null;

        var validityDays = batch.PolicyByHospitalId.TryGetValue(
            batch.HospitalIdByVisitId.GetValueOrDefault(visit.Id),
            out var policy)
            ? policy.DiagnosticOrderValidityDays
            : CrossDayVisitPolicySnapshot.Defaults.DiagnosticOrderValidityDays;
        var ordersById = orders.ToDictionary(o => o.Id);
        var isExpired = (DiagnosticOrder order) =>
            CrossDayVisitPolicyReader.IsOrderExpiredForExecution(order, validityDays, nowLocal);

        var activeClsToday = diagnostics.Any(d =>
            d.IsToday &&
            d.QueueStatus is not null &&
            ActiveQueueStatuses.Contains(VisitBillingReadModel.Normalize(d.QueueStatus)));

        if (diagnostics.Count > 0)
        {
            var staleCls = diagnostics
                .Where(d => d.QueueEntryId.HasValue)
                .Where(d => d.IsClosed || !d.IsToday)
                .Where(d => d.OrderStatus is not ("IN_PROGRESS" or "PERFORMED_AWAITING_RESULT"))
                .ToList();

            if (!activeClsToday && staleCls.Count > 0)
            {
                // Còn chỉ định chưa quá hạn -> xếp lại lượt CLS; chỉ định quá hạn -> bác sĩ xem lại.
                var hasRequeuable = staleCls.Any(d =>
                    ordersById.TryGetValue(d.OrderId, out var order) && !isExpired(order));
                return hasRequeuable
                    ? VisitJourneySteps.NeedRequeueCls
                    : VisitJourneySteps.NeedDoctorReview;
            }

            if (!activeClsToday && orders.Any(isExpired))
                return VisitJourneySteps.NeedDoctorReview;

            // Ca gốc #1000: chỉ định đã trả phí nhưng CHƯA TỪNG có vé hàng đợi.
            // - Có mặt hôm nay -> vẫn "đang làm CLS" (hệ thống/lễ tân còn cấp được số).
            // - Ngày cũ hoặc bệnh nhân đã rời viện -> cần xếp lại lượt CLS.
            var settledWithoutTicket = diagnostics
                .Where(d => !d.QueueEntryId.HasValue)
                .Where(d => d.PaymentStatus is VisitJourneyDiagnosticPaymentStatuses.Paid or
                    VisitJourneyDiagnosticPaymentStatuses.Waived)
                .Where(d => d.OrderStatus is not ("IN_PROGRESS" or "PERFORMED_AWAITING_RESULT"))
                .ToList();
            if (!activeClsToday && settledWithoutTicket.Count > 0 && !isPresentToday)
                return VisitJourneySteps.NeedRequeueCls;

            return null;
        }

        // Không còn việc CLS: xét vé khám lần đầu đã đóng/qua ngày.
        var examQueues = queues
            .Where(q => string.Equals(q.QueueType?.Trim(), "EXAMINATION", StringComparison.OrdinalIgnoreCase))
            .ToList();
        var activeExamToday = examQueues.Any(q =>
            ActiveQueueStatuses.Contains(VisitBillingReadModel.Normalize(q.Status)) &&
            (q.QueueDate is null || q.QueueDate.Value == todayLocal));
        if (activeExamToday)
            return null;

        var latestExam = examQueues
            .OrderByDescending(q => q.QueueDate ?? DateOnly.MinValue)
            .ThenByDescending(q => q.Id)
            .FirstOrDefault();
        if (latestExam is null)
            return null;

        // Vé khám COMPLETED/DONE bất kể ngày = đã khám xong, không phải "cần xếp lại khám".
        var examStatus = VisitBillingReadModel.Normalize(latestExam.Status);
        var examIsToday = latestExam.QueueDate is DateOnly examDate && examDate == todayLocal;
        if (examStatus is "COMPLETED" or "DONE")
            return null;
        if (examIsToday && examStatus is not ("DEFERRED" or "CANCELLED" or "SKIPPED" or "NO_SHOW"))
            return null;
        return VisitJourneySteps.NeedRequeueExam;
    }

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

    private async Task<List<PrescriptionItem>> TryLoadPrescriptionItemsAsync(
        IReadOnlyCollection<long> prescriptionIds,
        CancellationToken ct)
    {
        if (prescriptionIds.Count == 0)
            return [];

        try
        {
            return await _db.PrescriptionItems.AsNoTracking()
                .Where(i => i.PrescriptionId.HasValue && prescriptionIds.Contains(i.PrescriptionId.Value))
                .OrderBy(i => i.Id)
                .ToListAsync(ct);
        }
        catch (NotSupportedException)
        {
            return [];
        }
    }

    private async Task<Dictionary<long, Medicine>> TryLoadMedicinesAsync(
        IReadOnlyCollection<long> medicineIds,
        CancellationToken ct)
    {
        if (medicineIds.Count == 0)
            return [];

        try
        {
            return await _db.Medicines.AsNoTracking()
                .Where(m => medicineIds.Contains(m.Id))
                .ToDictionaryAsync(m => m.Id, ct);
        }
        catch (NotSupportedException)
        {
            return [];
        }
    }

    private async Task<List<QueueServicePoint>> TryLoadPharmacyPointsAsync(
        IReadOnlyCollection<long> hospitalIds,
        CancellationToken ct)
    {
        if (hospitalIds.Count == 0)
            return [];

        try
        {
            return await _db.QueueServicePoints.AsNoTracking()
                .Where(p =>
                    p.HospitalId.HasValue &&
                    hospitalIds.Contains(p.HospitalId.Value) &&
                    p.PointType != null &&
                    p.PointType.ToUpper() == "PHARMACY" &&
                    (p.IsActive == null || p.IsActive == true))
                .OrderBy(p => p.Id)
                .ToListAsync(ct);
        }
        catch (NotSupportedException)
        {
            return [];
        }
    }

    private static List<long> ResolveActivePrescriptionIds(IReadOnlyList<Prescription> prescriptions)
    {
        if (prescriptions.Count == 0)
            return [];

        var replacedIds = prescriptions
            .Where(p => p.ReplacesPrescriptionId.HasValue)
            .Select(p => p.ReplacesPrescriptionId!.Value)
            .ToHashSet();

        return prescriptions
            .Where(p =>
                VisitBillingReadModel.Normalize(p.Status) is not ("CANCELLED" or "DRAFT") &&
                !replacedIds.Contains(p.Id))
            .Select(p => p.Id)
            .ToList();
    }

    private static Dictionary<long, VisitJourneyCounterDto> BuildPharmacyCounters(
        IReadOnlyList<QueueServicePoint> pharmacyPoints,
        IReadOnlyDictionary<long, QueueServicePoint> points,
        IReadOnlyDictionary<long, HospitalRoom> rooms)
    {
        var result = new Dictionary<long, VisitJourneyCounterDto>();
        foreach (var group in pharmacyPoints
                     .Where(p => p.HospitalId.HasValue)
                     .GroupBy(p => p.HospitalId!.Value))
        {
            var point = group
                .Select(p => points.GetValueOrDefault(p.Id) ?? p)
                .OrderByDescending(p => p.RoomId.HasValue && rooms.ContainsKey(p.RoomId.Value))
                .ThenBy(p => p.Id)
                .First();
            var room = point.RoomId is long roomId ? rooms.GetValueOrDefault(roomId) : null;
            var name = FirstNonBlank(room?.Name, point.Name) ?? "Nhà thuốc bệnh viện";
            var (floor, zone) = ParseRoomLocation(room?.Location);
            result[group.Key] = new VisitJourneyCounterDto(name, floor, zone);
        }

        return result;
    }

    private static VisitJourneyCounterDto? ResolvePharmacyCounter(Visit visit, JourneyBatch batch)
    {
        if (!batch.HospitalIdByVisitId.TryGetValue(visit.Id, out var hospitalId) || hospitalId <= 0)
            return null;

        return batch.PharmacyCountersByHospitalId.GetValueOrDefault(hospitalId);
    }

    private static VisitJourneyPrescriptionDto? BuildPrescriptionDto(
        Prescription? prescription,
        IReadOnlyList<VisitCharge> medicineCharges,
        JourneyBatch batch)
    {
        if (prescription is null)
            return null;

        var items = batch.PrescriptionItemsByPrescriptionId.GetValueOrDefault(prescription.Id) ?? [];
        var rows = new List<VisitJourneyPrescriptionItemDto>(items.Count);
        foreach (var item in items)
        {
            batch.MedicinesById.TryGetValue(item.MedicineId ?? 0, out var medicine);
            var charge = ResolveMedicineCharge(item, medicineCharges);
            rows.Add(new VisitJourneyPrescriptionItemDto(
                MedicineName: FormatMedicineName(medicine),
                Dose: BuildDose(item),
                Usage: BuildUsage(item),
                Quantity: item.PrescribedQuantity,
                LineTotal: charge?.UnitPrice));
        }

        batch.PaymentSummariesByPrescriptionId.TryGetValue(prescription.Id, out var summary);
        var total = summary?.Total ?? rows.Sum(row => row.LineTotal ?? 0m);
        var paid = summary?.Paid ?? 0m;
        var outstanding = summary?.Unpaid ?? Math.Max(0m, total - paid);
        var paymentPending = summary is null ||
            !string.Equals(
                summary.Status,
                PrescriptionPaymentSummaryReader.StatusPaid,
                StringComparison.Ordinal);
        var canDeclinePickup = IsHospitalPharmacyFulfillment(prescription.FulfillmentChoice) &&
            VisitBillingReadModel.Normalize(prescription.Status) is not
                ("DISPENSED" or "NOT_COLLECTED" or "CANCELLED");

        return new VisitJourneyPrescriptionDto(
            PrescriptionId: prescription.Id,
            PrescriptionCode: string.IsNullOrWhiteSpace(prescription.PrescriptionCode)
                ? null
                : prescription.PrescriptionCode!.Trim(),
            Items: rows,
            TotalAmount: total,
            PaidAmount: paid,
            OutstandingAmount: outstanding,
            PaymentPending: paymentPending,
            CanDeclinePickup: canDeclinePickup);
    }

    private static (VisitJourneyPharmacyDto? Pharmacy, VisitJourneyPharmacyQueueDto? Queue) BuildPharmacyDtos(
        Prescription? prescription,
        IReadOnlyList<QueueEntry> queues,
        VisitJourneyCounterDto? counter,
        JourneyBatch batch,
        DateOnly todayLocal,
        bool visitEffective)
    {
        if (prescription is null || !IsHospitalPharmacyFulfillment(prescription.FulfillmentChoice))
            return (null, null);

        var prescriptionStatus = VisitBillingReadModel.Normalize(prescription.Status);
        var dispenses = batch.DispensesByPrescriptionId.GetValueOrDefault(prescription.Id) ?? [];
        var latestDispense = dispenses
            .OrderByDescending(d => d.DispensedAt ?? d.PreparedAt ?? DateTime.MinValue)
            .ThenByDescending(d => d.Id)
            .FirstOrDefault();
        var dispenseStatus = VisitBillingReadModel.Normalize(latestDispense?.Status);

        string state;
        if (prescriptionStatus == "DISPENSED" || dispenseStatus is "DISPENSED" or "COMPLETED")
        {
            state = VisitJourneyPharmacyStates.Dispensed;
        }
        else if (prescriptionStatus == "NOT_COLLECTED" || dispenseStatus == "NOT_COLLECTED")
        {
            state = VisitJourneyPharmacyStates.NotCollected;
        }
        else if (dispenseStatus is "READY" or "PREPARED" ||
                 latestDispense?.PreparedAt is not null ||
                 prescriptionStatus == "READY")
        {
            state = VisitJourneyPharmacyStates.Ready;
        }
        else
        {
            batch.PaymentSummariesByPrescriptionId.TryGetValue(prescription.Id, out var summary);
            var paid = summary is not null &&
                string.Equals(
                    summary.Status,
                    PrescriptionPaymentSummaryReader.StatusPaid,
                    StringComparison.Ordinal);
            state = paid
                ? VisitJourneyPharmacyStates.Preparing
                : VisitJourneyPharmacyStates.WaitingPayment;
        }

        var pharmacyQueue = queues
            .Where(q =>
                string.Equals(q.QueueType?.Trim(), "PHARMACY", StringComparison.OrdinalIgnoreCase) &&
                (q.PrescriptionId == null || q.PrescriptionId == prescription.Id))
            .OrderByDescending(q => ActiveQueueStatuses.Contains(VisitBillingReadModel.Normalize(q.Status)))
            .ThenByDescending(q => q.Id)
            .FirstOrDefault();
        var ticketNo = pharmacyQueue?.QueueNumber is > 0
            ? $"P{pharmacyQueue.QueueNumber.Value.ToString("D3", CultureInfo.InvariantCulture)}"
            : null;

        var queueStatus = string.IsNullOrWhiteSpace(pharmacyQueue?.Status)
            ? null
            : pharmacyQueue!.Status!.Trim();
        var (isClosed, closedReason) = ResolveQueueClosedState(pharmacyQueue?.Status);
        var isToday = pharmacyQueue?.QueueDate is DateOnly queueDateToday && queueDateToday == todayLocal;
        // Vé thuốc đã đóng/qua ngày nhưng lượt khám còn hiệu lực + đơn chưa phát -> cần lấy số mới (#1008).
        var needsNewTicket = pharmacyQueue is not null &&
                             (isClosed || !isToday) &&
                             visitEffective &&
                             state != VisitJourneyPharmacyStates.Dispensed;

        var pharmacy = new VisitJourneyPharmacyDto(
            TicketNo: ticketNo,
            State: state,
            QueueStatus: queueStatus,
            Counter: counter,
            IsClosed: isClosed,
            IsToday: isToday,
            ClosedReason: closedReason,
            NeedsNewTicket: needsNewTicket);

        // Contract cổng BN: pharmacyQueue (additive; FE đọc field này).
        var roomLocation = string.Join(
            ", ",
            new[] { counter?.Floor, counter?.Zone }
                .Where(part => !string.IsNullOrWhiteSpace(part))
                .Select(part => part!.Trim()));

        var pharmacyQueueDto = new VisitJourneyPharmacyQueueDto(
            State: state,
            TicketNo: ticketNo,
            QueueStatus: queueStatus,
            ServicePointName: counter?.Name,
            RoomLocation: string.IsNullOrWhiteSpace(roomLocation) ? null : roomLocation,
            ReadyAt: latestDispense?.PreparedAt,
            DispensedAt: latestDispense?.DispensedAt,
            IsClosed: isClosed,
            IsToday: isToday,
            ClosedReason: closedReason,
            NeedsNewTicket: needsNewTicket);

        return (pharmacy, pharmacyQueueDto);
    }

    private static IReadOnlyList<VisitJourneyUnpricedItemDto> BuildUnpricedItems(
        Prescription? prescription,
        IReadOnlyList<VisitCharge> medicineCharges,
        JourneyBatch batch)
    {
        if (prescription is null)
            return [];

        var items = batch.PrescriptionItemsByPrescriptionId.GetValueOrDefault(prescription.Id) ?? [];
        var result = new List<VisitJourneyUnpricedItemDto>();
        foreach (var item in items)
        {
            var charge = ResolveMedicineCharge(item, medicineCharges);
            if (charge?.UnitPrice is not null)
                continue;

            batch.MedicinesById.TryGetValue(item.MedicineId ?? 0, out var medicine);
            result.Add(new VisitJourneyUnpricedItemDto(FormatMedicineName(medicine)));
        }

        return result;
    }

    private static VisitJourneyPaymentDto? BuildPayment(
        Visit visit,
        string visitCode,
        IReadOnlyList<VisitCharge> activeCharges,
        IReadOnlyList<DiagnosticOrder> orders,
        IReadOnlyList<Payment> payments,
        IReadOnlyList<EffectiveChargeAllocation> effectiveAllocations,
        Prescription? activePrescription,
        IReadOnlyList<VisitJourneyUnpricedItemDto> unpricedItems,
        JourneyBatch batch,
        DateTime nowLocal)
    {
        var visitBlocked = VisitBillingReadModel.Normalize(visit.Status) is "CANCELLED" or "NO_SHOW";
        batch.WalkInPaymentMethodByVisitId.TryGetValue(visit.Id, out var walkInPaymentMethod);

        var outstanding = new List<OutstandingCharge>();
        foreach (var charge in activeCharges)
        {
            var chargeType = ResolveJourneyChargeType(charge);
            if (chargeType == VisitChargeTypes.Medicine &&
                activePrescription is not null &&
                charge.PrescriptionId != activePrescription.Id)
            {
                continue;
            }

            var amount = charge.UnitPrice ?? 0m;
            if (amount <= 0m ||
                VisitBillingReadModel.Normalize(charge.PaymentRequirement) == "WAIVED")
            {
                continue;
            }

            var settlement = VisitBillingReadModel.Resolve(
                charge,
                effectiveAllocations,
                activeCharges,
                payments,
                nowLocal);
            if (settlement.Status is VisitJourneyDiagnosticPaymentStatuses.Cancelled or
                VisitJourneyDiagnosticPaymentStatuses.Waived)
            {
                continue;
            }

            var paid = ResolveChargePaidAmount(charge, effectiveAllocations, activeCharges, payments);
            var amountOutstanding = Math.Max(0m, amount - paid);
            if (amountOutstanding <= 0m)
                continue;

            outstanding.Add(new OutstandingCharge(
                charge,
                chargeType,
                amount,
                paid,
                amountOutstanding,
                settlement));
        }

        var examinationOutstanding = outstanding
            .Where(c => c.ChargeType == VisitChargeTypes.Examination)
            .ToList();
        var diagnosticOutstanding = outstanding
            .Where(c => c.ChargeType == VisitChargeTypes.Diagnostic)
            .ToList();
        var medicineOutstanding = outstanding
            .Where(c => c.ChargeType == VisitChargeTypes.Medicine)
            .ToList();
        var medicinePending = activePrescription is not null &&
                              IsHospitalPharmacyFulfillment(activePrescription.FulfillmentChoice) &&
                              (medicineOutstanding.Count > 0 || unpricedItems.Count > 0);

        string? stage = examinationOutstanding.Count > 0
            ? VisitJourneyPaymentStages.Examination
            : diagnosticOutstanding.Count > 0
                ? VisitJourneyPaymentStages.Diagnostic
                : medicinePending
                    ? VisitJourneyPaymentStages.Medicine
                    : null;

        IReadOnlyList<OutstandingCharge> stageCharges = stage switch
        {
            VisitJourneyPaymentStages.Examination => examinationOutstanding,
            VisitJourneyPaymentStages.Diagnostic => diagnosticOutstanding,
            VisitJourneyPaymentStages.Medicine => medicineOutstanding,
            _ => outstanding,
        };

        if (stage is null && outstanding.Count == 0 && !medicinePending)
            return null;

        var charges = new List<VisitJourneyPaymentChargeDto>(stageCharges.Count);
        foreach (var item in stageCharges)
        {
            charges.Add(new VisitJourneyPaymentChargeDto(
                ChargeId: item.Charge.Id,
                ChargeType: item.ChargeType,
                ServiceName: ResolveJourneyChargeServiceName(item.Charge, item.ChargeType, orders, batch),
                Amount: item.Amount,
                PaidAmount: item.PaidAmount,
                OutstandingAmount: item.OutstandingAmount,
                Status: ResolveJourneyPaymentChargeStatus(item),
                CanPayByQr: CanPayChargeByQr(item, orders, visitBlocked, walkInPaymentMethod)));
        }

        var qrAvailable = charges.Any(c => c.CanPayByQr);
        var reason = qrAvailable
            ? null
            : BuildJourneyPaymentReason(
                stage,
                stageCharges,
                unpricedItems,
                orders,
                visitBlocked,
                walkInPaymentMethod);

        return new VisitJourneyPaymentDto(
            Stage: stage,
            Charges: charges,
            TotalAmount: charges.Sum(c => c.Amount),
            PaidAmount: charges.Sum(c => c.PaidAmount),
            OutstandingAmount: charges.Sum(c => c.OutstandingAmount),
            QrAvailable: qrAvailable,
            QrEndpoint: $"/api/v1/visits/{Uri.EscapeDataString(visitCode)}/payments/qr",
            Reason: reason);
    }

    private static string ResolveJourneyChargeType(VisitCharge charge)
    {
        var chargeType = VisitBillingReadModel.Normalize(charge.ChargeType);
        if (chargeType == VisitChargeTypes.Medicine)
            return VisitChargeTypes.Medicine;
        if (chargeType == VisitChargeTypes.Diagnostic)
            return VisitChargeTypes.Diagnostic;
        if (chargeType == VisitChargeTypes.Examination)
            return VisitChargeTypes.Examination;

        return charge.DiagnosticOrderId.HasValue
            ? VisitChargeTypes.Diagnostic
            : VisitChargeTypes.Examination;
    }

    private static decimal ResolveChargePaidAmount(
        VisitCharge charge,
        IReadOnlyList<EffectiveChargeAllocation> effectiveAllocations,
        IReadOnlyList<VisitCharge> activeCharges,
        IReadOnlyList<Payment> payments)
    {
        var amount = charge.UnitPrice ?? 0m;
        var chargeAllocations = effectiveAllocations
            .Where(a => a.VisitChargeId == charge.Id)
            .ToList();
        var paidAllocations = chargeAllocations
            .Where(a =>
                VisitBillingReadModel.Normalize(a.Status) == PaymentAllocationStatuses.Paid ||
                VisitBillingReadModel.Normalize(a.Payment?.Status) == PaymentStatuses.Paid)
            .GroupBy(
                a => string.IsNullOrWhiteSpace(a.Payment?.PaymentCode)
                    ? $"id:{a.PaymentId}"
                    : $"code:{a.Payment!.PaymentCode}",
                StringComparer.Ordinal)
            .Select(group => group.OrderByDescending(a => a.AllocationId ?? a.PaymentId).First())
            .ToList();
        if (paidAllocations.Count > 0)
        {
            var paidFromAllocations = paidAllocations.Sum(a => a.AllocatedAmount ?? amount);
            return Math.Clamp(paidFromAllocations, 0m, amount);
        }

        var directPaid = payments
            .Where(p =>
                p.VisitChargeId == charge.Id &&
                VisitBillingReadModel.Normalize(p.Status) == PaymentStatuses.Paid)
            .GroupBy(VisitBillingReadModel.DedupePaymentKey, StringComparer.Ordinal)
            .Select(group => group.OrderByDescending(p => p.Id).First())
            .ToList();
        if (directPaid.Count > 0)
        {
            var paidFromPayments = directPaid.Sum(p => p.Amount ?? amount);
            return Math.Clamp(paidFromPayments, 0m, amount);
        }

        var legacyPaid = VisitBillingReadModel.FindLegacyPaidPayment(
            charge,
            effectiveAllocations,
            activeCharges,
            payments);
        if (legacyPaid is not null)
            return amount;

        return 0m;
    }

    private static string ResolveJourneyPaymentChargeStatus(OutstandingCharge item)
    {
        if (item.Settlement.Status == VisitJourneyDiagnosticPaymentStatuses.Cancelled)
            return VisitJourneyPaymentStatuses.Cancelled;
        if (item.Settlement.Status == VisitJourneyDiagnosticPaymentStatuses.Waived)
            return VisitJourneyPaymentStatuses.Waived;
        if (item.Settlement.Status == VisitJourneyDiagnosticPaymentStatuses.PaymentPending)
            return VisitJourneyPaymentStatuses.PaymentPending;
        if (item.PaidAmount > 0m)
            return VisitJourneyPaymentStatuses.Partial;
        return VisitJourneyPaymentStatuses.Unpaid;
    }

    private static bool CanPayChargeByQr(
        OutstandingCharge item,
        IReadOnlyList<DiagnosticOrder> orders,
        bool visitBlocked,
        string? walkInPaymentMethod)
    {
        if (visitBlocked)
            return false;

        // D1 / ADR-0063: medicine money is collected at the pharmacy counter by pharmacy staff.
        // The patient portal cannot mint a QR for a MEDICINE charge through the shared endpoint.
        if (item.ChargeType == VisitChargeTypes.Medicine)
            return false;

        if (item.Settlement.Status is not (VisitJourneyDiagnosticPaymentStatuses.Unpaid or
            VisitJourneyDiagnosticPaymentStatuses.PaymentPending))
        {
            return false;
        }

        if (item.ChargeType == VisitChargeTypes.Examination &&
            string.Equals(walkInPaymentMethod, "CASHIER", StringComparison.OrdinalIgnoreCase))
        {
            return false;
        }

        return item.ChargeType != VisitChargeTypes.Diagnostic ||
               IsDiagnosticChargePayableByQr(item.Charge, orders);
    }

    private static bool IsDiagnosticChargePayableByQr(
        VisitCharge charge,
        IReadOnlyList<DiagnosticOrder> orders)
    {
        if (!charge.DiagnosticOrderId.HasValue)
            return true;

        var order = orders.FirstOrDefault(o => o.Id == charge.DiagnosticOrderId.Value);
        if (order is null || VisitBillingReadModel.Normalize(order.Status) == "CANCELLED")
            return false;

        return VisitBillingReadModel.Normalize(order.SelectionStatus) is not
            (DiagnosticSelectionStatuses.Declined or
             DiagnosticSelectionStatuses.SkippedAfterPaid or
             DiagnosticSelectionStatuses.ReviewRequired);
    }

    private static string? ResolveJourneyChargeServiceName(
        VisitCharge charge,
        string chargeType,
        IReadOnlyList<DiagnosticOrder> orders,
        JourneyBatch batch)
    {
        if (chargeType == VisitChargeTypes.Medicine)
        {
            if (charge.MedicineId is long medicineId &&
                batch.MedicinesById.TryGetValue(medicineId, out var medicine))
            {
                return FormatMedicineName(medicine);
            }

            return "Thuốc kê đơn";
        }

        if (charge.ServiceId is long serviceId &&
            batch.ServicesById.TryGetValue(serviceId, out var service) &&
            !string.IsNullOrWhiteSpace(service.Name))
        {
            return service.Name.Trim();
        }

        if (charge.DiagnosticOrderId is long orderId)
        {
            var order = orders.FirstOrDefault(o => o.Id == orderId);
            if (order?.ServiceId is long orderServiceId &&
                batch.ServicesById.TryGetValue(orderServiceId, out var orderService) &&
                !string.IsNullOrWhiteSpace(orderService.Name))
            {
                return orderService.Name.Trim();
            }
        }

        return null;
    }

    private static string BuildJourneyPaymentReason(
        string? stage,
        IReadOnlyList<OutstandingCharge> stageCharges,
        IReadOnlyList<VisitJourneyUnpricedItemDto> unpricedItems,
        IReadOnlyList<DiagnosticOrder> orders,
        bool visitBlocked,
        string? walkInPaymentMethod)
    {
        if (visitBlocked)
            return "Lượt khám đã hủy hoặc không đến, không thể thanh toán.";

        if (stage == VisitJourneyPaymentStages.Medicine)
        {
            return unpricedItems.Count > 0
                ? "Đơn thuốc chưa có đủ giá thuốc, chưa thể thanh toán."
                : "Tiền thuốc được thanh toán tại quầy thuốc bệnh viện (tiền mặt hoặc VietQR do dược sĩ tạo).";
        }

        if (stageCharges.Count == 0)
            return "Chưa có khoản phí cần thanh toán.";

        if (stage == VisitJourneyPaymentStages.Examination &&
            string.Equals(walkInPaymentMethod, "CASHIER", StringComparison.OrdinalIgnoreCase))
        {
            return "Phí khám được thu tại quầy lễ tân.";
        }

        if (stage == VisitJourneyPaymentStages.Diagnostic &&
            stageCharges.Any(c => !IsDiagnosticChargePayableByQr(c.Charge, orders)))
        {
            return "Chỉ định cận lâm sàng đã hủy hoặc đang chờ xem xét, chưa thể thanh toán QR.";
        }

        return "Chưa thể tạo mã QR cho khoản phí này.";
    }

    private sealed record OutstandingCharge(
        VisitCharge Charge,
        string ChargeType,
        decimal Amount,
        decimal PaidAmount,
        decimal OutstandingAmount,
        VisitBillingReadModel.ChargeSettlement Settlement);

    private static VisitCharge? ResolveMedicineCharge(
        PrescriptionItem item,
        IReadOnlyList<VisitCharge> medicineCharges)
    {
        var byItem = medicineCharges.FirstOrDefault(c => c.PrescriptionItemId == item.Id);
        if (byItem is not null)
            return byItem;

        return item.MedicineId is long medicineId
            ? medicineCharges.FirstOrDefault(c =>
                c.PrescriptionItemId == null &&
                c.MedicineId == medicineId)
            : null;
    }

    private static string FormatMedicineName(Medicine? medicine)
    {
        var name = medicine?.Name?.Trim();
        return string.IsNullOrWhiteSpace(name) ? "Thuốc kê đơn" : name;
    }

    private static string? BuildDose(PrescriptionItem item)
    {
        var parts = new List<string>(3);
        if (item.SingleDoseQuantity is decimal singleDose && singleDose > 0m)
        {
            var quantity = FormatQuantity(singleDose);
            parts.Add(string.IsNullOrWhiteSpace(item.SingleDoseUnit)
                ? quantity
                : $"{quantity} {item.SingleDoseUnit.Trim()}");
        }

        if (!string.IsNullOrWhiteSpace(item.Frequency))
            parts.Add(item.Frequency.Trim());

        if (item.DurationDays is > 0)
            parts.Add($"{item.DurationDays.Value} ngày");

        return parts.Count == 0 ? null : string.Join(", ", parts);
    }

    private static string? BuildUsage(PrescriptionItem item)
    {
        if (!string.IsNullOrWhiteSpace(item.Instructions))
            return item.Instructions.Trim();

        return string.IsNullOrWhiteSpace(item.AdministrationRoute)
            ? null
            : item.AdministrationRoute.Trim();
    }

    private static string FormatQuantity(decimal value)
        => value == decimal.Truncate(value)
            ? decimal.ToInt64(value).ToString(CultureInfo.InvariantCulture)
            : value.ToString("0.###", CultureInfo.InvariantCulture);

    private static (string? Floor, string? Zone) ParseRoomLocation(string? location)
    {
        if (string.IsNullOrWhiteSpace(location))
            return (null, null);

        string? floor = null;
        string? zone = null;
        foreach (var raw in location.Split(
                     [',', '•', '|', ';'],
                     StringSplitOptions.TrimEntries | StringSplitOptions.RemoveEmptyEntries))
        {
            if (floor is null &&
                (raw.StartsWith("Tầng", StringComparison.OrdinalIgnoreCase) ||
                 raw.StartsWith("Floor", StringComparison.OrdinalIgnoreCase)))
            {
                floor = raw;
            }
            else if (zone is null &&
                     (raw.StartsWith("Khu", StringComparison.OrdinalIgnoreCase) ||
                      raw.StartsWith("Zone", StringComparison.OrdinalIgnoreCase) ||
                      raw.StartsWith("Block", StringComparison.OrdinalIgnoreCase)))
            {
                zone = raw;
            }
        }

        return (floor, zone);
    }

    private static string? FirstNonBlank(params string?[] candidates)
        => candidates.FirstOrDefault(candidate => !string.IsNullOrWhiteSpace(candidate))?.Trim();

    private static bool IsHospitalPharmacyFulfillment(string? fulfillmentChoice)
    {
        if (string.IsNullOrWhiteSpace(fulfillmentChoice))
            return true;

        return VisitBillingReadModel.Normalize(fulfillmentChoice) is "HOSPITAL" or "HOSPITAL_PHARMACY";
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
        IReadOnlyDictionary<long, List<PrescriptionItem>> PrescriptionItemsByPrescriptionId,
        IReadOnlyDictionary<long, Medicine> MedicinesById,
        IReadOnlyDictionary<long, PharmacyPaymentSummaryDto> PaymentSummariesByPrescriptionId,
        IReadOnlyDictionary<long, VisitJourneyCounterDto> PharmacyCountersByHospitalId,
        IReadOnlyDictionary<long, long> HospitalIdByVisitId,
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
        IReadOnlyDictionary<long, DateOnly?> DateOfBirthByVisitId,
        IReadOnlyDictionary<long, string?> WalkInPaymentMethodByVisitId,
        IReadOnlyDictionary<long, CrossDayVisitPolicySnapshot> PolicyByHospitalId);
}
