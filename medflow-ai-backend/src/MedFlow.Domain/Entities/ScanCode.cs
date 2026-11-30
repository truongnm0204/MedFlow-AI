namespace MedFlow.Domain.Entities;

/// <summary>
/// Mã quét QR dùng chung cho các loại phiếu (ADR-0068). PR-1 chỉ phát hành <c>RETURN_SCHEDULE</c>.
/// <para>
/// Không lưu hạn dùng: <see cref="RevokedAt"/> chỉ đánh dấu thu hồi; trạng thái ACTIVE/PROCESSED/EXPIRED
/// được suy ra từ bản ghi nguồn lúc quét. <c>target_id</c> đa hình nên không có FK — service phải xử lý
/// target không còn tồn tại (trả 404).
/// </para>
/// </summary>
public class ScanCode
{
    public long Id { get; set; }

    /// <summary>Mã in trên phiếu, dạng <c>&lt;PREFIX&gt;-&lt;10 ký tự&gt;</c> (ví dụ <c>RS-7K2MPQ9XTB</c>).</summary>
    public string Code { get; set; } = string.Empty;

    public string TargetType { get; set; } = Constants.ScanCodeTargetTypes.ReturnSchedule;

    public long TargetId { get; set; }

    public long HospitalId { get; set; }

    public DateTime CreatedAt { get; set; }

    public long? CreatedByUserId { get; set; }

    public DateTime? RevokedAt { get; set; }

    public long? RevokedByUserId { get; set; }
}
