using MedFlow.Application.DTOs.Reception;

namespace MedFlow.Application.Interfaces.Services;

public interface IReceptionAppointmentDetailService
{
    Task<ReceptionAppointmentDetailDto> GetAppointmentDetailAsync(
        long actorUserId,
        string idOrCode,
        string? ipAddress = null,
        CancellationToken ct = default);
}
