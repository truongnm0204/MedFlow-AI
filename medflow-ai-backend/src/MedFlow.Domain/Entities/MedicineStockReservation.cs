namespace MedFlow.Domain.Entities;

/// <summary>
/// Giữ thuốc theo đơn (Issue #868): một dòng cho mỗi cặp (prescription_item, medicine_batch)
/// đang ACTIVE. Tồn khả dụng của lô trừ đi tổng quantity của các reservation ACTIVE còn hạn
/// hoặc đã thanh toán (is_paid_hold) — xem <c>StockReservationService</c>.
/// </summary>
public class MedicineStockReservation
{
    public long Id { get; set; }
    public long HospitalId { get; set; }
    public long PrescriptionId { get; set; }
    public long PrescriptionItemId { get; set; }
    public long MedicineId { get; set; }
    public long MedicineBatchId { get; set; }
    public decimal Quantity { get; set; }

    /// <summary>Thời điểm "xác nhận giữ" — prepare hoàn tất (UTC).</summary>
    public DateTime ReservedAt { get; set; }

    /// <summary>ReservedAt + 60 phút (UTC).</summary>
    public DateTime ExpiresAt { get; set; }

    public string Status { get; set; } = Constants.StockReservationStatuses.Active;

    /// <summary>Đã thanh toán tại/trước hết hạn → không bao giờ tự giải phóng (owner decision 8a).</summary>
    public bool IsPaidHold { get; set; }

    public DateTime? ReleasedAt { get; set; }
    public DateTime? ConsumedAt { get; set; }
    public DateTime? CreatedAt { get; set; }
    public long? CreatedByUserId { get; set; }
    public DateTime? UpdatedAt { get; set; }
    public long? UpdatedByUserId { get; set; }
}
