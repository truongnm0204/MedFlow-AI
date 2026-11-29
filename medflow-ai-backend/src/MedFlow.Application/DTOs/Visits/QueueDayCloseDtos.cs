namespace MedFlow.Application.DTOs.Visits;

/// <summary>
/// Kết quả job đóng queue entry cuối ngày (#874 / BR-BF02-15, BR-BF05-11).
/// Chỉ đóng WAITING/READY chưa bắt đầu; IN_PROGRESS và các trạng thái khác giữ nguyên.
/// </summary>
public sealed record QueueDayCloseSummary(
    int ClosedCount,
    int PriorDayClosedCount,
    int SameDayClosedCount,
    int PreservedInProgressCount);
