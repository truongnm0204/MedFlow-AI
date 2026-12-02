namespace MedFlow.Application.DTOs.DoctorSchedule;

/// <summary>
/// Doctor-facing personal profile built from the existing Doctor/Staff graph. Contact data is
/// limited to the account email and a phone slot; no identity documents or clinical data.
/// </summary>
public sealed record DoctorSelfProfileDto(
    long DoctorId,
    long? UserId,
    string DoctorCode,
    string? StaffCode,
    string FullName,
    string DisplayName,
    string? ProfessionalTitle,
    string? QualificationsSummary,
    string? SpecialtyCode,
    string? SpecialtyName,
    long? DepartmentId,
    string? DepartmentName,
    string? HospitalCode,
    string? HospitalName,
    string? Email,
    string? Phone,
    string? LicenseNumber,
    short? YearsOfExperience,
    string? ProfileImageUrl,
    bool IsActive);
