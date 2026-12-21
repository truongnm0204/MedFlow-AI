namespace MedFlow.Application.DTOs.Ai;

/// <summary>
/// Thẻ bác sĩ gợi ý đặt khám trong câu trả lời AI — dữ liệu thật, chỉ đọc từ DB.
/// <c>DoctorId</c>/<c>ServiceId</c>/<c>ShiftId</c> (trong <c>NextShifts</c>) đều là chuỗi số,
/// truyền thẳng được vào <c>CreateAppointmentRequest</c> (mode doctor). Tối đa 3 ca trong
/// <c>NextShifts</c>, xếp theo thời gian gần nhất trước, theo giờ demo (TimeProvider) và
/// lead-time của policy. <c>ExaminationPrice</c> là giá theo cấu hình bác sĩ+dịch vụ nếu có,
/// ngược lại giá mặc định của dịch vụ; null khi chưa niêm yết.
/// </summary>
public sealed record AiChatDoctorCardDto(
    string DoctorId,
    string DoctorCode,
    string FullName,
    string? Title,
    string DepartmentName,
    string? RoomName,
    string ServiceId,
    decimal? ExaminationPrice,
    IReadOnlyList<AiChatDoctorShiftDto> NextShifts);
