namespace MedFlow.Application.DTOs.DoctorSchedule;

/// <summary>
/// One examination slot (shift) belonging to the requested doctor. Times are hospital-local
/// (<c>Asia/Ho_Chi_Minh</c>) wall-clock values formatted for direct display.
/// </summary>
public sealed record DoctorScheduleShiftDto(
    long ShiftId,
    string ShiftCode,
    string Date,
    string DateDisplay,
    string DayOfWeek,
    string StartTime,
    string EndTime,
    long? RoomId,
    string? RoomCode,
    string? RoomName,
    string? Room,
    long? ServiceId,
    string? ServiceCode,
    string? ServiceName,
    int Capacity,
    int BookedCount,
    string Status,
    string StatusLabel);
