using MedFlow.Application.DTOs.Kpi;

namespace MedFlow.Application.Interfaces.Services;

public interface IKpiDashboardService
{
    Task<DoctorKpiDashboardResponseDto> GetDoctorKpisAsync(
        long actorUserId,
        GetKpiDashboardRequest request,
        CancellationToken ct = default);

    Task<ReceptionKpiDashboardResponseDto> GetReceptionKpisAsync(
        long actorUserId,
        GetKpiDashboardRequest request,
        CancellationToken ct = default);

    Task<AdminKpiDashboardResponseDto> GetAdminKpisAsync(
        long actorUserId,
        GetKpiDashboardRequest request,
        CancellationToken ct = default);
}
