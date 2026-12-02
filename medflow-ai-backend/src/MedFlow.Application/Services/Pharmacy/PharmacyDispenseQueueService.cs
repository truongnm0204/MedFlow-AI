using System.Globalization;
using MedFlow.Application.Common.Time;
using MedFlow.Application.DTOs.Pharmacy;
using MedFlow.Application.Interfaces.Persistence;
using MedFlow.Application.Interfaces.Services;
using MedFlow.Application.Services.Pharmacy;
using MedFlow.Application.Services.Visits;
using MedFlow.Domain.Constants;
using MedFlow.Domain.Entities;
using MedFlow.Domain.Exceptions;
using Microsoft.EntityFrameworkCore;

namespace MedFlow.Application.Services.Pharmacy;

/// <summary>
/// Server-side paginated pharmacy workbench queue. Every filter/count is translated to SQL:
/// no full-table load, no in-memory filtering, no per-prescription medicine lines in the payload.
/// </summary>
public sealed class PharmacyDispenseQueueService : IPharmacyDispenseQueueService
{
    public const string TabAll = "ALL";
    public const string TabToPay = "CHO_THANH_TOAN";
    public const string TabToPrepare = "CHO_SOAN";
    public const string TabPreparing = "DANG_SOAN";
    public const string TabReady = "SAN_SANG_PHAT";
    public const string TabDispensed = "DA_PHAT";

    public const string SortTicket = "ticket";
    public const string SortPrescribed = "prescribed";

    private static readonly string[] TabCodes =
        [TabAll, TabToPay, TabToPrepare, TabPreparing, TabReady, TabDispensed];

    private static readonly HashSet<string> ValidStatuses = new(StringComparer.OrdinalIgnoreCase)
    {
        "PENDING", "PREPARING", "READY", "DISPENSED",
    };

    private static readonly HashSet<string> ValidPaymentStatuses = new(StringComparer.OrdinalIgnoreCase)
    {
        PrescriptionPaymentSummaryReader.StatusUnpaid,
        PrescriptionPaymentSummaryReader.StatusPartial,
        PrescriptionPaymentSummaryReader.StatusPaid,
        PrescriptionPaymentSummaryReader.StatusUnpriced,
    };

    private readonly IApplicationDbContext _db;
    private readonly TimeProvider _timeProvider;
    private readonly IPharmacyAccessGuard _accessGuard;
    private readonly IPrescriptionPaymentSummaryReader _paymentReader;

    public PharmacyDispenseQueueService(
        IApplicationDbContext db,
        TimeProvider? timeProvider = null,
        IPharmacyAccessGuard? accessGuard = null,
        IPrescriptionPaymentSummaryReader? paymentReader = null)
    {
        _db = db;
        _timeProvider = timeProvider ?? TimeProvider.System;
        _accessGuard = accessGuard ?? new PharmacyAccessGuard(db);
        _paymentReader = paymentReader ?? new PrescriptionPaymentSummaryReader(db);
    }

    public async Task<PharmacyQueueResponseDto> GetQueueAsync(
        long actorUserId,
        GetPharmacyDispenseQueueRequest request,
        CancellationToken ct = default)
    {
        ArgumentNullException.ThrowIfNull(request);

        var tab = NormalizeTab(request.Tab);
        var paymentFilter = NormalizePaymentFilter(request.PaymentStatus);
        var statusFilter = NormalizeStatusFilter(request.Status);
        var sort = NormalizeSort(request.Sort);

        if (request.Page < 1)
        {
            throw new ValidationException("Trang phải lớn hơn hoặc bằng 1.");
        }

        if (request.PageSize is < 1 or > 100)
        {
            throw new ValidationException("Số lượng mục trên mỗi trang phải từ 1 đến 100.");
        }

        if (request.Page > int.MaxValue / request.PageSize)
        {
            throw new ValidationException("Trang vượt quá phạm vi hỗ trợ.");
        }

        var keyword = string.IsNullOrWhiteSpace(request.Keyword) ? null : request.Keyword.Trim();
        if (keyword is { Length: > 100 })
        {
            throw new ValidationException("Từ khóa tìm kiếm không được vượt quá 100 ký tự.");
        }

        var nowUtc = _timeProvider.GetUtcNow().UtcDateTime;
        var today = HospitalClock.GetToday(_timeProvider);
        var access = await _accessGuard.RequireAsync(actorUserId, PermissionCodes.MedicineDispense, nowUtc, ct);

        var baseQuery = ApplyAdvancedFilters(
            BuildBaseQuery(access.HospitalId),
            keyword,
            paymentFilter,
            statusFilter);

        // One grouped scan produces every tab/payment count. The payment category is computed once
        // per row instead of repeating the paid/allocation aggregate inside every COUNT filter.
        var countDate = request.Date ?? today;
        var countStart = countDate.ToDateTime(TimeOnly.MinValue);
        var countEnd = countStart.AddDays(1);
        var categoryCounts = await baseQuery
            .GroupBy(r => new
            {
                r.RawStatus,
                PaymentCategory =
                    ((r.ChargeCount == 0 && r.ItemCount > 0) || r.HasUnpricedCharge || r.ChargeCount < r.ItemCount)
                        ? PrescriptionPaymentSummaryReader.StatusUnpriced
                        : (r.ChargeTotal == 0m || r.PaidTotal >= r.ChargeTotal)
                            ? PrescriptionPaymentSummaryReader.StatusPaid
                            : r.PaidTotal > 0m
                                ? PrescriptionPaymentSummaryReader.StatusPartial
                                : PrescriptionPaymentSummaryReader.StatusUnpaid,
                DispensedInRange =
                    r.RawStatus != null && r.RawStatus.ToUpper() == "DISPENSED" &&
                    r.LatestDispenseAt.HasValue &&
                    r.LatestDispenseAt >= countStart &&
                    r.LatestDispenseAt < countEnd,
            })
            .Select(g => new
            {
                g.Key.RawStatus,
                g.Key.PaymentCategory,
                g.Key.DispensedInRange,
                Count = g.Count(),
            })
            .ToListAsync(ct);

        static bool IsRawStatus(string? status, string expected) =>
            status != null && status.ToUpperInvariant() == expected;

        static bool IsDispensed(string? status) => IsRawStatus(status, "DISPENSED");

        int CountPayment(string category) =>
            categoryCounts
                .Where(x => x.PaymentCategory == category)
                .Sum(x => x.Count);

        int CountPaidTab(string rawStatus) =>
            categoryCounts
                .Where(x => IsRawStatus(x.RawStatus, rawStatus) &&
                            x.PaymentCategory == PrescriptionPaymentSummaryReader.StatusPaid)
                .Sum(x => x.Count);

        var allCount = categoryCounts.Sum(x => x.Count);
        var dispensedAll = categoryCounts
            .Where(x => IsDispensed(x.RawStatus))
            .Sum(x => x.Count);
        var dispensedInRange = categoryCounts
            .Where(x => IsDispensed(x.RawStatus) && x.DispensedInRange)
            .Sum(x => x.Count);
        var dispensedCount = request.IncludeDispensedHistory ? dispensedAll : dispensedInRange;
        var toPayCount = categoryCounts
            .Where(x => !IsDispensed(x.RawStatus) &&
                        x.PaymentCategory != PrescriptionPaymentSummaryReader.StatusPaid)
            .Sum(x => x.Count);

        var byStatus = new Dictionary<string, int>(StringComparer.Ordinal)
        {
            [TabToPay] = toPayCount,
            [TabToPrepare] = CountPaidTab("ISSUED"),
            [TabPreparing] = CountPaidTab("PREPARING"),
            [TabReady] = CountPaidTab("READY"),
            [TabDispensed] = dispensedCount,
        };
        var byPayment = new Dictionary<string, int>(StringComparer.Ordinal)
        {
            [PrescriptionPaymentSummaryReader.StatusUnpriced] =
                CountPayment(PrescriptionPaymentSummaryReader.StatusUnpriced),
            [PrescriptionPaymentSummaryReader.StatusPaid] =
                CountPayment(PrescriptionPaymentSummaryReader.StatusPaid),
            [PrescriptionPaymentSummaryReader.StatusPartial] =
                CountPayment(PrescriptionPaymentSummaryReader.StatusPartial),
            [PrescriptionPaymentSummaryReader.StatusUnpaid] =
                CountPayment(PrescriptionPaymentSummaryReader.StatusUnpaid),
        };

        var pageQuery = ApplyTab(baseQuery, tab, request.Date ?? today, request.IncludeDispensedHistory);
        var totalCount = tab == TabAll ? allCount : byStatus.GetValueOrDefault(tab, 0);

        var rows = sort == SortPrescribed
            ? await pageQuery
                .OrderByDescending(r => r.IssuedAt ?? r.CreatedAt)
                .ThenByDescending(r => r.PrescriptionId)
                .Skip((request.Page - 1) * request.PageSize)
                .Take(request.PageSize)
                .ToListAsync(ct)
            : await pageQuery
                .OrderBy(r => r.TicketNumber == null ? 1 : 0)
                .ThenBy(r => r.TicketNumber)
                .ThenBy(r => r.IssuedAt ?? r.CreatedAt)
                .ThenBy(r => r.PrescriptionId)
                .Skip((request.Page - 1) * request.PageSize)
                .Take(request.PageSize)
                .ToListAsync(ct);

        var prescriptionIds = rows.Select(r => r.PrescriptionId).ToList();
        var paymentSummaries = await _paymentReader.LoadAsync(prescriptionIds, ct);

        // Only the 20 requested rows need dispense/queue/reservation detail: batch-load it after the
        // paged ID set is known instead of running correlated subqueries for every queued prescription.
        var dispensesById = await LoadLatestDispensesAsync(prescriptionIds, ct);
        var queueEntriesById = await LoadLatestQueueEntriesAsync(rows, ct);
        var reservationsById = await LoadActiveReservationStatsAsync(prescriptionIds, ct);
        foreach (var row in rows)
        {
            if (dispensesById.TryGetValue(row.PrescriptionId, out var dispense))
            {
                row.LatestDispenseStatus = dispense.Status;
                row.LatestDispenseAt = dispense.At;
            }

            if (queueEntriesById.TryGetValue(row.PrescriptionId, out var queueEntry))
            {
                row.QueueEntryId = queueEntry.Id;
                row.QueueNumber = queueEntry.QueueNumber;
                row.QueueStatus = queueEntry.Status;
                row.ManualPriority = queueEntry.ManualPriority;
                row.QueueDate = queueEntry.QueueDate;
            }

            if (reservationsById.TryGetValue(row.PrescriptionId, out var reservation))
            {
                row.ReservationActiveCount = reservation.ActiveCount;
                row.ReservationPaidHold = reservation.PaidHold;
                row.ReservationExpiresAt = reservation.ExpiresAt;
            }
        }

        var doctorIds = rows
            .Select(r => r.PrescribingDoctorId ?? r.AssignedDoctorId)
            .Where(id => id.HasValue)
            .Select(id => id!.Value)
            .Distinct()
            .ToList();

        var doctorsById = doctorIds.Count == 0
            ? new Dictionary<long, Doctor>()
            : (await _db.Doctors.AsNoTracking()
                .Include(d => d.Staff)
                .Where(d => doctorIds.Contains(d.Id))
                .ToListAsync(ct))
                .ToDictionary(d => d.Id);

        var roomIds = rows
            .Where(r => r.ExaminationRoomId.HasValue)
            .Select(r => r.ExaminationRoomId!.Value)
            .Distinct()
            .ToList();

        var roomsById = roomIds.Count == 0
            ? new Dictionary<long, HospitalRoom>()
            : (await _db.HospitalRooms.AsNoTracking()
                .Include(r => r.Department)
                .Where(r => roomIds.Contains(r.Id))
                .ToListAsync(ct))
                .ToDictionary(r => r.Id);

        var nowLocalUnspecified = DateTime.SpecifyKind(nowUtc, DateTimeKind.Unspecified);
        var canCollectPaymentPermission = access.PermissionCodes.Contains(PermissionCodes.PaymentCollect);

        var items = rows.Select(row =>
        {
            var doctorId = row.PrescribingDoctorId ?? row.AssignedDoctorId;
            var doctor = doctorId.HasValue && doctorsById.TryGetValue(doctorId.Value, out var foundDoctor)
                ? foundDoctor
                : null;
            var room = row.ExaminationRoomId.HasValue && roomsById.TryGetValue(row.ExaminationRoomId.Value, out var foundRoom)
                ? foundRoom
                : null;

            var payment = paymentSummaries.GetValueOrDefault(row.PrescriptionId)
                ?? BuildFallbackPayment(row);

            var effectiveStatus = ResolveEffectiveStatus(row.RawStatus, row.LatestDispenseStatus);
            var isDispensed = effectiveStatus == "DISPENSED";
            var isPaid = payment.Status == PrescriptionPaymentSummaryReader.StatusPaid;
            var isUnpriced = payment.Status == PrescriptionPaymentSummaryReader.StatusUnpriced;

            var holdExpired = !isDispensed &&
                              effectiveStatus == "READY" &&
                              (row.ReservationActiveCount == 0 ||
                               (!row.ReservationPaidHold &&
                                row.ReservationExpiresAt is DateTime expiry &&
                                expiry <= nowLocalUnspecified));

            var canCollectPayment = !isDispensed &&
                                    !isUnpriced &&
                                    payment.Status is PrescriptionPaymentSummaryReader.StatusUnpaid or PrescriptionPaymentSummaryReader.StatusPartial &&
                                    canCollectPaymentPermission;

            var canPrepare = !isDispensed &&
                             isPaid &&
                             effectiveStatus is "PENDING" or "PREPARING";

            var canDispense = !isDispensed &&
                              isPaid &&
                              effectiveStatus == "READY" &&
                              !holdExpired;

            var (blockedCode, blockedMessage) = ResolveBlockedReason(
                isDispensed, payment.Status, effectiveStatus, holdExpired);

            var age = row.DateOfBirth is DateOnly dob ? Math.Max(0, today.Year - dob.Year) : 0;
            var ticketNo = row.QueueNumber is int queueNumber
                ? $"P{queueNumber.ToString("D3", CultureInfo.InvariantCulture)}"
                : null;

            // Priority is the effective clinical priority of the linked queue entry (age rules included);
            // ManualPriority is the raw stored flag. No queue entry -> both null.
            var manualPriority = string.IsNullOrWhiteSpace(row.ManualPriority)
                ? null
                : row.ManualPriority.Trim();
            var priority = row.QueueEntryId.HasValue
                ? ClinicalQueueRules.ResolveEffectivePriority(
                    manualPriority,
                    row.DateOfBirth,
                    row.QueueDate ?? today)
                : null;

            return new PharmacyQueueItemDto(
                PrescriptionId: row.PrescriptionId,
                PrescriptionCode: row.PrescriptionCode ?? $"RX-{row.PrescriptionId:D6}",
                VisitId: row.VisitId,
                VisitCode: row.VisitCode ?? $"VIS-{row.VisitId:D6}",
                PatientId: row.PatientId ?? 0,
                PatientCode: row.PatientCode ?? string.Empty,
                PatientName: row.PatientName ?? "Bệnh nhân",
                Gender: row.Gender,
                DateOfBirth: row.DateOfBirth,
                Age: age,
                PrescribingDoctor: FormatDoctorDisplayName(doctor),
                DepartmentRoom: FormatDepartmentRoom(room, row.VisitCode),
                QueueEntryId: row.QueueEntryId,
                QueueNumber: row.QueueNumber,
                TicketNo: ticketNo,
                QueueStatus: row.QueueStatus,
                PrescribedAt: row.IssuedAt ?? row.CreatedAt,
                ItemCount: row.ItemCount,
                Status: effectiveStatus,
                Tab: ResolveTab(effectiveStatus, payment.Status),
                Payment: payment,
                ReservationExpiresAt: row.ReservationExpiresAt,
                IsHoldExpired: holdExpired,
                CanCollectPayment: canCollectPayment,
                CanPrepare: canPrepare,
                CanDispense: canDispense,
                Steps: BuildQueueSteps(effectiveStatus, payment.Status, canDispense),
                BlockedReasonCode: blockedCode,
                BlockedReasonMessage: blockedMessage,
                Priority: priority,
                ManualPriority: manualPriority);
        }).ToList();

        return new PharmacyQueueResponseDto(
            Items: items,
            TotalCount: totalCount,
            Page: request.Page,
            PageSize: request.PageSize,
            Counts: new PharmacyQueueCountsDto(
                All: allCount,
                ByTab: byStatus,
                ByPayment: byPayment),
            GeneratedAtUtc: nowUtc);
    }

    private IQueryable<QueueRow> BuildBaseQuery(long hospitalId)
    {
        // Per-prescription aggregates are grouped once directly from child tables and joined by
        // prescription_id. (Grouping over prescriptions LEFT JOIN charges gave the planner a rows=1
        // estimate and made it nested-loop/rescan the payment aggregate for every queued row.)
        var chargeStats = _db.VisitCharges.AsNoTracking()
            .Where(c => c.PrescriptionId.HasValue)
            .GroupBy(c => c.PrescriptionId!.Value)
            .Select(g => new
            {
                PrescriptionId = g.Key,
                AllRowCount = g.Count(),
                ChargeRowCount = g.Count(c =>
                    c.ChargeType != null &&
                    c.ChargeType.ToUpper() == "MEDICINE" &&
                    (c.Status == null || c.Status.ToUpper() == "ACTIVE")),
                UnpricedCount = g.Count(c =>
                    c.ChargeType != null &&
                    c.ChargeType.ToUpper() == "MEDICINE" &&
                    (c.Status == null || c.Status.ToUpper() == "ACTIVE") &&
                    (c.UnitPrice == null || c.MedicineUnitPrice == null)),
                Total = g.Sum(c =>
                    c.ChargeType != null &&
                    c.ChargeType.ToUpper() == "MEDICINE" &&
                    (c.Status == null || c.Status.ToUpper() == "ACTIVE")
                        ? (decimal?)(c.UnitPrice ?? 0m)
                        : 0m) ?? 0m,
            });

        // A prescription line is unpriced when no ACTIVE MEDICINE charge snapshots its price, either
        // through its own item charge or through the legacy medicine-id fallback charge. Counted in
        // the same grouped scan as the item count (no per-prescription correlated projection).
        var itemStats = _db.PrescriptionItems.AsNoTracking()
            .Where(i => i.PrescriptionId.HasValue)
            .GroupBy(i => i.PrescriptionId!.Value)
            .Select(g => new
            {
                PrescriptionId = g.Key,
                ItemRowCount = g.Count(),
                UnpricedLineCount = g.Count(i =>
                    !_db.VisitCharges.Any(c =>
                        c.PrescriptionId == i.PrescriptionId &&
                        c.ChargeType != null &&
                        c.ChargeType.ToUpper() == "MEDICINE" &&
                        (c.Status == null || c.Status.ToUpper() == "ACTIVE") &&
                        ((c.PrescriptionItemId.HasValue && c.PrescriptionItemId == i.Id) ||
                         (!c.PrescriptionItemId.HasValue &&
                          c.MedicineId.HasValue &&
                          i.MedicineId.HasValue &&
                          c.MedicineId == i.MedicineId)) &&
                        c.UnitPrice != null &&
                        c.MedicineUnitPrice != null)),
            });

        var query = _db.Prescriptions.AsNoTracking()
            .Join(_db.Visits.AsNoTracking(), p => p.VisitId, v => v.Id, (p, v) => new { p, v })
            .Join(_db.Patients.AsNoTracking(), x => x.v.PatientId, pt => (long?)pt.Id,
                (x, pt) => new { x.p, x.v, pt })
            .Join(itemStats, x => x.p.Id, i => i.PrescriptionId,
                (x, i) => new { x.p, x.v, x.pt, itemStat = i })
            .LeftJoin(chargeStats, x => x.p.Id, cs => cs.PrescriptionId,
                (x, cs) => new
                {
                    x.p,
                    x.v,
                    x.pt,
                    x.itemStat,
                    ChargeAllRowCount = (int?)cs!.AllRowCount,
                    ChargeRowCount = (int?)cs.ChargeRowCount,
                    ChargeUnpricedCount = (int?)cs.UnpricedCount,
                    ChargeTotal = (decimal?)cs.Total,
                })
            .Where(x =>
                x.p.FulfillmentChoice != null &&
                (x.p.FulfillmentChoice.ToUpper() == "HOSPITAL" ||
                 x.p.FulfillmentChoice.ToUpper() == "HOSPITAL_PHARMACY") &&
                x.p.Status != null &&
                (x.p.Status.ToUpper() == "ISSUED" ||
                 x.p.Status.ToUpper() == "PREPARING" ||
                 x.p.Status.ToUpper() == "READY" ||
                 x.p.Status.ToUpper() == "DISPENSED") &&
                (x.v.Status == null ||
                 (x.v.Status.ToUpper() != "CANCELLED" && x.v.Status.ToUpper() != "NO_SHOW")) &&
                (_db.HospitalRooms.Any(r => r.Id == x.v.ExaminationRoomId && r.HospitalId == hospitalId) ||
                 _db.Doctors.Any(d => d.Id == x.v.AssignedDoctorId && d.HospitalId == hospitalId) ||
                 (x.p.PrescribingDoctorId.HasValue &&
                  _db.Doctors.Any(d => d.Id == x.p.PrescribingDoctorId.Value && d.HospitalId == hospitalId))) &&
                !_db.Prescriptions.Any(replacement =>
                    replacement.ReplacesPrescriptionId == x.p.Id &&
                    replacement.Status != null &&
                    replacement.Status.ToUpper() != "CANCELLED") &&
                !_db.PrescriptionItems.Any(item =>
                    item.PrescriptionId == x.p.Id &&
                    (!item.MedicineId.HasValue ||
                     !_db.Medicines.Any(m => m.Id == item.MedicineId.Value && m.HospitalId == hospitalId))) &&
                // A prescription is in scope only when it has no charges at all or at least one
                // ACTIVE MEDICINE charge; other charge statuses are excluded from every aggregate.
                (x.ChargeAllRowCount == null ||
                 x.ChargeAllRowCount == 0 ||
                 x.ChargeRowCount > 0))
            .Select(x => new QueueRow
            {
                PrescriptionId = x.p.Id,
                PrescriptionCode = x.p.PrescriptionCode,
                VisitId = x.v.Id,
                VisitCode = x.v.VisitCode,
                PatientId = x.pt.Id,
                PatientCode = x.pt.PatientCode,
                PatientName = x.pt.FullName,
                Gender = x.pt.Gender,
                DateOfBirth = x.pt.DateOfBirth,
                PrescribingDoctorId = x.p.PrescribingDoctorId,
                AssignedDoctorId = x.v.AssignedDoctorId,
                ExaminationRoomId = x.v.ExaminationRoomId,
                IssuedAt = x.p.IssuedAt,
                CreatedAt = x.p.CreatedAt,
                ItemCount = x.itemStat.ItemRowCount,
                ChargeCount = x.ChargeRowCount ?? 0,
                HasUnpricedCharge = (x.ChargeUnpricedCount ?? 0) > 0 || x.itemStat.UnpricedLineCount > 0,
                ChargeTotal = x.ChargeTotal ?? 0m,
                PaidTotal = ((from charge in _db.VisitCharges.AsNoTracking()
                              join allocation in _db.PaymentAllocations.AsNoTracking()
                                  on charge.Id equals allocation.VisitChargeId
                              join payment in _db.Payments.AsNoTracking()
                                  on allocation.PaymentId equals payment.Id
                              where charge.PrescriptionId == x.p.Id &&
                                    charge.ChargeType != null &&
                                    charge.ChargeType.ToUpper() == "MEDICINE" &&
                                    (charge.Status == null || charge.Status.ToUpper() == "ACTIVE") &&
                                    allocation.Status != null &&
                                    allocation.Status.ToUpper() == "PAID" &&
                                    payment.Status != null &&
                                    payment.Status.ToUpper() == "PAID"
                              select (decimal?)allocation.AllocatedAmount).Sum()) ?? 0m,
                LatestDispenseAt = _db.MedicationDispenses.AsNoTracking()
                    .Where(md => md.PrescriptionId == x.p.Id)
                    .OrderByDescending(md => md.DispensedAt ?? md.PreparedAt)
                    .ThenByDescending(md => md.Id)
                    .Select(md => md.DispensedAt ?? md.PreparedAt)
                    .FirstOrDefault(),
                TicketNumber = _db.QueueEntries.AsNoTracking()
                    .Where(q =>
                        q.VisitId == x.v.Id &&
                        q.QueueType != null &&
                        q.QueueType.ToUpper() == "PHARMACY" &&
                        (q.PrescriptionId == null || q.PrescriptionId == x.p.Id))
                    .OrderByDescending(q =>
                        q.Status != null &&
                        (q.Status.ToUpper() == "WAITING" ||
                         q.Status.ToUpper() == "READY" ||
                         q.Status.ToUpper() == "CALLED" ||
                         q.Status.ToUpper() == "IN_PROGRESS" ||
                         q.Status.ToUpper() == "IN_CONSULTATION" ||
                         q.Status.ToUpper() == "SERVING")
                            ? 1
                            : 0)
                    .ThenByDescending(q => q.Id)
                    .Select(q => (int?)q.QueueNumber)
                    .FirstOrDefault(),
                RawStatus = x.p.Status,
            });

        return query;
    }

    private async Task<Dictionary<long, LatestDispenseRow>> LoadLatestDispensesAsync(
        IReadOnlyCollection<long> prescriptionIds,
        CancellationToken ct)
    {
        if (prescriptionIds.Count == 0)
        {
            return new Dictionary<long, LatestDispenseRow>();
        }

        var rows = await _db.MedicationDispenses.AsNoTracking()
            .Where(md => md.PrescriptionId.HasValue && prescriptionIds.Contains(md.PrescriptionId.Value))
            .Select(md => new
            {
                PrescriptionId = md.PrescriptionId!.Value,
                md.Id,
                md.Status,
                At = md.DispensedAt ?? md.PreparedAt,
            })
            .ToListAsync(ct);

        // Mirrors SQL ORDER BY COALESCE(dispensed_at, prepared_at) DESC, id DESC (NULLs first).
        return rows
            .GroupBy(r => r.PrescriptionId)
            .ToDictionary(
                g => g.Key,
                g => g
                    .OrderBy(r => r.At.HasValue ? 1 : 0)
                    .ThenByDescending(r => r.At)
                    .ThenByDescending(r => r.Id)
                    .Select(r => new LatestDispenseRow(r.Status, r.At))
                    .First());
    }

    private async Task<Dictionary<long, LatestQueueEntryRow>> LoadLatestQueueEntriesAsync(
        IReadOnlyCollection<QueueRow> rows,
        CancellationToken ct)
    {
        if (rows.Count == 0)
        {
            return new Dictionary<long, LatestQueueEntryRow>();
        }

        var visitIds = rows.Select(r => r.VisitId).Distinct().ToList();
        var prescriptionIds = rows.Select(r => r.PrescriptionId).Distinct().ToList();
        var entries = await _db.QueueEntries.AsNoTracking()
            .Where(q =>
                q.VisitId.HasValue &&
                visitIds.Contains(q.VisitId.Value) &&
                q.QueueType != null &&
                q.QueueType.ToUpper() == "PHARMACY" &&
                (q.PrescriptionId == null ||
                 (q.PrescriptionId.HasValue && prescriptionIds.Contains(q.PrescriptionId.Value))))
            .Select(q => new { q.Id, q.VisitId, q.PrescriptionId, q.QueueNumber, q.Status, q.ManualPriority, q.QueueDate })
            .ToListAsync(ct);

        var result = new Dictionary<long, LatestQueueEntryRow>();
        foreach (var row in rows)
        {
            var match = entries
                .Where(e => e.VisitId == row.VisitId &&
                            (e.PrescriptionId == row.PrescriptionId || e.PrescriptionId == null))
                .OrderByDescending(e => e.Id)
                .FirstOrDefault();
            if (match is not null)
            {
                result[row.PrescriptionId] = new LatestQueueEntryRow(
                    match.Id,
                    match.QueueNumber,
                    match.Status,
                    match.ManualPriority,
                    match.QueueDate);
            }
        }

        return result;
    }

    private async Task<Dictionary<long, ReservationStatsRow>> LoadActiveReservationStatsAsync(
        IReadOnlyCollection<long> prescriptionIds,
        CancellationToken ct)
    {
        if (prescriptionIds.Count == 0)
        {
            return new Dictionary<long, ReservationStatsRow>();
        }

        var rows = await _db.MedicineStockReservations.AsNoTracking()
            .Where(r => prescriptionIds.Contains(r.PrescriptionId) &&
                        r.Status == StockReservationStatuses.Active)
            .Select(r => new { r.PrescriptionId, r.IsPaidHold, r.ExpiresAt })
            .ToListAsync(ct);

        return rows
            .GroupBy(r => r.PrescriptionId)
            .ToDictionary(
                g => g.Key,
                g => new ReservationStatsRow(
                    g.Count(),
                    g.Any(r => r.IsPaidHold),
                    g.Max(r => (DateTime?)r.ExpiresAt)));
    }

    private static IQueryable<QueueRow> ApplyAdvancedFilters(
        IQueryable<QueueRow> query,
        string? keyword,
        string? paymentFilter,
        string? statusFilter)
    {
        if (!string.IsNullOrWhiteSpace(keyword))
        {
            var upper = keyword.ToUpperInvariant();
            query = query.Where(r =>
                (r.PrescriptionCode != null && r.PrescriptionCode.ToUpper().Contains(upper)) ||
                (r.VisitCode != null && r.VisitCode.ToUpper().Contains(upper)) ||
                (r.PatientCode != null && r.PatientCode.ToUpper().Contains(upper)) ||
                (r.PatientName != null && r.PatientName.ToUpper().Contains(upper)));
        }

        if (paymentFilter is not null)
        {
            query = ApplyPaymentFilter(query, paymentFilter);
        }

        if (statusFilter is not null)
        {
            var rawStatus = statusFilter == "PENDING" ? "ISSUED" : statusFilter;
            query = query.Where(r =>
                r.RawStatus != null && r.RawStatus.ToUpper() == rawStatus);
        }

        return query;
    }

    private static IQueryable<QueueRow> ApplyTab(
        IQueryable<QueueRow> query,
        string tab,
        DateOnly date,
        bool includeDispensedHistory)
    {
        if (tab == TabAll)
        {
            return query;
        }

        if (tab == TabToPay)
        {
            return WhereNotPaid(query.Where(r => r.RawStatus == null || r.RawStatus.ToUpper() != "DISPENSED"));
        }

        if (tab == TabToPrepare)
        {
            return WherePaid(query.Where(r => r.RawStatus != null && r.RawStatus.ToUpper() == "ISSUED"));
        }

        if (tab == TabPreparing)
        {
            return WherePaid(query.Where(r => r.RawStatus != null && r.RawStatus.ToUpper() == "PREPARING"));
        }

        if (tab == TabReady)
        {
            return WherePaid(query.Where(r => r.RawStatus != null && r.RawStatus.ToUpper() == "READY"));
        }

        var start = date.ToDateTime(TimeOnly.MinValue);
        var end = start.AddDays(1);
        query = query.Where(r => r.RawStatus != null && r.RawStatus.ToUpper() == "DISPENSED");

        if (!includeDispensedHistory)
        {
            query = query.Where(r =>
                r.LatestDispenseAt.HasValue &&
                r.LatestDispenseAt >= start &&
                r.LatestDispenseAt < end);
        }

        return query;
    }

    private static IQueryable<QueueRow> ApplyPaymentFilter(IQueryable<QueueRow> query, string paymentStatus)
    {
        if (paymentStatus == PrescriptionPaymentSummaryReader.StatusPaid)
        {
            return WherePaid(query);
        }

        if (paymentStatus == PrescriptionPaymentSummaryReader.StatusUnpriced)
        {
            return query.Where(r =>
                (r.ChargeCount == 0 && r.ItemCount > 0) ||
                r.HasUnpricedCharge ||
                r.ChargeCount < r.ItemCount);
        }

        if (paymentStatus == PrescriptionPaymentSummaryReader.StatusPartial)
        {
            return query.Where(r =>
                !((r.ChargeCount == 0 && r.ItemCount > 0) || r.HasUnpricedCharge || r.ChargeCount < r.ItemCount) &&
                r.ChargeTotal > 0m &&
                r.PaidTotal > 0m &&
                r.PaidTotal < r.ChargeTotal);
        }

        return query.Where(r =>
            !((r.ChargeCount == 0 && r.ItemCount > 0) || r.HasUnpricedCharge || r.ChargeCount < r.ItemCount) &&
            r.ChargeTotal > 0m &&
            r.PaidTotal == 0m);
    }

    private static IQueryable<QueueRow> WherePaid(IQueryable<QueueRow> query) =>
        query.Where(r =>
            !((r.ChargeCount == 0 && r.ItemCount > 0) || r.HasUnpricedCharge || r.ChargeCount < r.ItemCount) &&
            (r.ChargeTotal == 0m || r.PaidTotal >= r.ChargeTotal));

    private static IQueryable<QueueRow> WhereNotPaid(IQueryable<QueueRow> query) =>
        query.Where(r =>
            ((r.ChargeCount == 0 && r.ItemCount > 0) || r.HasUnpricedCharge || r.ChargeCount < r.ItemCount) ||
            !(r.ChargeTotal == 0m || r.PaidTotal >= r.ChargeTotal));

    private static PharmacyPaymentSummaryDto BuildFallbackPayment(QueueRow row)
    {
        var status = ResolvePaymentStatus(row);
        return new PharmacyPaymentSummaryDto(
            status,
            row.ChargeTotal,
            row.PaidTotal,
            Math.Max(0m, row.ChargeTotal - row.PaidTotal),
            status == PrescriptionPaymentSummaryReader.StatusUnpriced,
            PrescriptionPaymentSummaryReader.CurrencyVnd,
            null,
            null,
            row.ChargeCount,
            0);
    }

    private static IReadOnlyList<PharmacyQueueStepSummaryDto> BuildQueueSteps(
        string effectiveStatus,
        string paymentStatus,
        bool canDispense)
    {
        var paid = paymentStatus == PrescriptionPaymentSummaryReader.StatusPaid;
        var prepared = effectiveStatus is "READY" or "DISPENSED";
        var dispensed = effectiveStatus == "DISPENSED";

        return
        [
            new PharmacyQueueStepSummaryDto(
                "review-payment",
                paid ? "COMPLETED" : "CURRENT",
                paid),
            new PharmacyQueueStepSummaryDto(
                "prepare-fefo",
                prepared ? "COMPLETED" : paid ? "CURRENT" : "PENDING",
                paid && prepared),
            new PharmacyQueueStepSummaryDto(
                "verify-counsel",
                dispensed ? "COMPLETED" : prepared ? "CURRENT" : "PENDING",
                prepared),
            new PharmacyQueueStepSummaryDto(
                "confirm-dispense",
                dispensed ? "COMPLETED" : prepared && paid ? "CURRENT" : "PENDING",
                canDispense),
        ];
    }

    private static string ResolveEffectiveStatus(string? prescriptionStatus, string? latestDispenseStatus)
    {
        var rx = prescriptionStatus?.Trim().ToUpperInvariant();
        var disp = latestDispenseStatus?.Trim().ToUpperInvariant();

        if (rx == "DISPENSED" || disp is "DISPENSED" or "COMPLETED")
        {
            return "DISPENSED";
        }

        if (rx == "READY" || disp is "READY" or "PREPARED")
        {
            return "READY";
        }

        if (rx == "PREPARING" || disp is "PREPARING" or "IN_PROGRESS")
        {
            return "PREPARING";
        }

        return "PENDING";
    }

    private static string ResolvePaymentStatus(QueueRow row)
    {
        if ((row.ChargeCount == 0 && row.ItemCount > 0) ||
            row.HasUnpricedCharge ||
            row.ChargeCount < row.ItemCount)
        {
            return PrescriptionPaymentSummaryReader.StatusUnpriced;
        }

        if (row.ChargeTotal == 0m || row.PaidTotal >= row.ChargeTotal)
        {
            return PrescriptionPaymentSummaryReader.StatusPaid;
        }

        return row.PaidTotal > 0m
            ? PrescriptionPaymentSummaryReader.StatusPartial
            : PrescriptionPaymentSummaryReader.StatusUnpaid;
    }

    private static string NormalizeTab(string? tab)
    {
        if (string.IsNullOrWhiteSpace(tab))
        {
            return TabAll;
        }

        var normalized = tab.Trim().ToUpperInvariant();
        if (!TabCodes.Contains(normalized))
        {
            throw new ValidationException("Tab hàng đợi nhà thuốc không hợp lệ.");
        }

        return normalized;
    }

    private static string NormalizeSort(string? sort)
    {
        if (string.IsNullOrWhiteSpace(sort))
        {
            return SortTicket;
        }

        var normalized = sort.Trim().ToLowerInvariant();
        return normalized switch
        {
            SortTicket => SortTicket,
            SortPrescribed => SortPrescribed,
            _ => throw new ValidationException("Kiểu sắp xếp hàng đợi nhà thuốc không hợp lệ. Chỉ chấp nhận ticket hoặc prescribed."),
        };
    }

    private static string? NormalizePaymentFilter(string? paymentStatus)
    {
        if (string.IsNullOrWhiteSpace(paymentStatus) ||
            string.Equals(paymentStatus.Trim(), "ALL", StringComparison.OrdinalIgnoreCase))
        {
            return null;
        }

        var normalized = paymentStatus.Trim().ToUpperInvariant();
        if (!ValidPaymentStatuses.Contains(normalized))
        {
            throw new ValidationException("Trạng thái thanh toán thuốc lọc không hợp lệ.");
        }

        return normalized;
    }

    private static string? NormalizeStatusFilter(string? status)
    {
        if (string.IsNullOrWhiteSpace(status) ||
            string.Equals(status.Trim(), "ALL", StringComparison.OrdinalIgnoreCase))
        {
            return null;
        }

        var normalized = status.Trim().ToUpperInvariant();
        if (!ValidStatuses.Contains(normalized))
        {
            throw new ValidationException("Trạng thái đơn thuốc lọc không hợp lệ.");
        }

        return normalized;
    }

    private static (string? Code, string? Message) ResolveBlockedReason(
        bool isDispensed,
        string paymentStatus,
        string effectiveStatus,
        bool holdExpired)
    {
        if (isDispensed)
        {
            return ("ALREADY_DISPENSED", "Đơn thuốc đã được phát đủ.");
        }

        if (paymentStatus == PrescriptionPaymentSummaryReader.StatusUnpriced)
        {
            return (
                "UNPRICED_MEDICINE",
                "Đơn thuốc chưa có đủ giá/khoản phí thuốc. Không thể thu tiền hoặc phát thuốc cho đến khi quản trị nhập giá.");
        }

        if (paymentStatus != PrescriptionPaymentSummaryReader.StatusPaid)
        {
            return (
                "PAYMENT_REQUIRED",
                paymentStatus == PrescriptionPaymentSummaryReader.StatusPartial
                    ? "Đã thu một phần tiền thuốc; cần thu đủ cả đơn trước khi soạn/phát."
                    : "Chưa thanh toán tiền thuốc của đơn tại quầy thuốc.");
        }

        if (effectiveStatus == "READY" && holdExpired)
        {
            return ("HOLD_EXPIRED", "Thời gian giữ thuốc 60 phút đã hết. Cần soạn lại trước khi phát.");
        }

        return (null, null);
    }

    private static string ResolveTab(string effectiveStatus, string paymentStatus)
    {
        if (effectiveStatus == "DISPENSED")
        {
            return TabDispensed;
        }

        if (paymentStatus != PrescriptionPaymentSummaryReader.StatusPaid)
        {
            return TabToPay;
        }

        return effectiveStatus switch
        {
            "PENDING" => TabToPrepare,
            "PREPARING" => TabPreparing,
            _ => TabReady,
        };
    }

    private static string FormatDoctorDisplayName(Doctor? doctor)
    {
        var fullName = doctor?.Staff?.FullName?.Trim();
        if (string.IsNullOrWhiteSpace(fullName))
        {
            return "Bác sĩ điều trị";
        }

        var title = doctor?.ProfessionalTitle?.Trim();
        if (!string.IsNullOrWhiteSpace(title) &&
            !fullName.StartsWith(title, StringComparison.OrdinalIgnoreCase))
        {
            return $"{title} {fullName}";
        }

        return fullName.StartsWith("BS", StringComparison.OrdinalIgnoreCase)
            ? fullName
            : $"BS. {fullName}";
    }

    private static string? FormatDepartmentRoom(HospitalRoom? room, string? visitCode)
    {
        if (room is null)
        {
            return null;
        }

        var roomLabel = !string.IsNullOrWhiteSpace(room.RoomCode) ? room.RoomCode : room.Name;
        var deptLabel = room.Department?.Name;

        if (!string.IsNullOrWhiteSpace(roomLabel) && !string.IsNullOrWhiteSpace(deptLabel))
        {
            return $"{roomLabel} • {deptLabel}";
        }

        return !string.IsNullOrWhiteSpace(deptLabel) ? deptLabel : roomLabel;
    }

    private sealed class QueueRow
    {
        public long PrescriptionId { get; set; }
        public string? PrescriptionCode { get; set; }
        public long VisitId { get; set; }
        public string? VisitCode { get; set; }
        public long? PatientId { get; set; }
        public string? PatientCode { get; set; }
        public string? PatientName { get; set; }
        public string? Gender { get; set; }
        public DateOnly? DateOfBirth { get; set; }
        public long? PrescribingDoctorId { get; set; }
        public long? AssignedDoctorId { get; set; }
        public long? ExaminationRoomId { get; set; }
        public DateTime? IssuedAt { get; set; }
        public DateTime? CreatedAt { get; set; }
        public int ItemCount { get; set; }
        public int ChargeCount { get; set; }
        public bool HasUnpricedCharge { get; set; }
        public decimal ChargeTotal { get; set; }
        public decimal PaidTotal { get; set; }
        public DateTime? LatestDispenseAt { get; set; }
        public int? TicketNumber { get; set; }
        public long? QueueEntryId { get; set; }
        public int? QueueNumber { get; set; }
        public string? QueueStatus { get; set; }
        public string? ManualPriority { get; set; }
        public DateOnly? QueueDate { get; set; }
        public int ReservationActiveCount { get; set; }
        public bool ReservationPaidHold { get; set; }
        public DateTime? ReservationExpiresAt { get; set; }
        public string? RawStatus { get; set; }
        public string? LatestDispenseStatus { get; set; }
    }

    private sealed record LatestDispenseRow(string? Status, DateTime? At);

    private sealed record LatestQueueEntryRow(
        long Id,
        int? QueueNumber,
        string? Status,
        string? ManualPriority,
        DateOnly? QueueDate);

    private sealed record ReservationStatsRow(int ActiveCount, bool PaidHold, DateTime? ExpiresAt);
}
