namespace MedFlow.Application.DTOs.Ai;

/// <summary>
/// Một ca còn chỗ của bác sĩ trong thẻ gợi ý đặt khám. <c>ShiftId</c> là PK của
/// <c>examination_slots</c> ở dạng chuỗi — cùng shape với <c>BookingTimeSlotDto.Id</c> và dùng được
/// trực tiếp làm <c>CreateAppointmentRequest.SlotOrShiftId</c> khi đặt ở chế độ doctor.
/// <c>Date</c> định dạng yyyy-MM-dd (giống <c>BookingDateOptionDto.DateIso</c>), <c>Label</c>
/// là khung giờ "HH:mm–HH:mm" (giống <c>BookingTimeSlotDto.TimeRange</c>), <c>Remaining</c>
/// là số chỗ còn lại (giống <c>BookingTimeSlotDto.RemainingSlots</c>).
/// </summary>
public sealed record AiChatDoctorShiftDto(
    string Date,
    string ShiftId,
    string Label,
    int Remaining);
