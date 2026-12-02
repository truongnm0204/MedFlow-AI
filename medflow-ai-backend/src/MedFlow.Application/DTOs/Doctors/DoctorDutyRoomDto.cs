namespace MedFlow.Application.DTOs.Doctors;

public sealed record DoctorDutyRoomDto(
    long? RoomId,
    string? RoomCode,
    string? RoomName,
    long? ServicePointId,
    string? ServicePointName,
    DateTime? SlotStartsAt,
    DateTime? SlotEndsAt);
