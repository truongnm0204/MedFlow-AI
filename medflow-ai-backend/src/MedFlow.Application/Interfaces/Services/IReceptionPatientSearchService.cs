using MedFlow.Application.DTOs.Reception;

namespace MedFlow.Application.Interfaces.Services;

public interface IReceptionPatientSearchService
{
    Task<SearchPatientsResponseDto> SearchPatientsAsync(
        SearchPatientsRequest request,
        CancellationToken ct = default,
        long? actorUserId = null);

    Task<ReceptionDashboardSummaryDto> GetDashboardSummaryAsync(
        long actorUserId,
        CancellationToken ct = default)
        => Task.FromResult(new ReceptionDashboardSummaryDto(0, 0, 0, 0));

    Task<ReceptionUpcomingAppointmentsResponseDto> GetUpcomingAppointmentsAsync(
        long actorUserId,
        int? days = null,
        CancellationToken ct = default)
        => Task.FromResult(new ReceptionUpcomingAppointmentsResponseDto(
            DateTime.UtcNow,
            DateTime.UtcNow,
            DateTime.UtcNow,
            days ?? 7,
            0,
            []));
}
