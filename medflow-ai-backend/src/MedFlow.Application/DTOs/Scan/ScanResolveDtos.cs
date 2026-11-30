namespace MedFlow.Application.DTOs.Scan;

/// <summary>
/// Kết quả quét mã (contract chốt cho FE bước 1 — plan mục 3).
/// Không trả SĐT, ngày sinh, địa chỉ, kết quả CLS hay chẩn đoán.
/// </summary>
public sealed record ScanResolveResponseDto(
    string Type,
    string Code,
    string State,
    string? StateMessage,
    ScanResolveTargetDto? Target,
    IReadOnlyList<string> AllowedActions);

public sealed record ScanResolveTargetDto(
    string ScheduleCode,
    string? VisitCode,
    string? PatientCode,
    string? PatientName,
    string Status,
    string StatusLabel,
    DateTime ScheduledReturnAt,
    DateTime ExpectedResultAt);
