namespace MedFlow.Application.DTOs.Services;

public record ServiceDepartmentOptionDto(
    string Id,
    string Code,
    string Name);

public record ServiceSearchResponseDto(
    IReadOnlyList<ExaminationServiceDto> Data,
    int Total,
    int Page,
    int PageSize,
    int TotalPages,
    IReadOnlyList<ServiceDepartmentOptionDto>? Departments = null);
