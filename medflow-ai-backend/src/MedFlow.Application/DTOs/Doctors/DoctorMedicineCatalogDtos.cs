namespace MedFlow.Application.DTOs.Doctors;

public sealed record GetDoctorMedicinesRequest(
    string? Q = null,
    int Page = 1,
    int PageSize = 20);

public sealed record DoctorMedicineCatalogItemDto(
    long MedicineId,
    string? MedicineCode,
    string MedicineName,
    string? ActiveIngredient,
    string? DosageForm,
    string? DispensingUnit,
    string? Strength);

public sealed record DoctorMedicineCatalogResponseDto(
    IReadOnlyList<DoctorMedicineCatalogItemDto> Items,
    int Page,
    int PageSize,
    int TotalCount);
