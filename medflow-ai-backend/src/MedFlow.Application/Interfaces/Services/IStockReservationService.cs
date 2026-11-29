namespace MedFlow.Application.Interfaces.Services;

/// <summary>Một dòng giữ thuốc cần tạo/cập nhật khi xác nhận soạn thuốc.</summary>
public sealed record StockReservationAllocation(
    long PrescriptionItemId,
    long MedicineId,
    long MedicineBatchId,
    decimal Quantity);

public sealed record StockReservationPrepareResult(DateTime ExpiresAt, bool IsPaidHold);

public sealed record StockReservationExpirySummary(
    int ExpiredCount,
    int PaidHoldCount);

/// <summary>
/// Giữ thuốc 60 phút theo đơn (Issue #868 / BR-BF03-07).
/// <para>
/// <b>Available stock</b> của lô = <c>medicine_batches.quantity_on_hand</c> trừ tổng reservation
/// <c>ACTIVE</c> còn hạn (<c>expires_at &gt; now</c>) hoặc đã thanh toán (<c>is_paid_hold</c>).
/// Reservation hết hạn chưa thanh toán bị loại khỏi phép tính ngay, rồi được đánh dấu
/// <c>EXPIRED</c> bởi <see cref="ReleaseExpiredAsync"/> (background processor).
/// Reservation đã thanh toán KHÔNG tự giải phóng — chỉ <see cref="ConsumeForDispenseAsync"/>
/// (bàn giao thuốc) mới kết thúc vòng đời.
/// </para>
/// </summary>
public interface IStockReservationService
{
    /// <summary>Tổng quantity đang giữ theo từng batch (ACTIVE, còn hạn hoặc paid-hold).</summary>
    Task<IReadOnlyDictionary<long, decimal>> GetReservedQuantitiesByBatchAsync(
        IReadOnlyCollection<long> batchIds,
        DateTime nowUtc,
        long? excludePrescriptionId,
        CancellationToken ct = default);

    /// <summary>
    /// Đồng bộ reservation của một đơn sau khi prepare thành công: giữ/cập nhật đúng allocations,
    /// giải phóng các dòng ACTIVE không còn được chọn, làm mới mốc 60 phút ("xác nhận giữ" = prepare hoàn tất).
    /// Caller chịu trách nhiệm SaveChangesAsync trong transaction hiện tại.
    /// </summary>
    Task<StockReservationPrepareResult> ReconcileForPrepareAsync(
        long hospitalId,
        long visitId,
        long prescriptionId,
        IReadOnlyList<StockReservationAllocation> allocations,
        long actorUserId,
        DateTime nowUtc,
        CancellationToken ct = default);

    /// <summary>
    /// Quét reservation ACTIVE đã quá hạn: chưa thanh toán → EXPIRED (giải phóng);
    /// đã thanh toán → is_paid_hold = true và giữ ACTIVE (owner: không tự giải phóng thuốc đã thanh toán).
    /// </summary>
    Task<StockReservationExpirySummary> ReleaseExpiredAsync(
        DateTime nowUtc,
        CancellationToken ct = default);

    /// <summary>Bàn giao thuốc: ACTIVE → CONSUMED. Caller SaveChanges trong transaction trừ tồn.</summary>
    Task<int> ConsumeForDispenseAsync(
        long prescriptionId,
        DateTime nowUtc,
        long? actorUserId,
        CancellationToken ct = default);

    /// <summary>Người dùng có quyền PHARMACY_FEFO_OVERRIDE (chọn lô lệch FEFO) hay không.</summary>
    Task<bool> HasFefoOverridePermissionAsync(long actorUserId, CancellationToken ct = default);
}
