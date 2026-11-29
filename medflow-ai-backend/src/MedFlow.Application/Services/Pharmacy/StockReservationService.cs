using System.Globalization;
using System.Text.Json;
using MedFlow.Application.Interfaces.Persistence;
using MedFlow.Application.Interfaces.Services;
using MedFlow.Domain.Constants;
using MedFlow.Domain.Entities;
using Microsoft.EntityFrameworkCore;

namespace MedFlow.Application.Services.Pharmacy;

/// <summary>
/// Giữ thuốc 60 phút (Issue #868). Không giữ khóa batch ở đây: mọi caller (prepare/confirm)
/// đã khóa <c>medicine_batches</c> FOR UPDATE theo ADR-0059 trước khi đọc/ghi reservation,
/// nên hai đơn soạn đồng thời trên cùng lô được tuần tự hóa.
/// </summary>
public sealed class StockReservationService : IStockReservationService
{
    public const string MedicineReservedAction = "MEDICINE_RESERVED";
    public const string MedicineReservationExpiredAction = "MEDICINE_RESERVATION_EXPIRED";
    public const string MedicineReservationPaidHoldAction = "MEDICINE_RESERVATION_PAID_HOLD";
    public const string MedicineReservationConsumedAction = "MEDICINE_RESERVATION_CONSUMED";

    private const string AuditEntityType = "PRESCRIPTION";

    private readonly IApplicationDbContext _db;
    private readonly IVisitChargeSettlementReader? _settlementReader;

    public StockReservationService(
        IApplicationDbContext db,
        IVisitChargeSettlementReader? settlementReader = null)
    {
        _db = db;
        _settlementReader = settlementReader;
    }

    public async Task<IReadOnlyDictionary<long, decimal>> GetReservedQuantitiesByBatchAsync(
        IReadOnlyCollection<long> batchIds,
        DateTime nowUtc,
        long? excludePrescriptionId,
        CancellationToken ct = default)
    {
        if (batchIds.Count == 0)
        {
            return new Dictionary<long, decimal>();
        }

        // Cột timestamp without time zone: tham số phải là Unspecified (Npgsql từ chối Kind=Utc).
        nowUtc = DateTime.SpecifyKind(nowUtc, DateTimeKind.Unspecified);

        var distinctIds = batchIds.Distinct().ToList();

        var query = _db.MedicineStockReservations
            .AsNoTracking()
            .Where(r =>
                distinctIds.Contains(r.MedicineBatchId) &&
                r.Status == StockReservationStatuses.Active &&
                (r.IsPaidHold || r.ExpiresAt > nowUtc));

        if (excludePrescriptionId.HasValue)
        {
            query = query.Where(r => r.PrescriptionId != excludePrescriptionId.Value);
        }

        var rows = await query
            .GroupBy(r => r.MedicineBatchId)
            .Select(g => new { BatchId = g.Key, Quantity = g.Sum(x => x.Quantity) })
            .ToListAsync(ct);

        return rows.ToDictionary(r => r.BatchId, r => r.Quantity);
    }

    public async Task<StockReservationPrepareResult> ReconcileForPrepareAsync(
        long hospitalId,
        long visitId,
        long prescriptionId,
        IReadOnlyList<StockReservationAllocation> allocations,
        long actorUserId,
        DateTime nowUtc,
        CancellationToken ct = default)
    {
        ArgumentNullException.ThrowIfNull(allocations);

        nowUtc = DateTime.SpecifyKind(nowUtc, DateTimeKind.Unspecified);
        var auditNow = DateTime.SpecifyKind(nowUtc, DateTimeKind.Utc);
        var expiresAt = nowUtc.AddMinutes(StockReservationPolicy.HoldMinutes);
        var isPaid = await IsVisitPaidAsync(visitId, ct);

        var activeReservations = await _db.MedicineStockReservations
            .Where(r => r.PrescriptionId == prescriptionId && r.Status == StockReservationStatuses.Active)
            .OrderBy(r => r.Id)
            .ToListAsync(ct);

        var retained = new HashSet<MedicineStockReservation>();
        var createdCount = 0;

        foreach (var allocation in allocations)
        {
            var existing = activeReservations.FirstOrDefault(r =>
                !retained.Contains(r) &&
                r.PrescriptionItemId == allocation.PrescriptionItemId &&
                r.MedicineBatchId == allocation.MedicineBatchId);

            if (existing is null)
            {
                existing = new MedicineStockReservation
                {
                    HospitalId = hospitalId,
                    PrescriptionId = prescriptionId,
                    PrescriptionItemId = allocation.PrescriptionItemId,
                    MedicineId = allocation.MedicineId,
                    MedicineBatchId = allocation.MedicineBatchId,
                    Quantity = allocation.Quantity,
                    ReservedAt = nowUtc,
                    ExpiresAt = expiresAt,
                    Status = StockReservationStatuses.Active,
                    IsPaidHold = isPaid,
                    CreatedAt = nowUtc,
                    CreatedByUserId = actorUserId,
                };
                _db.MedicineStockReservations.Add(existing);
                createdCount++;
            }
            else
            {
                existing.Quantity = allocation.Quantity;
                existing.ReservedAt = nowUtc;
                existing.ExpiresAt = expiresAt;
                existing.IsPaidHold = existing.IsPaidHold || isPaid;
                existing.UpdatedAt = nowUtc;
                existing.UpdatedByUserId = actorUserId;
            }

            retained.Add(existing);
        }

        var released = activeReservations.Where(r => !retained.Contains(r)).ToList();
        foreach (var reservation in released)
        {
            reservation.Status = StockReservationStatuses.Released;
            reservation.ReleasedAt = nowUtc;
            reservation.UpdatedAt = nowUtc;
            reservation.UpdatedByUserId = actorUserId;
        }

        if (allocations.Count > 0 || released.Count > 0)
        {
            _db.AuditLogs.Add(new AuditLog
            {
                ActorUserId = actorUserId,
                HospitalId = hospitalId,
                Action = MedicineReservedAction,
                EntityType = AuditEntityType,
                EntityId = prescriptionId.ToString(CultureInfo.InvariantCulture),
                Reason = $"Giữ thuốc {StockReservationPolicy.HoldMinutes} phút kể từ lúc xác nhận soạn (BR-BF03-07)",
                ChangeData = JsonSerializer.Serialize(new
                {
                    prescriptionId,
                    visitId,
                    holdMinutes = StockReservationPolicy.HoldMinutes,
                    expiresAt,
                    isPaidHold = isPaid,
                    allocations = allocations.Select(a => new
                    {
                        a.PrescriptionItemId,
                        a.MedicineId,
                        a.MedicineBatchId,
                        a.Quantity,
                    }),
                    createdCount,
                    releasedCount = released.Count,
                }),
                OccurredAt = auditNow,
            });
        }

        return new StockReservationPrepareResult(
            ExpiresAt: auditNow.AddMinutes(StockReservationPolicy.HoldMinutes),
            IsPaidHold: isPaid);
    }

    public async Task<StockReservationExpirySummary> ReleaseExpiredAsync(
        DateTime nowUtc,
        CancellationToken ct = default)
    {
        nowUtc = DateTime.SpecifyKind(nowUtc, DateTimeKind.Unspecified);
        var auditNow = DateTime.SpecifyKind(nowUtc, DateTimeKind.Utc);

        var expiredCandidates = await _db.MedicineStockReservations
            .Where(r =>
                r.Status == StockReservationStatuses.Active &&
                !r.IsPaidHold &&
                r.ExpiresAt <= nowUtc)
            .OrderBy(r => r.Id)
            .ToListAsync(ct);

        if (expiredCandidates.Count == 0)
        {
            return new StockReservationExpirySummary(0, 0);
        }

        var prescriptionIds = expiredCandidates
            .Select(r => r.PrescriptionId)
            .Distinct()
            .ToList();

        var prescriptionVisits = await _db.Prescriptions
            .AsNoTracking()
            .Where(p => prescriptionIds.Contains(p.Id))
            .Select(p => new { p.Id, p.VisitId })
            .ToListAsync(ct);

        var visitByPrescription = prescriptionVisits
            .ToDictionary(p => p.Id, p => p.VisitId);

        var paidCache = new Dictionary<long, bool>();
        var expiredCount = 0;
        var paidHoldCount = 0;

        foreach (var group in expiredCandidates.GroupBy(r => r.PrescriptionId))
        {
            var visitId = visitByPrescription.GetValueOrDefault(group.Key);
            var isPaid = false;

            if (visitId.HasValue)
            {
                if (!paidCache.TryGetValue(visitId.Value, out isPaid))
                {
                    isPaid = await IsVisitPaidAsync(visitId.Value, ct);
                    paidCache[visitId.Value] = isPaid;
                }
            }

            if (isPaid)
            {
                // Owner 8a: thuốc đã thanh toán không bao giờ tự giải phóng.
                foreach (var reservation in group)
                {
                    reservation.IsPaidHold = true;
                    reservation.UpdatedAt = nowUtc;
                }

                paidHoldCount += group.Count();

                _db.AuditLogs.Add(new AuditLog
                {
                    ActorUserId = null,
                    HospitalId = group.First().HospitalId,
                    Action = MedicineReservationPaidHoldAction,
                    EntityType = AuditEntityType,
                    EntityId = group.Key.ToString(CultureInfo.InvariantCulture),
                    Reason = "Quá 60 phút nhưng lượt khám đã thanh toán — giữ thuốc, không tự giải phóng (owner decision 8a)",
                    ChangeData = JsonSerializer.Serialize(new
                    {
                        prescriptionId = group.Key,
                        visitId,
                        heldQuantity = group.Sum(r => r.Quantity),
                        reservationCount = group.Count(),
                        nowUtc,
                    }),
                    OccurredAt = auditNow,
                });

                continue;
            }

            foreach (var reservation in group)
            {
                reservation.Status = StockReservationStatuses.Expired;
                reservation.ReleasedAt = nowUtc;
                reservation.UpdatedAt = nowUtc;
            }

            expiredCount += group.Count();

            _db.AuditLogs.Add(new AuditLog
            {
                ActorUserId = null,
                HospitalId = group.First().HospitalId,
                Action = MedicineReservationExpiredAction,
                EntityType = AuditEntityType,
                EntityId = group.Key.ToString(CultureInfo.InvariantCulture),
                Reason = $"Tự động giải phóng giữ thuốc quá {StockReservationPolicy.HoldMinutes} phút (chưa thanh toán)",
                ChangeData = JsonSerializer.Serialize(new
                {
                    prescriptionId = group.Key,
                    visitId,
                    releasedQuantity = group.Sum(r => r.Quantity),
                    reservationCount = group.Count(),
                    nowUtc,
                }),
                OccurredAt = auditNow,
            });
        }

        await _db.SaveChangesAsync(ct);

        return new StockReservationExpirySummary(expiredCount, paidHoldCount);
    }

    public async Task<int> ConsumeForDispenseAsync(
        long prescriptionId,
        DateTime nowUtc,
        long? actorUserId,
        CancellationToken ct = default)
    {
        nowUtc = DateTime.SpecifyKind(nowUtc, DateTimeKind.Unspecified);
        var auditNow = DateTime.SpecifyKind(nowUtc, DateTimeKind.Utc);

        var activeReservations = await _db.MedicineStockReservations
            .Where(r => r.PrescriptionId == prescriptionId && r.Status == StockReservationStatuses.Active)
            .OrderBy(r => r.Id)
            .ToListAsync(ct);

        if (activeReservations.Count == 0)
        {
            return 0;
        }

        foreach (var reservation in activeReservations)
        {
            reservation.Status = StockReservationStatuses.Consumed;
            reservation.ConsumedAt = nowUtc;
            reservation.UpdatedAt = nowUtc;
            reservation.UpdatedByUserId = actorUserId;
        }

        _db.AuditLogs.Add(new AuditLog
        {
            ActorUserId = actorUserId,
            HospitalId = activeReservations[0].HospitalId,
            Action = MedicineReservationConsumedAction,
            EntityType = AuditEntityType,
            EntityId = prescriptionId.ToString(CultureInfo.InvariantCulture),
            Reason = "Bàn giao thuốc — kết thúc giữ thuốc và trừ tồn kho thật (UC46)",
            ChangeData = JsonSerializer.Serialize(new
            {
                prescriptionId,
                consumedQuantity = activeReservations.Sum(r => r.Quantity),
                reservationCount = activeReservations.Count,
                nowUtc,
            }),
            OccurredAt = auditNow,
        });

        return activeReservations.Count;
    }

    public async Task<bool> HasFefoOverridePermissionAsync(long actorUserId, CancellationToken ct = default)
    {
        if (actorUserId <= 0)
        {
            return false;
        }

        return await (
            from userRole in _db.UserRoles.AsNoTracking()
            join rolePermission in _db.RolePermissions.AsNoTracking() on userRole.RoleId equals rolePermission.RoleId
            join permission in _db.Permissions.AsNoTracking() on rolePermission.PermissionId equals permission.Id
            where userRole.UserId == actorUserId &&
                  permission.Code.ToUpper() == PermissionCodes.PharmacyFefoOverride
            select permission.Id).AnyAsync(ct);
    }

    private async Task<bool> IsVisitPaidAsync(long visitId, CancellationToken ct)
    {
        if (_settlementReader is null || visitId <= 0)
        {
            return false;
        }

        try
        {
            var clearance = await _settlementReader.CheckPharmacyVisitClearanceAsync(visitId, ct);
            return clearance.IsUnlocked;
        }
        catch (NotSupportedException)
        {
            // Test DbContext không cấu hình VisitCharges → coi như chưa thanh toán.
            return false;
        }
    }
}
