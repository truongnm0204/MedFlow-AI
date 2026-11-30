using MedFlow.Application.DTOs.Scan;

namespace MedFlow.Application.Interfaces.Services;

/// <summary>
/// Resolve mã quét của bệnh nhân (role PATIENT), chỉ trả bản ghi thuộc hồ sơ của chính user
/// hoặc người thân có link gia đình VERIFIED (STAFF/OTP). Không dùng chung endpoint staff.
/// </summary>
public interface IPatientScanResolveService
{
    Task<PatientScanResolveResponseDto> ResolveAsync(
        long actorUserId,
        string? rawCode,
        string? ipAddress = null,
        CancellationToken ct = default);
}
