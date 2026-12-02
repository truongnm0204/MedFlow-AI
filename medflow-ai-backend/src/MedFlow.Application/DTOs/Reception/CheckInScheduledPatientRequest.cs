namespace MedFlow.Application.DTOs.Reception;

/// <summary>
/// Payload check-in tại quầy. Sinh hiệu CHỈ nhập ở bác sĩ; các field
/// <see cref="BloodPressure"/>, <see cref="HeartRate"/>, <see cref="Temperature"/>
/// được giữ để tương thích ngược nhưng bị bỏ qua hoàn toàn (không validate, không lưu).
/// </summary>
public sealed record CheckInScheduledPatientRequest(
    string? ReasonForVisit = null,
    string? BloodPressure = null,
    int? HeartRate = null,
    double? Temperature = null,
    bool? IsIdentityVerified = null,
    bool? IdentityVerified = null,
    bool? IsInsuranceVerified = null,
    string? Priority = null,
    bool? PriorityVerificationConfirmed = null,
    string? Notes = null,
    long? AppointmentId = null,
    string? AppointmentCode = null,
    bool? AllowNewEpisodeWhileVisitOpen = null,
    string? VisitPurpose = null);
