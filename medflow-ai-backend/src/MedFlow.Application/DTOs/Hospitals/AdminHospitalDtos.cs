namespace MedFlow.Application.DTOs.Hospitals;

public class GetAdminHospitalsRequest
{
    public string? Keyword { get; set; }
    public string? Status { get; set; } = "ALL";
    public int Page { get; set; } = 1;
    public int PageSize { get; set; } = 20;
}

public record AdminHospitalMetricsDto(
    int TotalHospitals,
    int ActiveHospitals,
    int InactiveHospitals,
    int TotalDepartments,
    int TotalRooms);

public record AdminHospitalItemDto(
    long Id,
    string HospitalCode,
    string Name,
    string? Address,
    bool IsActive,
    int DepartmentsCount,
    int ActiveDepartmentsCount,
    int ActiveRoomsCount,
    int ActiveStaffCount);

public record AdminHospitalListResponseDto(
    IReadOnlyList<AdminHospitalItemDto> Data,
    int Total,
    int Page,
    int PageSize,
    int TotalPages,
    AdminHospitalMetricsDto Metrics);

public record AdminHospitalDependencySummaryDto(
    long HospitalId,
    string HospitalCode,
    string Name,
    int ActiveDepartmentsCount,
    int ActiveRoomsCount,
    int ActiveStaffCount,
    int ActiveServicesCount,
    bool CanDeactivate,
    string? BlockingReason);

public record CreateHospitalRequest(
    string HospitalCode,
    string Name,
    string? Address,
    bool IsActive = true);

public record UpdateHospitalRequest(
    string HospitalCode,
    string Name,
    string? Address,
    bool? IsActive = null);
