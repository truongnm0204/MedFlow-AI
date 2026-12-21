namespace MedFlow.Application.DTOs.Pharmacy;

/// <summary>
/// Filter/paging contract for <c>GET /api/v1/pharmacy/inventory/batches</c> (Kho thuốc — tab "Lô thuốc &amp; hạn dùng").
/// <para>ExpiringWithinDays: chỉ giữ lô có HSD trong vòng N ngày tính từ hôm nay (giờ bệnh viện), 1..3650.</para>
/// </summary>
public sealed record GetPharmacyInventoryBatchesRequest(
    int Page = 1,
    int PageSize = 20,
    string? Keyword = null,
    long? MedicineId = null,
    bool? IncludeBlocked = null,
    bool? IncludeExpired = null,
    int? ExpiringWithinDays = null);

public sealed record PharmacyInventoryBatchItemDto(
    long BatchId,
    long? MedicineId,
    string MedicineName,
    string? MedicineCode,
    string? Strength,
    string? DosageForm,
    string? DispensingUnit,
    string? BatchNumber,
    DateOnly? ExpiryDate,
    DateTime? ReceivedAt,
    decimal QuantityOnHand,
    decimal ReservedQuantity,
    decimal AvailableQuantity,
    bool IsBlocked,
    bool IsExpired,
    int? DaysUntilExpiry);

public sealed record PharmacyInventoryBatchesResponseDto(
    IReadOnlyList<PharmacyInventoryBatchItemDto> Items,
    int TotalCount,
    int Page,
    int PageSize,
    DateTime GeneratedAtUtc);

/// <summary>
/// Filter/paging contract for <c>GET /api/v1/pharmacy/inventory/reservations</c> (Kho thuốc — tab "Giữ chỗ").
/// Chỉ liệt kê reservation đang ACTIVE.
/// </summary>
public sealed record GetPharmacyInventoryReservationsRequest(
    int Page = 1,
    int PageSize = 20,
    string? Keyword = null);

public sealed record PharmacyInventoryReservationItemDto(
    long ReservationId,
    long PrescriptionId,
    string PrescriptionCode,
    long? VisitId,
    string? VisitCode,
    long? PatientId,
    string? PatientCode,
    string PatientName,
    long PrescriptionItemId,
    long MedicineId,
    string MedicineName,
    string? MedicineCode,
    string? DispensingUnit,
    long BatchId,
    string? BatchNumber,
    DateOnly? BatchExpiryDate,
    decimal Quantity,
    DateTime ReservedAt,
    DateTime ExpiresAt,
    bool IsPaidHold,
    bool IsExpired);

public sealed record PharmacyInventoryReservationsResponseDto(
    IReadOnlyList<PharmacyInventoryReservationItemDto> Items,
    int TotalCount,
    int Page,
    int PageSize,
    DateTime GeneratedAtUtc);
