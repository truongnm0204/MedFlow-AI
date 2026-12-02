namespace MedFlow.Application.DTOs.DoctorSchedule;

/// <summary>
/// Query for a doctor's personal profile. Doctors may only omit <see cref="DoctorId"/> and read
/// their own profile; hospital admins must supply a doctor from their own hospital.
/// </summary>
public sealed record GetDoctorProfileRequest(long? DoctorId = null);
