namespace MedFlow.Application.DTOs.Doctors;

public sealed record DoctorServiceAuthorizationOptionDto(
    long ServiceId,
    string ServiceCode,
    string Name,
    long? DepartmentId,
    string? DepartmentName,
    bool IsAuthorized);

public sealed record DoctorServiceAuthorizationsResponseDto(
    long DoctorId,
    string DoctorCode,
    string DoctorName,
    long? HospitalId,
    long? DepartmentId,
    string? DepartmentName,
    IReadOnlyList<DoctorServiceAuthorizationOptionDto> Services);

public sealed record UpdateDoctorServiceAuthorizationsRequest(
    IReadOnlyList<long>? ServiceIds = null);
