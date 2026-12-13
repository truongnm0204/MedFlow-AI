using MedFlow.Application.DTOs.Visits;

namespace MedFlow.Application.Interfaces.Services;

/// <summary>Phiếu hẹn trả kết quả CLS (#873).</summary>
public interface IVisitReturnScheduleService
{
    Task<VisitReturnScheduleDto> CreateAsync(
        long actorUserId,
        CreateVisitReturnScheduleRequest request,
        string? ipAddress = null,
        CancellationToken ct = default);

    Task<VisitReturnScheduleDto> GetAsync(
        long actorUserId,
        string idOrCode,
        CancellationToken ct = default);

    Task<VisitReturnScheduleListResponseDto> ListAsync(
        long actorUserId,
        GetVisitReturnSchedulesRequest? request = null,
        CancellationToken ct = default);

    Task<VisitReturnScheduleDto> RescheduleAsync(
        long actorUserId,
        string idOrCode,
        RescheduleVisitReturnScheduleRequest request,
        string? ipAddress = null,
        CancellationToken ct = default);

    Task<VisitReturnScheduleDto> ArriveAsync(
        long actorUserId,
        string idOrCode,
        ArriveVisitReturnScheduleRequest? request = null,
        string? ipAddress = null,
        CancellationToken ct = default);

    Task<VisitReturnScheduleDto> MarkNoShowAsync(
        long actorUserId,
        string idOrCode,
        MarkVisitReturnScheduleNoShowRequest? request = null,
        string? ipAddress = null,
        CancellationToken ct = default);

    /// <summary>Huỷ phiếu hẹn trả kết quả (#1007): chỉ khi SCHEDULED/RESCHEDULED, bắt buộc lý do, audit đầy đủ.</summary>
    Task<VisitReturnScheduleDto> CancelAsync(
        long actorUserId,
        string idOrCode,
        CancelVisitReturnScheduleRequest request,
        string? ipAddress = null,
        CancellationToken ct = default);

    Task<VisitReturnScheduleTicketDto> GetTicketAsync(
        long actorUserId,
        string idOrCode,
        CancellationToken ct = default);

    Task<VisitReturnScheduleTicketDto> PrintTicketAsync(
        long actorUserId,
        string idOrCode,
        PrintVisitReturnScheduleTicketRequest? request = null,
        string? ipAddress = null,
        CancellationToken ct = default);

    /// <summary>
    /// Background sweep: đánh dấu Incomplete Visit quá hạn 7 ngày và phát thông báo
    /// kết quả sớm/trễ (idempotent). KHÔNG thay đổi status lâm sàng/chẩn đoán/kết quả CLS.
    /// </summary>
    Task<VisitReturnScheduleSweepSummary> ProcessDueSchedulesAsync(
        DateTime nowLocal,
        CancellationToken ct = default);
}
