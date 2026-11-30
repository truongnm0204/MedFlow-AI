namespace MedFlow.Application.DTOs.Scan;

/// <summary>
/// Kết quả bệnh nhân tự quét mã trên phiếu của mình (PR-5). Khác endpoint staff:
/// <c>target</c> chỉ chứa thông tin hiển thị trên phiếu, không có id nội bộ hay dữ liệu lâm sàng;
/// <c>allowedActions</c> chỉ có <c>VIEW</c> (bệnh nhân không có hành động staff).
/// </summary>
public sealed record PatientScanResolveResponseDto(
    string Type,
    string Code,
    string State,
    string? StateMessage,
    PatientScanTargetDto? Target,
    IReadOnlyList<string> AllowedActions);

/// <summary>
/// Thông tin phiếu tối giản cho bệnh nhân/chủ hồ sơ đã xác minh. Shape phẳng giống
/// <see cref="ScanResolveTargetDto"/> nhưng bỏ id nội bộ và thêm tên bệnh viện/khoa hiển thị trên phiếu.
/// Chỉ các field tương ứng với loại phiếu được populate; còn lại null.
/// </summary>
public sealed record PatientScanTargetDto(
    string? PatientCode = null,
    string? PatientName = null,
    string? ScheduleCode = null,
    string? VisitCode = null,
    DateTime? ScheduledReturnAt = null,
    DateTime? ExpectedResultAt = null,
    string? AppointmentCode = null,
    DateTime? ScheduledAt = null,
    string? ScheduledTimeRange = null,
    string? OrderCode = null,
    string? Status = null,
    string? StatusLabel = null,
    string? PresenceState = null,
    string? ServiceName = null,
    string? ServicePointName = null,
    string? RoomName = null,
    string? DepartmentName = null,
    string? HospitalName = null,
    string? DoctorName = null,
    string? QueueTicketNo = null);
