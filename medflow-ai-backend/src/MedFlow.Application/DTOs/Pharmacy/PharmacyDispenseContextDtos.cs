namespace MedFlow.Application.DTOs.Pharmacy;

public sealed record PharmacyDispenseContextPatientDto(
    long PatientId,
    string PatientCode,
    string FullName,
    string? Gender,
    DateOnly? DateOfBirth,
    int Age,
    string? Phone);

public sealed record PharmacyDispenseReservationDto(
    bool Active,
    bool IsPaidHold,
    DateTime? ExpiresAt,
    int? RemainingSeconds,
    int HoldMinutes);

public sealed record PharmacyDispenseStockShortageDto(
    long PrescriptionItemId,
    long MedicineId,
    string MedicineName,
    decimal RequiredQuantity,
    decimal AvailableQuantity,
    string Unit,
    string ReasonCode);

public sealed record PharmacyDispenseStockDto(
    bool Sufficient,
    IReadOnlyList<PharmacyDispenseStockShortageDto> Shortages);

public sealed record PharmacyFefoSuggestedAllocationDto(
    long MedicineBatchId,
    string BatchCode,
    decimal Quantity,
    DateOnly ExpiryDate,
    bool IsFefoRecommended);

public sealed record PharmacyAvailableBatchDto(
    long MedicineBatchId,
    string BatchCode,
    DateOnly? ExpiryDate,
    decimal AvailableStock,
    string? ShelfLocation,
    bool IsFefoRecommended,
    bool IsSelectable,
    string? BlockReason);

public sealed record PharmacyDispenseItemDto(
    long PrescriptionItemId,
    long MedicineId,
    string? MedicineCode,
    string MedicineName,
    string? Strength,
    string? DosageForm,
    string Unit,
    decimal PrescribedQuantity,
    decimal? PreparedQuantity,
    long? SelectedBatchId,
    string? SelectedBatchCode,
    IReadOnlyList<PharmacyFefoSuggestedAllocationDto> SuggestedAllocations,
    IReadOnlyList<PharmacyAvailableBatchDto> AvailableBatches,
    bool CanSelect,
    string? DisabledReason,
    string? UsageInstruction = null);

public sealed record PharmacyDispenseStepDto(
    string Code,
    string Label,
    string State,
    bool CanEnter,
    bool CanProceed,
    string? DisabledReason,
    string? DisabledReasonCode);

public sealed record PharmacyDispenseFlagsDto(
    bool CanCollectPayment,
    bool CanPrepare,
    bool CanDispense);

public sealed record PharmacyDispenseContextDto(
    long PrescriptionId,
    string PrescriptionCode,
    long VisitId,
    string VisitCode,
    PharmacyDispenseContextPatientDto Patient,
    string? DoctorName,
    string? DepartmentRoom,
    DateTime? PrescribedAt,
    string Status,
    PharmacyPaymentSummaryDto Payment,
    PharmacyDispenseReservationDto Reservation,
    PharmacyDispenseStockDto Stock,
    IReadOnlyList<PharmacyDispenseItemDto> Items,
    IReadOnlyList<PharmacyDispenseStepDto> Steps,
    PharmacyDispenseFlagsDto Flags,
    string? BlockedReasonCode,
    string? BlockedReasonMessage,
    DateTime GeneratedAtUtc,
    bool CanOverrideFefo = false);
