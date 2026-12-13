namespace MedFlow.Domain.Entities;

/// <summary>
/// Phiếu hẹn trả kết quả cận lâm sàng (#873 / Baseline IX.4, XII.3).
/// Tách biệt thời điểm dự kiến có kết quả (<see cref="ExpectedResultAt"/>) và thời điểm hẹn
/// bệnh nhân quay lại (<see cref="ScheduledReturnAt"/>). Mốc 7 ngày Incomplete Visit tính từ
/// <see cref="ScheduledReturnAt"/>, không phải ngày tạo lượt khám.
/// </summary>
public class VisitReturnSchedule
{
    public long Id { get; set; }
    public long HospitalId { get; set; }
    public long VisitId { get; set; }
    public long? DiagnosticOrderId { get; set; }
    public string ScheduleCode { get; set; } = string.Empty;
    public DateTime ExpectedResultAt { get; set; }
    public DateTime ScheduledReturnAt { get; set; }
    public string Status { get; set; } = Constants.VisitReturnScheduleStatuses.Scheduled;
    public string? Instructions { get; set; }
    public string? Note { get; set; }
    public DateTime? ArrivedAt { get; set; }
    public DateTime? NoShowAt { get; set; }
    public DateTime? IncompleteAt { get; set; }
    public DateTime? CancelledAt { get; set; }
    public long? CancelledByUserId { get; set; }
    public string? CancellationReason { get; set; }
    public int RescheduleCount { get; set; }
    public DateTime CreatedAt { get; set; }
    public long? CreatedByUserId { get; set; }
    public DateTime? UpdatedAt { get; set; }
    public long? UpdatedByUserId { get; set; }
    public DateTime? LastStatusChangedAt { get; set; }
    public int Version { get; set; } = 1;
}
