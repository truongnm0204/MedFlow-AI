namespace MedFlow.Application.DTOs.DoctorSchedule;

/// <summary>
/// Query for a doctor's shift schedule in a hospital-local (Asia/Ho_Chi_Minh) date range.
/// Doctors may only omit <see cref="DoctorId"/> and read their own schedule; hospital admins
/// must supply the target doctor.
/// </summary>
public sealed record GetDoctorScheduleRequest(
    long? DoctorId = null,
    DateOnly? FromDate = null,
    DateOnly? ToDate = null);
