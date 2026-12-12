namespace MedFlow.Domain.Entities;

public class PatientFamilyLink
{
    public long OwnerPatientId { get; set; }
    public long MemberPatientId { get; set; }
    public string? Relationship { get; set; }
    public string? VerificationStatus { get; set; }
    public string? VerificationMethod { get; set; }
    public long? VerifiedByStaffId { get; set; }
    public DateTime? VerifiedAt { get; set; }
    /// <summary>Giới hạn quyền booking của link LEGACY (giờ VN, không timezone).</summary>
    public DateTime? LegacyAccessUntil { get; set; }
    public DateTime? ValidUntil { get; set; }
    public DateTime? RevokedAt { get; set; }
    /// <summary>
    /// True khi hồ sơ member do chính chủ tài khoản tạo trong luồng thêm người thân (case a);
    /// false khi đây là liên kết tới hồ sơ đã có sẵn trong viện (case b).
    /// Chỉ ảnh hưởng hiển thị thông tin PENDING, không cấp thêm quyền.
    /// </summary>
    public bool MemberCreatedByOwner { get; set; }
    /// <summary>
    /// Lý do lễ tân từ chối yêu cầu liên kết (khi VerificationStatus = REJECTED).
    /// Null với mọi trạng thái khác; bị xóa khi chủ hồ sơ gỡ link hoặc gửi lại yêu cầu.
    /// </summary>
    public string? RejectionReason { get; set; }

    public Patient? OwnerPatient { get; set; }
    public Patient? MemberPatient { get; set; }
}
