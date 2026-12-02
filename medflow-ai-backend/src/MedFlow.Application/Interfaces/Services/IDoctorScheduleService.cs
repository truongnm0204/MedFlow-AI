using MedFlow.Application.DTOs.DoctorSchedule;

namespace MedFlow.Application.Interfaces.Services;

public interface IDoctorScheduleService
{
    Task<DoctorScheduleResponseDto> GetScheduleAsync(
        long actorUserId,
        GetDoctorScheduleRequest request,
        CancellationToken ct = default);

    Task<ShiftPatientListResponseDto> GetShiftPatientsAsync(
        long actorUserId,
        long shiftId,
        GetShiftPatientsRequest request,
        CancellationToken ct = default);

    Task<DoctorSelfProfileDto> GetProfileAsync(
        long actorUserId,
        GetDoctorProfileRequest request,
        CancellationToken ct = default);
}
