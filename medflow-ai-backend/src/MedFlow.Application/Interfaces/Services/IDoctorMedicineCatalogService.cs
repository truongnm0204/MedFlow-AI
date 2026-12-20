using MedFlow.Application.DTOs.Doctors;

namespace MedFlow.Application.Interfaces.Services;

public interface IDoctorMedicineCatalogService
{
    Task<DoctorMedicineCatalogResponseDto> SearchAsync(
        long actorUserId,
        GetDoctorMedicinesRequest request,
        CancellationToken ct = default);
}
