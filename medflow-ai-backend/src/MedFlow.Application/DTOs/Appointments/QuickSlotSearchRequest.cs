namespace MedFlow.Application.DTOs.Appointments;

/// <summary>Body của POST /api/v1/appointments/quick-slots — khớp type FE QuickSlotSearchRequest.</summary>
public sealed class QuickSlotSearchRequest
{
    public string? SpecialtyId { get; set; }
    public string? DoctorId { get; set; }
    public string? DateOption { get; set; }
    public string? SymptomNote { get; set; }
}

/// <summary>Khớp type FE QuickSlotItem (home.types.ts).</summary>
public sealed record QuickSlotItemDto(
    string Id,
    string TimeRange,
    string DoctorName,
    string SpecialtyName,
    string RoomName,
    string FeeLabel,
    int AvailableSeats);
