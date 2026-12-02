namespace MedFlow.Application.DTOs.Services;

public sealed record SetExaminationPriceRangeRequest(
    decimal? MinPrice = null,
    decimal? MaxPrice = null,
    string? ValidFrom = null,
    string? EffectiveFrom = null,
    string? ValidTo = null,
    string? Reason = null);

public sealed record ExaminationPriceRangeHistoryDto(
    long Id,
    decimal MinPrice,
    decimal MaxPrice,
    DateTime EffectiveFrom,
    DateTime? EffectiveTo,
    string Status,
    string? Reason,
    DateTime? CreatedAt);

public sealed record ExaminationPriceRangeDto(
    long ServiceId,
    string ServiceCode,
    string ServiceName,
    decimal? MinPrice,
    decimal? MaxPrice,
    DateTime? EffectiveFrom,
    DateTime? EffectiveTo,
    bool HasActiveRange,
    string? Reason,
    IReadOnlyList<ExaminationPriceRangeHistoryDto> History);

public sealed record SetDoctorServicePriceRequest(
    decimal? PriceAmount = null,
    decimal? Price = null,
    string? ValidFrom = null,
    string? EffectiveFrom = null,
    string? ValidTo = null,
    string? Reason = null);

public sealed record DoctorServicePriceHistoryDto(
    long Id,
    decimal PriceAmount,
    DateTime EffectiveFrom,
    DateTime? EffectiveTo,
    string Status,
    string? Reason,
    long? SetByUserId,
    DateTime? CreatedAt);

public sealed record DoctorServicePriceItemDto(
    long DoctorId,
    string DoctorCode,
    string DoctorName,
    string? ProfessionalTitle,
    bool IsAuthorized,
    decimal? CurrentPriceAmount,
    string? CurrentSource,
    DateTime? EffectiveFrom,
    DateTime? EffectiveTo,
    IReadOnlyList<DoctorServicePriceHistoryDto> History);

public sealed record DoctorServicePriceListDto(
    long ServiceId,
    string ServiceCode,
    string ServiceName,
    decimal? MinPrice,
    decimal? MaxPrice,
    IReadOnlyList<DoctorServicePriceItemDto> Doctors);

/// <summary>FE B3 contract: one effective price row for a doctor+service pair.</summary>
public sealed record DoctorServicePriceEntryDto(
    long DoctorId,
    long ServiceId,
    string ServiceCode,
    string ServiceName,
    decimal? PriceAmount,
    DateTime? EffectiveFrom,
    DateTime? EffectiveTo,
    string? PriceSource,
    decimal? MinPrice,
    decimal? MaxPrice);

public sealed record DoctorServicePriceByDoctorDto(
    long DoctorId,
    string DoctorCode,
    string DoctorName,
    string? ProfessionalTitle,
    IReadOnlyList<DoctorServicePriceEntryDto> Services);

public sealed record SetDoctorServicePriceByDoctorRequest(
    string? ServiceId = null,
    string? ServiceCode = null,
    decimal? PriceAmount = null,
    decimal? Price = null,
    string? ValidFrom = null,
    string? EffectiveFrom = null,
    string? ValidTo = null,
    string? Reason = null);
