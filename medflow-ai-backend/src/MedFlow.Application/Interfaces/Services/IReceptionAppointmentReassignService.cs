using MedFlow.Application.DTOs.Reception;

namespace MedFlow.Application.Interfaces.Services;

/// <summary>
/// Lễ tân đổi bác sĩ/khung giờ cho lịch hẹn trước check-in, trong cùng ngày hẹn và cùng dịch vụ.
/// Role RECEPTION + permission PATIENT_CHECKIN + cùng cơ sở y tế (khác cơ sở trả 404).
/// </summary>
public interface IReceptionAppointmentReassignService
{
    Task<IReadOnlyList<ReceptionAlternativeSlotDto>> GetAlternativeSlotsAsync(
        long actorUserId,
        string idOrCode,
        CancellationToken ct = default);

    Task<ReceptionReassignSlotResponseDto> ReassignSlotAsync(
        long actorUserId,
        string idOrCode,
        ReceptionReassignSlotRequest request,
        string? ipAddress = null,
        CancellationToken ct = default);
}
