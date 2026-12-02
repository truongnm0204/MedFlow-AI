using MedFlow.Application.DTOs.Doctors;
using MedFlow.Application.Interfaces.Persistence;
using MedFlow.Domain.Entities;
using Microsoft.EntityFrameworkCore;

namespace MedFlow.Application.Services.Doctors;

public static class DoctorDutyRoomResolver
{
    /// <summary>
    /// Current duty slot for a doctor: the active slot covering <paramref name="nowLocal"/>.
    /// Returns null when the doctor has no covering slot (no invented fallback room).
    /// </summary>
    public static async Task<DoctorDutyRoomDto?> ResolveAsync(
        IApplicationDbContext db,
        Doctor doctor,
        DateTime nowLocal,
        CancellationToken ct = default)
    {
        var slot = await db.ExaminationSlots.AsNoTracking()
            .Where(s => s.DoctorId == doctor.Id &&
                        s.StartsAt != null &&
                        s.EndsAt != null &&
                        s.StartsAt <= nowLocal &&
                        s.EndsAt > nowLocal &&
                        (s.Status == null ||
                         (s.Status.ToUpper() != "CANCELLED" && s.Status.ToUpper() != "CLOSED")))
            .OrderByDescending(s => s.StartsAt)
            .ThenByDescending(s => s.Id)
            .FirstOrDefaultAsync(ct);

        if (slot is null)
        {
            return null;
        }

        HospitalRoom? room = null;
        if (slot.RoomId.HasValue)
        {
            room = await db.HospitalRooms.AsNoTracking()
                .FirstOrDefaultAsync(r => r.Id == slot.RoomId.Value, ct);
        }

        var servicePoint = await db.QueueServicePoints.AsNoTracking()
            .Where(sp => sp.DoctorId == doctor.Id &&
                         sp.IsActive == true &&
                         (slot.RoomId == null || sp.RoomId == slot.RoomId))
            .OrderBy(sp => sp.Id)
            .FirstOrDefaultAsync(ct);

        if (servicePoint is null && slot.RoomId.HasValue)
        {
            servicePoint = await db.QueueServicePoints.AsNoTracking()
                .Where(sp => sp.RoomId == slot.RoomId &&
                             sp.IsActive == true &&
                             (sp.PointType == null ||
                              sp.PointType.ToUpper() == "EXAMINATION" ||
                              sp.PointType.ToUpper() == "EXAMINATION_ROOM" ||
                              sp.PointType.ToUpper() == "DOCTOR"))
                .OrderBy(sp => sp.Id)
                .FirstOrDefaultAsync(ct);
        }

        return new DoctorDutyRoomDto(
            RoomId: room?.Id,
            RoomCode: room?.RoomCode,
            RoomName: room?.Name,
            ServicePointId: servicePoint?.Id,
            ServicePointName: servicePoint?.Name,
            SlotStartsAt: slot.StartsAt,
            SlotEndsAt: slot.EndsAt);
    }
}
