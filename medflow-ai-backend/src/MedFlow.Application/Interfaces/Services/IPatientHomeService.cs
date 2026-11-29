using MedFlow.Application.DTOs.Patients;

namespace MedFlow.Application.Interfaces.Services;

public interface IPatientHomeService
{
    Task<PatientHomeSummaryResponse> GetMyHomeAsync(long userId, CancellationToken ct = default);
}
