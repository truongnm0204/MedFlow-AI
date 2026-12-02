namespace MedFlow.Application.DTOs.Pharmacy;

public sealed record MedicineBatchOptionDto(
    long BatchId,
    string BatchCode,
    string ExpiryDate,
    decimal AvailableStock,
    string ShelfLocation,
    bool IsFefoRecommended = false);

public sealed record PrepareMedicineItemDto(
    long Id,
    int OrderIndex,
    long MedicineId,
    string? MedicineCode,
    string DrugName,
    string? ActiveIngredient,
    string? Strength,
    string? DosageForm,
    string? UsageInstruction,
    decimal PrescribedQty,
    decimal PickedQty,
    string? Unit,
    long? SelectedBatchId,
    string? SelectedBatchCode,
    bool IsPrepared,
    IReadOnlyList<MedicineBatchOptionDto> AvailableBatches);

public sealed record GppCheckItemDto(
    string Id,
    string Title,
    string Description,
    bool Checked);

public sealed record PreparePrescriptionContextDto(
    long PrescriptionId,
    string RxCode,
    long VisitId,
    string VisitCode,
    string PatientCode,
    string PatientName,
    string? Gender,
    string? AgeLabel,
    string? DoctorName,
    string? RoomLabel,
    string? PrimaryDiagnosis,
    string? SecondaryDiagnosis,
    string? CriticalAllergy,
    string? PaymentBadge,
    string Status,
    long? DispenseId,
    DateTime? IssuedAt,
    IReadOnlyList<PrepareMedicineItemDto> Items,
    IReadOnlyList<GppCheckItemDto> GppChecks,
    bool CanOverrideFefo = false,
    int ReservationHoldMinutes = 60);

// ShortageReason: giữ lại để tương thích hợp đồng API với FE cũ.
// BR-BF03-03: backend bỏ qua hoàn toàn — không được dùng để soạn thiếu và không được lưu vào DB.
// OverrideReason: bắt buộc khi chọn lô lệch FEFO (cần quyền PHARMACY_FEFO_OVERRIDE), tối thiểu 5 ký tự.
public sealed record PrepareMedicineItemRequest(
    long PrescriptionItemId,
    long? MedicineBatchId,
    string? BatchCode,
    decimal PickedQuantity,
    string? ShortageReason = null,
    string? OverrideReason = null);

public sealed record PreparePrescriptionRequest(
    IReadOnlyList<PrepareMedicineItemRequest> Items,
    string? Notes = null,
    bool? ChecksConfirmed = null,
    IReadOnlyList<string>? GppChecks = null);

public sealed record PreparePrescriptionResponseDto(
    long PrescriptionId,
    string PrescriptionCode,
    long DispenseId,
    string Status,
    DateTime PreparedAt,
    string PreparedByStaffName,
    int PreparedItemCount,
    string Message,
    DateTime? ReservationExpiresAt = null,
    int ReservationHoldMinutes = 60,
    IReadOnlyList<PrepareAllocationDto>? Allocations = null,
    PharmacyPaymentSummaryDto? Payment = null);

/// <summary>One physical allocation written by prepare (a line may span multiple FEFO batches).</summary>
public sealed record PrepareAllocationDto(
    long PrescriptionItemId,
    long MedicineBatchId,
    string BatchCode,
    decimal PickedQuantity,
    string ExpiryDate,
    bool IsFefoOverride);
