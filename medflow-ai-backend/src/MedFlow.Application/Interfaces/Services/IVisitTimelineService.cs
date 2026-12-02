using MedFlow.Application.DTOs.Visits;

namespace MedFlow.Application.Interfaces.Services;

/// <summary>Phạm vi người xem của từng alias timeline.</summary>
public enum VisitTimelineAudience
{
    /// <summary>Canonical staff route: lễ tân, bác sĩ phụ trách hoặc CLS được phân công.</summary>
    StaffOnly,
    /// <summary>Alias bác sĩ.</summary>
    DoctorOnly,
    /// <summary>Alias lễ tân.</summary>
    ReceptionOnly,
    /// <summary>Alias cổng bệnh nhân: bản thân/người thân theo PatientAccessScope.</summary>
    PatientOnly,
    /// <summary>Alias lịch hẹn: bệnh nhân/người thân hoặc staff hợp lệ.</summary>
    AnyAuthorized
}

/// <summary>Timeline vận hành của lượt khám cho bệnh nhân/người thân và nhân sự được phân quyền.</summary>
public interface IVisitTimelineService
{
    /// <summary>GET theo mã/id lượt khám với phạm vi người xem tương ứng alias.</summary>
    Task<VisitTimelineDto> GetVisitTimelineAsync(
        long actorUserId,
        string visitIdOrCode,
        VisitTimelineAudience audience,
        CancellationToken ct = default);

    /// <summary>GET theo mã/id lịch hẹn (alias); trả lượt khám gắn với lịch hẹn.</summary>
    Task<VisitTimelineDto> GetAppointmentTimelineAsync(
        long actorUserId,
        string appointmentIdOrCode,
        CancellationToken ct = default);
}
