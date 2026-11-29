namespace MedFlow.Domain.Constants;

/// <summary>Trạng thái reservation giữ thuốc (Issue #868).</summary>
public static class StockReservationStatuses
{
    public const string Active = "ACTIVE";
    public const string Released = "RELEASED";
    public const string Consumed = "CONSUMED";
    public const string Expired = "EXPIRED";
}

/// <summary>Chính sách giữ thuốc — owner decision 2026-11-29 (8a).</summary>
public static class StockReservationPolicy
{
    /// <summary>Giữ thuốc 60 phút tính từ lúc xác nhận giữ (prepare hoàn tất).</summary>
    public const int HoldMinutes = 60;
}
