namespace MedFlow.Application.DTOs.Patients;

public sealed record SendIdentityClaimOtpResponse(DateTime ExpiresAt);

public sealed record CreateIdentityClaimRequest(string PatientCode, long HospitalId, string Otp);

public sealed record IdentityClaimResponse(
    long ClaimId,
    string Status,
    DateTime CreatedAt,
    DateTime ExpiresAt,
    DateTime? DecidedAt,
    string? DecisionNote);

public sealed record StaffIdentityClaimDto(
    long ClaimId,
    long RequesterUserId,
    string RequestedPatientCode,
    long? TargetPatientId,
    long? CurrentPatientId,
    long HospitalId,
    string Status,
    DateTime CreatedAt,
    DateTime ExpiresAt);

public sealed record RejectIdentityClaimRequest(string Reason);

public sealed record VerifyFamilyLinkRequest(
    long? OwnerPatientId = null,
    long? MemberPatientId = null,
    long? HospitalId = null);

public sealed record VerifyFamilyLinkResponse(
    long OwnerPatientId,
    long MemberPatientId,
    string VerificationStatus,
    string VerificationMethod,
    long? VerifiedByStaffId,
    DateTime VerifiedAt);

public sealed record PendingFamilyLinkReviewDto(
    string LinkId,
    long OwnerPatientId,
    string OwnerPatientCode,
    string OwnerFullName,
    long MemberPatientId,
    string MemberPatientCode,
    string MemberFullName,
    string? MemberBirthDate,
    string? MemberGender,
    string Relationship,
    bool MemberCreatedByOwner,
    bool HasVerifiedIdentity,
    bool ExistingPatientMatched,
    bool FullNameMatched,
    bool BirthDateMatched,
    bool DemographicsMatched,
    string? RequestedFullName,
    DateTime? SubmittedAt);

public sealed record RejectFamilyLinkRequest(
    string Reason,
    long? HospitalId = null);

public sealed record RejectFamilyLinkResponse(
    long OwnerPatientId,
    long MemberPatientId,
    string VerificationStatus,
    string Reason,
    long? RejectedByStaffId,
    DateTime RejectedAt);
