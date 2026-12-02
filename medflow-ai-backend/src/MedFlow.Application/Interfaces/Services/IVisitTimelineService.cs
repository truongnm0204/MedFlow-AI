using MedFlow.Application.DTOs.Visits;

namespace MedFlow.Application.Interfaces.Services;

/// <summary>Timeline vận hành của lượt khám cho bệnh nhân/người thân, lễ tân và bác sĩ phụ trách.</summary>
public interface IVisitTimelineService
{
    /// <summary>GET theo mã/id lượt khám.</summary>
    Task<VisitTimelineDto> GetVisitTimelineAsync(
        long actorUserId,
        string visitIdOrCode,
        CancellationToken ct = default);

    /// <summary>GET theo mã/id lịch hẹn (alias); trả lượt khám gắn với lịch hẹn.</summary>
    Task<VisitTimelineDto> GetAppointmentTimelineAsync(
        long actorUserId,
        string appointmentIdOrCode,
        CancellationToken ct = default);
}
