namespace MedFlow.Application.DTOs.DoctorSchedule;

/// <summary>
/// Query for the patients registered to one examination slot. Doctors read their own slot;
/// hospital admins must supply the target doctor.
/// </summary>
public sealed record GetShiftPatientsRequest(long? DoctorId = null);
