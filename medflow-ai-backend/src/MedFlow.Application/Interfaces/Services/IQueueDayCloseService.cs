using MedFlow.Application.DTOs.Visits;

namespace MedFlow.Application.Interfaces.Services;

/// <summary>Job đóng queue entry cuối ngày (#874).</summary>
public interface IQueueDayCloseService
{
    /// <summary>
    /// Đóng các queue entry <c>WAITING/READY</c> chưa bắt đầu:
    /// luôn đóng ngày cũ (&lt; <paramref name="todayLocal"/>);
    /// đóng thêm entry của chính <paramref name="todayLocal"/> khi <paramref name="includeToday"/> = true
    /// (job chạy sau giờ đóng cửa cuối ngày).
    /// </summary>
    Task<QueueDayCloseSummary> CloseEndOfDayQueueEntriesAsync(
        DateOnly todayLocal,
        bool includeToday,
        DateTime nowLocal,
        CancellationToken ct = default);
}
