using MedFlow.Application.DTOs.Reception;

namespace MedFlow.Application.Interfaces.Services;

/// <summary>
/// Read-only reception dispatch board for the doctor step of registration.
/// Doctor mode returns the registered doctor with capacity warnings and, only when that
/// doctor is full or near full, lighter alternatives. Service mode lists service-authorized
/// doctors that still have room, ordered by load and paged.
/// </summary>
public interface IReceptionDoctorDispatchService
{
    Task<ReceptionDoctorModeResponseDto> GetDoctorModeAsync(
        long actorUserId,
        string doctorIdOrCode,
        ReceptionDoctorDispatchQuery query,
        CancellationToken ct = default);

    Task<ReceptionServiceDoctorsResponseDto> GetServiceModeAsync(
        long actorUserId,
        string serviceIdOrCode,
        ReceptionServiceDoctorDispatchQuery query,
        CancellationToken ct = default);
}
