using MedFlow.Application.DTOs.Appointments;
using MedFlow.Application.DTOs.Reception;

namespace MedFlow.Application.Services.Appointments;

public interface IAppointmentCancelService
{
    Task<AppointmentDetailDto> CancelMyAppointmentAsync(
        long userId,
        string? idOrCode,
        CancelAppointmentRequest? request,
        string? ipAddress,
        CancellationToken ct = default);

    Task<ReceptionCancelAppointmentResponseDto> CancelAppointmentAtReceptionAsync(
        long actorUserId,
        string? idOrCode,
        ReceptionCancelAppointmentRequest? request,
        string? ipAddress = null,
        CancellationToken ct = default);
}
