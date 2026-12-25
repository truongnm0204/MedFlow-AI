using MedFlow.Application.DTOs.Patients;

namespace MedFlow.Application.Interfaces.Services;

public interface IPatientMedicalRecordService
{
    Task<PatientMedicalRecordListResponseDto> GetMyMedicalRecordsAsync(
        long actorUserId,
        GetPatientMedicalRecordsRequest? request,
        CancellationToken ct = default,
        string? ipAddress = null);

    Task<PatientMedicalRecordDetailDto> GetMyMedicalRecordAsync(
        long actorUserId,
        string? idOrCode,
        CancellationToken ct = default,
        string? ipAddress = null);

    Task<PatientMedicalRecordDetailDto> GetDoctorMedicalRecordAsync(
        long actorUserId,
        string? idOrCode,
        CancellationToken ct = default,
        string? ipAddress = null)
        => throw new NotSupportedException("GetDoctorMedicalRecordAsync is not implemented by this test double.");

    Task RecordDoctorMedicalRecordPrintAuditAsync(
        long actorUserId,
        string? idOrCode,
        string? docFilter = null,
        string? prescriptionCode = null,
        CancellationToken ct = default,
        string? ipAddress = null)
        => throw new NotSupportedException("RecordDoctorMedicalRecordPrintAuditAsync is not implemented by this test double.");
}
