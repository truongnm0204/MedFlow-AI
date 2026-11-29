namespace MedFlow.Application.DTOs.ExaminationSlots;

public sealed record BulkRescheduleAffectedBookingItem(
    string? AppointmentId = null,
    string? AppointmentCode = null,
    string? TargetSlotId = null);

public sealed record BulkRescheduleAffectedBookingsRequest(
    IReadOnlyList<BulkRescheduleAffectedBookingItem>? Items = null,
    string? ReasonText = null,
    bool NotifyPatients = true);

public sealed record BulkCancelAffectedBookingsRequest(
    IReadOnlyList<string>? SlotIds = null,
    IReadOnlyList<string>? AppointmentIds = null,
    string? ReasonText = null,
    bool NotifyPatients = true);

public sealed record BulkAffectedBookingItemResultDto(
    long AppointmentId,
    string AppointmentCode,
    string Status,
    long? NewAppointmentId = null,
    string? NewAppointmentCode = null,
    long? TargetSlotId = null);

public sealed record BulkAffectedBookingsResponseDto(
    string Action,
    bool Success,
    int RequestedCount,
    int SucceededCount,
    IReadOnlyList<BulkAffectedBookingItemResultDto> Items,
    string Message);
