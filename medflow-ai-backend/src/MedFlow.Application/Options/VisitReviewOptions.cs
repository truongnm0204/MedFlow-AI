namespace MedFlow.Application.Options;

/// <summary>
/// Danh sách rà soát visit chưa hoàn tất (#1006).
/// <para>
/// Mốc đưa một visit vào danh sách là CẤU HÌNH ĐƯỢC; mặc định 7 ngày. Owner chưa chốt số cuối
/// cùng nên không hard-code trong service. Đơn vị: ngày, tính từ lần hoạt động gần nhất của visit
/// (<c>last_resumed_at</c> / <c>ready_for_return_at</c> / <c>checked_in_at</c>).
/// </para>
/// </summary>
public sealed class VisitReviewOptions
{
    public const string SectionName = "VisitReview";
    public const int DefaultPendingThresholdDays = 7;

    public int PendingThresholdDays { get; set; } = DefaultPendingThresholdDays;
}
