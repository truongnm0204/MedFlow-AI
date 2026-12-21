using MedFlow.Application.Common.Time;
using MedFlow.Application.DTOs.Pharmacy;
using MedFlow.Application.Interfaces.Persistence;
using MedFlow.Application.Interfaces.Services;
using MedFlow.Domain.Constants;
using MedFlow.Domain.Exceptions;
using Microsoft.EntityFrameworkCore;

namespace MedFlow.Application.Services.Pharmacy;

/// <summary>
/// Read-only inventory listing for the pharmacy warehouse screen (Kho thuốc): every in-stock batch
/// with reserved/available quantities, plus the ACTIVE stock reservations joined to prescription,
/// patient, medicine and batch. Server-side pagination and filtering; never mutates stock,
/// reservations or any FEFO state. ADDITIVE sibling of dashboard/summary — no shared logic changed.
/// </summary>
public sealed class PharmacyInventoryService : IPharmacyInventoryService
{
    private readonly IApplicationDbContext _db;
    private readonly TimeProvider _timeProvider;
    private readonly IPharmacyAccessGuard _accessGuard;

    public PharmacyInventoryService(
        IApplicationDbContext db,
        TimeProvider? timeProvider = null,
        IPharmacyAccessGuard? accessGuard = null)
    {
        _db = db;
        _timeProvider = timeProvider ?? TimeProvider.System;
        _accessGuard = accessGuard ?? new PharmacyAccessGuard(db);
    }

    public async Task<PharmacyInventoryBatchesResponseDto> GetBatchesAsync(
        long actorUserId,
        GetPharmacyInventoryBatchesRequest request,
        CancellationToken ct = default)
    {
        ArgumentNullException.ThrowIfNull(request);
        ValidatePaging(request.Page, request.PageSize);

        var keyword = NormalizeKeyword(request.Keyword);

        if (request.MedicineId is < 1)
        {
            throw new ValidationException("Mã thuốc lọc không hợp lệ.");
        }

        if (request.ExpiringWithinDays is < 1 or > 3650)
        {
            throw new ValidationException("Số ngày lọc hạn dùng phải từ 1 đến 3650.");
        }

        var nowUtc = HospitalClock.GetUtcNow(_timeProvider);
        var today = HospitalClock.GetToday(_timeProvider);
        var access = await _accessGuard.RequireAsync(actorUserId, PermissionCodes.MedicineDispense, nowUtc, ct);

        var query =
            from batch in _db.MedicineBatches.AsNoTracking()
            join medicine in _db.Medicines.AsNoTracking() on batch.MedicineId equals (long?)medicine.Id
            where medicine.HospitalId == access.HospitalId
            select new { batch, medicine };

        if (!string.IsNullOrWhiteSpace(keyword))
        {
            var upper = keyword.ToUpperInvariant();
            query = query.Where(x =>
                x.medicine.Name.ToUpper().Contains(upper) ||
                (x.medicine.MedicineCode != null && x.medicine.MedicineCode.ToUpper().Contains(upper)) ||
                (x.medicine.ActiveIngredient != null && x.medicine.ActiveIngredient.ToUpper().Contains(upper)) ||
                (x.batch.BatchNumber != null && x.batch.BatchNumber.ToUpper().Contains(upper)));
        }

        if (request.MedicineId.HasValue)
        {
            query = query.Where(x => x.medicine.Id == request.MedicineId.Value);
        }

        if (request.IncludeBlocked != true)
        {
            query = query.Where(x => x.batch.IsBlocked != true);
        }

        if (request.IncludeExpired != true)
        {
            query = query.Where(x => !x.batch.ExpiryDate.HasValue || x.batch.ExpiryDate.Value >= today);
        }

        if (request.ExpiringWithinDays.HasValue)
        {
            var cutoff = today.AddDays(request.ExpiringWithinDays.Value);
            query = query.Where(x => x.batch.ExpiryDate.HasValue && x.batch.ExpiryDate.Value <= cutoff);
        }

        var totalCount = await query.CountAsync(ct);

        // FEFO order: earliest expiry first, NULL expiry last. PostgreSQL orders NULLS LAST for
        // ASC already, but the EF InMemory provider cannot translate comparisons against
        // DateOnly.MaxValue — the coalesce keeps both stores consistent (same pattern as
        // PharmacyDashboardService).
        var pageRows = await query
            .OrderBy(x => x.batch.ExpiryDate ?? DateOnly.MaxValue)
            .ThenBy(x => x.batch.ExpiryDate)
            .ThenBy(x => x.batch.Id)
            .Skip((request.Page - 1) * request.PageSize)
            .Take(request.PageSize)
            .Select(x => new
            {
                x.batch.Id,
                x.batch.MedicineId,
                x.batch.BatchNumber,
                x.batch.ExpiryDate,
                x.batch.ReceivedAt,
                x.batch.QuantityOnHand,
                x.batch.IsBlocked,
                MedicineName = x.medicine.Name,
                x.medicine.MedicineCode,
                x.medicine.Strength,
                x.medicine.DosageForm,
                x.medicine.DispensingUnit,
            })
            .ToListAsync(ct);

        // Same availability rule as StockReservationService.GetReservedQuantitiesByBatchAsync:
        // ACTIVE reservation AND (paid hold OR not yet expired). Expired unpaid ACTIVE rows do not
        // reduce availability but still appear in the reservations listing (they await the lazy
        // EXPIRED sweep).
        var nowUnspecified = DateTime.SpecifyKind(nowUtc, DateTimeKind.Unspecified);

        var batchIds = pageRows.Select(r => r.Id).ToList();
        var reservedByBatch = batchIds.Count == 0
            ? new Dictionary<long, decimal>()
            : (await _db.MedicineStockReservations.AsNoTracking()
                .Where(r =>
                    batchIds.Contains(r.MedicineBatchId) &&
                    r.Status == StockReservationStatuses.Active &&
                    (r.IsPaidHold || r.ExpiresAt > nowUnspecified))
                .GroupBy(r => r.MedicineBatchId)
                .Select(g => new { BatchId = g.Key, Quantity = g.Sum(x => x.Quantity) })
                .ToListAsync(ct))
                .ToDictionary(r => r.BatchId, r => r.Quantity);

        var items = pageRows.Select(row =>
        {
            var quantityOnHand = row.QuantityOnHand ?? 0m;
            var reserved = reservedByBatch.GetValueOrDefault(row.Id, 0m);
            var isExpired = row.ExpiryDate.HasValue && row.ExpiryDate.Value < today;

            return new PharmacyInventoryBatchItemDto(
                BatchId: row.Id,
                MedicineId: row.MedicineId,
                MedicineName: row.MedicineName,
                MedicineCode: row.MedicineCode,
                Strength: row.Strength,
                DosageForm: row.DosageForm,
                DispensingUnit: row.DispensingUnit,
                BatchNumber: row.BatchNumber,
                ExpiryDate: row.ExpiryDate,
                ReceivedAt: row.ReceivedAt,
                QuantityOnHand: quantityOnHand,
                ReservedQuantity: reserved,
                AvailableQuantity: quantityOnHand - reserved,
                IsBlocked: row.IsBlocked == true,
                IsExpired: isExpired,
                DaysUntilExpiry: row.ExpiryDate.HasValue ? row.ExpiryDate.Value.DayNumber - today.DayNumber : null);
        }).ToList();

        return new PharmacyInventoryBatchesResponseDto(
            Items: items,
            TotalCount: totalCount,
            Page: request.Page,
            PageSize: request.PageSize,
            GeneratedAtUtc: nowUtc);
    }

    public async Task<PharmacyInventoryReservationsResponseDto> GetReservationsAsync(
        long actorUserId,
        GetPharmacyInventoryReservationsRequest request,
        CancellationToken ct = default)
    {
        ArgumentNullException.ThrowIfNull(request);
        ValidatePaging(request.Page, request.PageSize);

        var keyword = NormalizeKeyword(request.Keyword);

        var nowUtc = HospitalClock.GetUtcNow(_timeProvider);
        var access = await _accessGuard.RequireAsync(actorUserId, PermissionCodes.MedicineDispense, nowUtc, ct);
        var nowUnspecified = DateTime.SpecifyKind(nowUtc, DateTimeKind.Unspecified);

        var query =
            from reservation in _db.MedicineStockReservations.AsNoTracking()
            where reservation.HospitalId == access.HospitalId &&
                  reservation.Status == StockReservationStatuses.Active
            join prescription in _db.Prescriptions.AsNoTracking() on reservation.PrescriptionId equals prescription.Id
            join medicine in _db.Medicines.AsNoTracking() on reservation.MedicineId equals medicine.Id
            join batch in _db.MedicineBatches.AsNoTracking() on reservation.MedicineBatchId equals batch.Id
            join visit in _db.Visits.AsNoTracking() on prescription.VisitId equals (long?)visit.Id into visits
            from visit in visits.DefaultIfEmpty()
            join patient in _db.Patients.AsNoTracking() on visit!.PatientId equals (long?)patient.Id into patients
            from patient in patients.DefaultIfEmpty()
            select new { reservation, prescription, medicine, batch, visit, patient };

        if (!string.IsNullOrWhiteSpace(keyword))
        {
            var upper = keyword.ToUpperInvariant();
            query = query.Where(x =>
                (x.prescription.PrescriptionCode != null && x.prescription.PrescriptionCode.ToUpper().Contains(upper)) ||
                (x.patient != null && x.patient.FullName.ToUpper().Contains(upper)) ||
                (x.patient != null && x.patient.PatientCode != null && x.patient.PatientCode.ToUpper().Contains(upper)) ||
                x.medicine.Name.ToUpper().Contains(upper) ||
                (x.batch.BatchNumber != null && x.batch.BatchNumber.ToUpper().Contains(upper)));
        }

        var totalCount = await query.CountAsync(ct);

        var pageRows = await query
            .OrderBy(x => x.reservation.ExpiresAt)
            .ThenBy(x => x.reservation.Id)
            .Skip((request.Page - 1) * request.PageSize)
            .Take(request.PageSize)
            .Select(x => new
            {
                x.reservation.Id,
                x.reservation.PrescriptionId,
                x.prescription.PrescriptionCode,
                x.prescription.VisitId,
                VisitCode = x.visit != null ? x.visit.VisitCode : null,
                PatientId = x.patient != null ? (long?)x.patient.Id : null,
                PatientCode = x.patient != null ? x.patient.PatientCode : null,
                PatientName = x.patient != null ? x.patient.FullName : null,
                x.reservation.PrescriptionItemId,
                x.reservation.MedicineId,
                MedicineName = x.medicine.Name,
                x.medicine.MedicineCode,
                x.medicine.DispensingUnit,
                x.reservation.MedicineBatchId,
                x.batch.BatchNumber,
                BatchExpiryDate = x.batch.ExpiryDate,
                x.reservation.Quantity,
                x.reservation.ReservedAt,
                x.reservation.ExpiresAt,
                x.reservation.IsPaidHold,
            })
            .ToListAsync(ct);

        var items = pageRows.Select(row => new PharmacyInventoryReservationItemDto(
            ReservationId: row.Id,
            PrescriptionId: row.PrescriptionId,
            PrescriptionCode: row.PrescriptionCode ?? $"RX-{row.PrescriptionId:D6}",
            VisitId: row.VisitId,
            VisitCode: row.VisitCode,
            PatientId: row.PatientId,
            PatientCode: row.PatientCode,
            PatientName: row.PatientName ?? "Bệnh nhân",
            PrescriptionItemId: row.PrescriptionItemId,
            MedicineId: row.MedicineId,
            MedicineName: row.MedicineName,
            MedicineCode: row.MedicineCode,
            DispensingUnit: row.DispensingUnit,
            BatchId: row.MedicineBatchId,
            BatchNumber: row.BatchNumber,
            BatchExpiryDate: row.BatchExpiryDate,
            Quantity: row.Quantity,
            ReservedAt: row.ReservedAt,
            ExpiresAt: row.ExpiresAt,
            IsPaidHold: row.IsPaidHold,
            IsExpired: row.ExpiresAt <= nowUnspecified)).ToList();

        return new PharmacyInventoryReservationsResponseDto(
            Items: items,
            TotalCount: totalCount,
            Page: request.Page,
            PageSize: request.PageSize,
            GeneratedAtUtc: nowUtc);
    }

    private static void ValidatePaging(int page, int pageSize)
    {
        if (page < 1)
        {
            throw new ValidationException("Trang phải lớn hơn hoặc bằng 1.");
        }

        if (pageSize is < 1 or > 100)
        {
            throw new ValidationException("Số lượng mục trên mỗi trang phải từ 1 đến 100.");
        }

        if (page > int.MaxValue / pageSize)
        {
            throw new ValidationException("Trang vượt quá phạm vi hỗ trợ.");
        }
    }

    private static string? NormalizeKeyword(string? keyword)
    {
        if (string.IsNullOrWhiteSpace(keyword))
        {
            return null;
        }

        var trimmed = keyword.Trim();
        if (trimmed.Length > 100)
        {
            throw new ValidationException("Từ khóa tìm kiếm không được vượt quá 100 ký tự.");
        }

        return trimmed;
    }
}
