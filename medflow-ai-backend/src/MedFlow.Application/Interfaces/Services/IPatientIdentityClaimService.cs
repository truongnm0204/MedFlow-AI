using MedFlow.Application.DTOs.Patients;

namespace MedFlow.Application.Interfaces.Services;

public interface IPatientIdentityClaimService
{
    Task<SendIdentityClaimOtpResponse> SendOtpAsync(long actorUserId, CancellationToken ct = default);

    Task<IdentityClaimResponse> CreateAsync(
        long actorUserId,
        CreateIdentityClaimRequest request,
        CancellationToken ct = default);

    Task<IReadOnlyList<IdentityClaimResponse>> GetMineAsync(
        long actorUserId,
        CancellationToken ct = default);

    Task<IdentityClaimResponse> GetMineByIdAsync(
        long actorUserId,
        long claimId,
        CancellationToken ct = default);

    Task<IReadOnlyList<StaffIdentityClaimDto>> GetReviewQueueAsync(
        long actorUserId,
        string? status,
        CancellationToken ct = default);

    Task<IdentityClaimResponse> ApproveAsync(
        long actorUserId,
        long claimId,
        CancellationToken ct = default);

    Task<IdentityClaimResponse> RejectAsync(
        long actorUserId,
        long claimId,
        RejectIdentityClaimRequest request,
        CancellationToken ct = default);

    Task<VerifyFamilyLinkResponse> VerifyFamilyLinkAsync(
        long actorUserId,
        string linkId,
        VerifyFamilyLinkRequest? request = null,
        CancellationToken ct = default);

    Task<IReadOnlyList<PendingFamilyLinkReviewDto>> GetPendingFamilyLinksAsync(
        long actorUserId,
        long? hospitalId = null,
        CancellationToken ct = default);

    Task<RejectFamilyLinkResponse> RejectFamilyLinkAsync(
        long actorUserId,
        string linkId,
        RejectFamilyLinkRequest request,
        CancellationToken ct = default);
}
