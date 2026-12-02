using System.Globalization;
using MedFlow.Application.Common.Time;
using MedFlow.Application.DTOs.Pharmacy;
using MedFlow.Application.Interfaces.Persistence;
using MedFlow.Application.Interfaces.Services;
using MedFlow.Application.Services.Pharmacy;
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

        // One aggregate scan produces every tab/payment count instead of 9 separate COUNT queries.
        var countDate = request.Date ?? today;
        var countStart = countDate.ToDateTime(TimeOnly.MinValue);
        var countEnd = countStart.AddDays(1);
        var counts = await baseQuery
            .GroupBy(_ => 1)
            .Select(g => new
            {
                All = g.Count(),
                Unpriced = g.Count(r =>
                    (r.ChargeCount == 0 && r.ItemCount > 0) ||
                    r.HasUnpricedCharge ||
                    r.ChargeCount < r.ItemCount),
                Paid = g.Count(r =>
                    !((r.ChargeCount == 0 && r.ItemCount > 0) || r.HasUnpricedCharge || r.ChargeCount < r.ItemCount) &&
                    (r.ChargeTotal == 0m || r.PaidTotal >= r.ChargeTotal)),
                Partial = g.Count(r =>
                    !((r.ChargeCount == 0 && r.ItemCount > 0) || r.HasUnpricedCharge || r.ChargeCount < r.ItemCount) &&
                    r.ChargeTotal > 0m &&
                    r.PaidTotal > 0m &&
                    r.PaidTotal < r.ChargeTotal),
                Unpaid = g.Count(r =>
                    !((r.ChargeCount == 0 && r.ItemCount > 0) || r.HasUnpricedCharge || r.ChargeCount < r.ItemCount) &&
                    r.ChargeTotal > 0m &&
                    r.PaidTotal == 0m),
                ToPay = g.Count(r =>
                    (r.RawStatus == null || r.RawStatus.ToUpper() != "DISPENSED") &&
                    (((r.ChargeCount == 0 && r.ItemCount > 0) || r.HasUnpricedCharge || r.ChargeCount < r.ItemCount) ||
                     !(r.ChargeTotal == 0m || r.PaidTotal >= r.ChargeTotal))),
                ToPrepare = g.Count(r =>
                    r.RawStatus != null && r.RawStatus.ToUpper() == "ISSUED" &&
                    !((r.ChargeCount == 0 && r.ItemCount > 0) || r.HasUnpricedCharge || r.ChargeCount < r.ItemCount) &&
                    (r.ChargeTotal == 0m || r.PaidTotal >= r.ChargeTotal)),
                Preparing = g.Count(r =>
                    r.RawStatus != null && r.RawStatus.ToUpper() == "PREPARING" &&
                    !((r.ChargeCount == 0 && r.ItemCount > 0) || r.HasUnpricedCharge || r.ChargeCount < r.ItemCount) &&
                    (r.ChargeTotal == 0m || r.PaidTotal >= r.ChargeTotal)),
                Ready = g.Count(r =>
                    r.RawStatus != null && r.RawStatus.ToUpper() == "READY" &&
                    !((r.ChargeCount == 0 && r.ItemCount > 0) || r.HasUnpricedCharge || r.ChargeCount < r.ItemCount) &&
                    (r.ChargeTotal == 0m || r.PaidTotal >= r.ChargeTotal)),
                DispensedInRange = g.Count(r =>
                    r.RawStatus != null && r.RawStatus.ToUpper() == "DISPENSED" &&
                    r.LatestDispenseAt.HasValue &&
                    r.LatestDispenseAt >= countStart &&
                    r.LatestDispenseAt < countEnd),
                DispensedAll = g.Count(r =>
                    r.RawStatus != null && r.RawStatus.ToUpper() == "DISPENSED"),
            })
            .FirstOrDefaultAsync(ct);

        var allCount = counts?.All ?? 0;
        var dispensedCount = request.IncludeDispensedHistory ? counts?.DispensedAll ?? 0 : counts?.DispensedInRange ?? 0;
        var byStatus = new Dictionary<string, int>(StringComparer.Ordinal)
        {
            [TabToPay] = counts?.ToPay ?? 0,
            [TabToPrepare] = counts?.ToPrepare ?? 0,
            [TabPreparing] = counts?.Preparing ?? 0,
            [TabReady] = counts?.Ready ?? 0,
            [TabDispensed] = dispensedCount,
        };
        var byPayment = new Dictionary<string, int>(StringComparer.Ordinal)
        {
            [PrescriptionPaymentSummaryReader.StatusUnpriced] = counts?.Unpriced ?? 0,
            [PrescriptionPaymentSummaryReader.StatusPaid] = counts?.Paid ?? 0,
            [PrescriptionPaymentSummaryReader.StatusPartial] = counts?.Partial ?? 0,
            [PrescriptionPaymentSummaryReader.StatusUnpaid] = counts?.Unpaid ?? 0,
        };

        var pageQuery = ApplyTab(baseQuery, tab, request.Date ?? today, request.IncludeDispensedHistory);
        var totalCount = tab == TabAll ? allCount : byStatus.GetValueOrDefault(tab, 0);

        var rows = await pageQuery
            .OrderBy(r =>
                r.RawStatus != null && r.RawStatus.ToUpper() == "READY" ? 0 :
                r.RawStatus != null && r.RawStatus.ToUpper() == "PREPARING" ? 1 :
                r.RawStatus != null && r.RawStatus.ToUpper() == "ISSUED" ? 2 : 3)
            .ThenByDescending(r => r.IssuedAt ?? r.CreatedAt)
            .ThenByDescending(r => r.PrescriptionId)
            .Skip((request.Page - 1) * request.PageSize)
            .Take(request.PageSize)
            .ToListAsync(ct);

        var prescriptionIds = rows.Select(r => r.PrescriptionId).ToList();
        var paymentSummaries = await _paymentReader.LoadAsync(prescriptionIds, ct);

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
                BlockedReasonMessage: blockedMessage);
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
        // Aggregates are computed once in grouped subqueries and LEFT JOINed, avoiding per-row
        // correlated SUM/COUNT scans over visit_charges/payment_allocations (10k-order rows).
        var chargeStats =
            from p in _db.Prescriptions.AsNoTracking()
            join c in _db.VisitCharges.AsNoTracking() on p.Id equals c.PrescriptionId into charges
            from c in charges.DefaultIfEmpty()
            where c == null ||
                  (c.ChargeType != null &&
                   c.ChargeType.ToUpper() == "MEDICINE" &&
                   (c.Status == null || c.Status.ToUpper() == "ACTIVE"))
            group c by p.Id into g
            select new
            {
                PrescriptionId = g.Key,
                ChargeRowCount = g.Count(c => c != null),
                UnpricedCount = g.Count(c => c != null && c.UnitPrice == null),
                Total = g.Sum(c => c == null ? 0m : (c.UnitPrice ?? 0m)),
            };

        var itemStats = _db.PrescriptionItems.AsNoTracking()
            .Where(i => i.PrescriptionId.HasValue)
            .GroupBy(i => i.PrescriptionId!.Value)
            .Select(g => new
            {
                PrescriptionId = g.Key,
                ItemRowCount = g.Count(),
            });

        var allocatedPaidStats =
            from p in _db.Prescriptions.AsNoTracking()
            join c in _db.VisitCharges.AsNoTracking() on p.Id equals c.PrescriptionId into charges
            from c in charges.DefaultIfEmpty()
            join a in _db.PaymentAllocations.AsNoTracking() on c.Id equals a.VisitChargeId into allocations
            from a in allocations.DefaultIfEmpty()
            join pay in _db.Payments.AsNoTracking() on a.PaymentId equals pay.Id into payments
            from pay in payments.DefaultIfEmpty()
            where c == null ||
                  (c.ChargeType != null &&
                   c.ChargeType.ToUpper() == "MEDICINE" &&
                   (c.Status == null || c.Status.ToUpper() == "ACTIVE"))
            group new { c, a, pay } by p.Id into g
            select new
            {
                PrescriptionId = g.Key,
                Paid = g.Sum(x =>
                    x.a != null &&
                    x.a.Status != null &&
                    x.a.Status.ToUpper() == "PAID" &&
                    x.pay != null &&
                    x.pay.Status != null &&
                    x.pay.Status.ToUpper() == "PAID"
                        ? (decimal?)x.a.AllocatedAmount
                        : 0m) ?? 0m,
            };

        var query =
            from p in _db.Prescriptions.AsNoTracking()
            join v in _db.Visits.AsNoTracking() on p.VisitId equals (long?)v.Id
            join pt in _db.Patients.AsNoTracking() on v.PatientId equals (long?)pt.Id
            join itemStat in itemStats on p.Id equals itemStat.PrescriptionId
            join chargeStat in chargeStats on p.Id equals chargeStat.PrescriptionId
            join allocatedPaid in allocatedPaidStats on p.Id equals allocatedPaid.PrescriptionId
            from room in _db.HospitalRooms.AsNoTracking()
                .Where(r => r.Id == v.ExaminationRoomId).DefaultIfEmpty()
            from assignedDoctor in _db.Doctors.AsNoTracking()
                .Where(d => d.Id == v.AssignedDoctorId).DefaultIfEmpty()
            where p.FulfillmentChoice != null &&
                  (p.FulfillmentChoice!.ToUpper() == "HOSPITAL" ||
                   p.FulfillmentChoice!.ToUpper() == "HOSPITAL_PHARMACY")
            where p.Status != null &&
                  (p.Status!.ToUpper() == "ISSUED" ||
                   p.Status!.ToUpper() == "PREPARING" ||
                   p.Status!.ToUpper() == "READY" ||
                   p.Status!.ToUpper() == "DISPENSED")
            where v.Status == null ||
                  (v.Status!.ToUpper() != "CANCELLED" && v.Status!.ToUpper() != "NO_SHOW")
            where (room != null && room.HospitalId == hospitalId) ||
                  (assignedDoctor != null && assignedDoctor.HospitalId == hospitalId) ||
                  (p.PrescribingDoctorId.HasValue &&
                   _db.Doctors.Any(d => d.Id == p.PrescribingDoctorId.Value && d.HospitalId == hospitalId))
            where !_db.Prescriptions.Any(replacement =>
                replacement.ReplacesPrescriptionId == p.Id &&
                replacement.Status != null &&
                replacement.Status!.ToUpper() != "CANCELLED")
            where !_db.PrescriptionItems.Any(item =>
                item.PrescriptionId == p.Id &&
                (!item.MedicineId.HasValue ||
                 !_db.Medicines.Any(m => m.Id == item.MedicineId.Value && m.HospitalId == hospitalId)))
            let itemCount = itemStat.ItemRowCount
            let chargeCount = chargeStat.ChargeRowCount
            let hasUnpricedCharge = chargeStat.UnpricedCount > 0
            let chargeTotal = chargeStat.Total
            let paidTotal = allocatedPaid.Paid
            let latestDispenseStatus = _db.MedicationDispenses
                .Where(md => md.PrescriptionId == p.Id)
                .OrderByDescending(md => md.DispensedAt ?? md.PreparedAt)
                .ThenByDescending(md => md.Id)
                .Select(md => md.Status)
                .FirstOrDefault()
            let latestDispenseAt = _db.MedicationDispenses
                .Where(md => md.PrescriptionId == p.Id)
                .OrderByDescending(md => md.DispensedAt ?? md.PreparedAt)
                .ThenByDescending(md => md.Id)
                .Select(md => md.DispensedAt ?? md.PreparedAt)
                .FirstOrDefault()
            let activeReservationCount = _db.MedicineStockReservations
                .Count(r => r.PrescriptionId == p.Id && r.Status == StockReservationStatuses.Active)
            let reservationPaidHold = _db.MedicineStockReservations
                .Any(r => r.PrescriptionId == p.Id &&
                          r.Status == StockReservationStatuses.Active &&
                          r.IsPaidHold)
            let reservationExpiresAt = _db.MedicineStockReservations
                .Where(r => r.PrescriptionId == p.Id && r.Status == StockReservationStatuses.Active)
                .Max(r => (DateTime?)r.ExpiresAt)
            select new QueueRow
            {
                PrescriptionId = p.Id,
                PrescriptionCode = p.PrescriptionCode,
                VisitId = v.Id,
                VisitCode = v.VisitCode,
                PatientId = pt.Id,
                PatientCode = pt.PatientCode,
                PatientName = pt.FullName,
                Gender = pt.Gender,
                DateOfBirth = pt.DateOfBirth,
                PrescribingDoctorId = p.PrescribingDoctorId,
                AssignedDoctorId = v.AssignedDoctorId,
                ExaminationRoomId = v.ExaminationRoomId,
                IssuedAt = p.IssuedAt,
                CreatedAt = p.CreatedAt,
                ItemCount = itemCount,
                ChargeCount = chargeCount,
                HasUnpricedCharge = hasUnpricedCharge,
                ChargeTotal = chargeTotal,
                PaidTotal = paidTotal,
                LatestDispenseAt = latestDispenseAt,
                QueueEntryId = _db.QueueEntries
                    .Where(q => q.VisitId == p.VisitId &&
                                q.QueueType != null &&
                                q.QueueType.ToUpper() == "PHARMACY" &&
                                (q.PrescriptionId == p.Id || q.PrescriptionId == null))
                    .OrderByDescending(q => q.Id)
                    .Select(q => (long?)q.Id)
                    .FirstOrDefault(),
                QueueNumber = _db.QueueEntries
                    .Where(q => q.VisitId == p.VisitId &&
                                q.QueueType != null &&
                                q.QueueType.ToUpper() == "PHARMACY" &&
                                (q.PrescriptionId == p.Id || q.PrescriptionId == null))
                    .OrderByDescending(q => q.Id)
                    .Select(q => q.QueueNumber)
                    .FirstOrDefault(),
                QueueStatus = _db.QueueEntries
                    .Where(q => q.VisitId == p.VisitId &&
                                q.QueueType != null &&
                                q.QueueType.ToUpper() == "PHARMACY" &&
                                (q.PrescriptionId == p.Id || q.PrescriptionId == null))
                    .OrderByDescending(q => q.Id)
                    .Select(q => q.Status)
                    .FirstOrDefault(),
                ReservationActiveCount = activeReservationCount,
                ReservationPaidHold = reservationPaidHold,
                ReservationExpiresAt = reservationExpiresAt,
                RawStatus = p.Status,
                LatestDispenseStatus = latestDispenseStatus,
            };

        return query;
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
        public long? QueueEntryId { get; set; }
        public int? QueueNumber { get; set; }
        public string? QueueStatus { get; set; }
        public int ReservationActiveCount { get; set; }
        public bool ReservationPaidHold { get; set; }
        public DateTime? ReservationExpiresAt { get; set; }
        public string? RawStatus { get; set; }
        public string? LatestDispenseStatus { get; set; }
    }
}
