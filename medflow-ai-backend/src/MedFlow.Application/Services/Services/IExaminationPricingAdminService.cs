using MedFlow.Application.DTOs.Services;

namespace MedFlow.Application.Services.Services;

public interface IExaminationPricingAdminService
{
    Task<ExaminationPriceRangeDto> GetServicePriceRangeAsync(
        long actorUserId,
        string serviceIdOrCode,
        long? hospitalId = null,
        CancellationToken ct = default);

    Task<ExaminationPriceRangeDto> SetServicePriceRangeAsync(
        long actorUserId,
        string serviceIdOrCode,
        SetExaminationPriceRangeRequest request,
        long? hospitalId = null,
        string? ipAddress = null,
        CancellationToken ct = default);

    Task<DoctorServicePriceListDto> GetDoctorServicePricesAsync(
        long actorUserId,
        string serviceIdOrCode,
        long? hospitalId = null,
        CancellationToken ct = default);

    Task<DoctorServicePriceItemDto> SetDoctorServicePriceAsync(
        long actorUserId,
        string serviceIdOrCode,
        string doctorIdOrCode,
        SetDoctorServicePriceRequest request,
        long? hospitalId = null,
        string? ipAddress = null,
        CancellationToken ct = default);

    Task<DoctorServicePriceByDoctorDto> GetDoctorServicePricesByDoctorAsync(
        long actorUserId,
        string doctorIdOrCode,
        long? hospitalId = null,
        CancellationToken ct = default);

    Task<DoctorServicePriceEntryDto> SetDoctorServicePriceForDoctorAsync(
        long actorUserId,
        string doctorIdOrCode,
        SetDoctorServicePriceByDoctorRequest request,
        long? hospitalId = null,
        string? ipAddress = null,
        CancellationToken ct = default);
}
