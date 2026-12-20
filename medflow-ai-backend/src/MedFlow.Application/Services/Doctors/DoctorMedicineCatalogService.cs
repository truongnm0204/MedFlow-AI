using System.Globalization;
using System.Text;
using MedFlow.Application.Common.Time;
using MedFlow.Application.DTOs.Doctors;
using MedFlow.Application.Interfaces.Persistence;
using MedFlow.Application.Interfaces.Services;
using MedFlow.Domain.Constants;
using MedFlow.Domain.Enums;
using MedFlow.Domain.Exceptions;
using Microsoft.EntityFrameworkCore;

namespace MedFlow.Application.Services.Doctors;

/// <summary>
/// Read-only medicine catalog lookup for doctors (prescription picker). Two-layer authz:
/// the controller restricts the route to the DOCTOR role and this service re-validates the
/// actor is an active doctor with a hospital assignment. Medicines are scoped to the doctor's
/// hospital plus shared catalog rows (<c>hospital_id IS NULL</c>), active rows only.
/// </summary>
public sealed class DoctorMedicineCatalogService : IDoctorMedicineCatalogService
{
    public const int DefaultPageSize = 20;
    public const int MaxPageSize = 50;
    private const int MaxQueryLength = 100;

    private readonly IApplicationDbContext _db;
    private readonly TimeProvider _timeProvider;

    public DoctorMedicineCatalogService(IApplicationDbContext db, TimeProvider? timeProvider = null)
    {
        _db = db;
        _timeProvider = timeProvider ?? TimeProvider.System;
    }

    public async Task<DoctorMedicineCatalogResponseDto> SearchAsync(
        long actorUserId,
        GetDoctorMedicinesRequest request,
        CancellationToken ct = default)
    {
        ArgumentNullException.ThrowIfNull(request);

        if (actorUserId <= 0)
        {
            throw new UnauthorizedAccessException("Thông tin định danh người dùng không hợp lệ.");
        }

        if (request.Q != null && request.Q.Trim().Length > MaxQueryLength)
        {
            throw new ValidationException(
                $"Từ khóa tìm kiếm không được vượt quá {MaxQueryLength.ToString(CultureInfo.InvariantCulture)} ký tự.");
        }

        // Contract clamps paging instead of rejecting: page >= 1, pageSize in [1, 50].
        var page = request.Page < 1 ? 1 : request.Page;
        var pageSize = request.PageSize < 1
            ? DefaultPageSize
            : request.PageSize > MaxPageSize
                ? MaxPageSize
                : request.PageSize;

        if (page > int.MaxValue / pageSize)
        {
            throw new ValidationException("Trang vượt quá phạm vi hỗ trợ.");
        }

        var hospitalId = await EnsureDoctorAccessAsync(actorUserId, ct);

        var baseQuery = _db.Medicines
            .AsNoTracking()
            .Where(m => m.IsActive == true)
            .Where(m => m.HospitalId == hospitalId || m.HospitalId == null);

        var trimmedQuery = string.IsNullOrWhiteSpace(request.Q) ? null : request.Q.Trim();

        if (trimmedQuery is null)
        {
            var totalCount = await baseQuery.CountAsync(ct);
            var rows = await baseQuery
                .OrderBy(m => m.Name)
                .ThenBy(m => m.Id)
                .Skip((page - 1) * pageSize)
                .Take(pageSize)
                .ToListAsync(ct);

            return new DoctorMedicineCatalogResponseDto(
                Items: rows.Select(ToDto).ToList(),
                Page: page,
                PageSize: pageSize,
                TotalCount: totalCount);
        }

        // Diacritic-insensitive search: PostgreSQL has no translation-safe unaccent expression
        // through EF Core without a database extension, so the catalog is read into memory and
        // filtered with Vietnamese diacritics stripped on both sides — same approach as the
        // ICD-10 lookup in ConsultationWorkspaceService. Hospital medicine catalogs are small
        // (hundreds of rows), so the scan stays cheap.
        var candidateRows = await baseQuery.ToListAsync(ct);

        var normalizedQuery = RemoveVietnameseDiacritics(trimmedQuery);
        var filtered = candidateRows
            .Where(m => MatchesSearch(m, trimmedQuery, normalizedQuery))
            .OrderBy(m => m.Name, StringComparer.OrdinalIgnoreCase)
            .ThenBy(m => m.Id)
            .ToList();

        var filteredTotal = filtered.Count;
        var pageItems = filtered
            .Skip((page - 1) * pageSize)
            .Take(pageSize)
            .Select(ToDto)
            .ToList();

        return new DoctorMedicineCatalogResponseDto(
            Items: pageItems,
            Page: page,
            PageSize: pageSize,
            TotalCount: filteredTotal);
    }

    private static bool MatchesSearch(
        Domain.Entities.Medicine medicine,
        string trimmedQuery,
        string normalizedQuery)
    {
        if (ContainsOrdinalIgnoreCase(medicine.Name, trimmedQuery) ||
            ContainsOrdinalIgnoreCase(medicine.ActiveIngredient, trimmedQuery) ||
            ContainsOrdinalIgnoreCase(medicine.MedicineCode, trimmedQuery))
        {
            return true;
        }

        if (string.IsNullOrEmpty(normalizedQuery))
        {
            return false;
        }

        return ContainsStripped(medicine.Name, normalizedQuery) ||
               ContainsStripped(medicine.ActiveIngredient, normalizedQuery) ||
               ContainsStripped(medicine.MedicineCode, normalizedQuery);
    }

    private static bool ContainsOrdinalIgnoreCase(string? value, string term)
        => !string.IsNullOrWhiteSpace(value) && value.Contains(term, StringComparison.OrdinalIgnoreCase);

    private static bool ContainsStripped(string? value, string normalizedTerm)
    {
        if (string.IsNullOrWhiteSpace(value))
        {
            return false;
        }

        var stripped = RemoveVietnameseDiacritics(value.Trim());
        return stripped.Contains(normalizedTerm, StringComparison.OrdinalIgnoreCase);
    }

    private static DoctorMedicineCatalogItemDto ToDto(Domain.Entities.Medicine medicine)
        => new(
            MedicineId: medicine.Id,
            MedicineCode: medicine.MedicineCode,
            MedicineName: medicine.Name,
            ActiveIngredient: medicine.ActiveIngredient,
            DosageForm: medicine.DosageForm,
            DispensingUnit: medicine.DispensingUnit,
            Strength: medicine.Strength);

    private async Task<long> EnsureDoctorAccessAsync(long actorUserId, CancellationToken ct)
    {
        var nowUtc = HospitalClock.GetUtcNow(_timeProvider);

        var actorUser = await _db.Users
            .AsNoTracking()
            .FirstOrDefaultAsync(u => u.Id == actorUserId, ct)
            ?? throw new NotFoundException("User", actorUserId);

        if (actorUser.AccountStatus != AccountStatus.ACTIVE)
        {
            throw new ForbiddenException("Tài khoản bác sĩ không ở trạng thái hoạt động.");
        }

        if (actorUser.LockedUntil.HasValue && actorUser.LockedUntil.Value > nowUtc)
        {
            throw new ForbiddenException("Tài khoản bác sĩ đang bị tạm khóa.");
        }

        var actorRoleIds = await _db.UserRoles
            .AsNoTracking()
            .Where(ur => ur.UserId == actorUserId)
            .Select(ur => ur.RoleId)
            .ToListAsync(ct);

        var isDoctor = actorRoleIds.Count > 0 && await _db.Roles
            .AsNoTracking()
            .AnyAsync(
                r => actorRoleIds.Contains(r.Id) && r.Code == RoleNames.Doctor,
                ct);

        if (!isDoctor)
        {
            throw new ForbiddenException("Người dùng không có quyền truy cập danh mục thuốc của bác sĩ.");
        }

        var actorStaff = await _db.Staff
            .AsNoTracking()
            .FirstOrDefaultAsync(s => s.UserId == actorUserId, ct);

        if (actorStaff is null || !actorStaff.HospitalId.HasValue)
        {
            throw new ForbiddenException("Tài khoản bác sĩ chưa được gán cơ sở y tế.");
        }

        if (!string.Equals(actorStaff.Status, "ACTIVE", StringComparison.OrdinalIgnoreCase))
        {
            throw new ForbiddenException("Hồ sơ nhân sự của bác sĩ đã ngừng hoạt động.");
        }

        return actorStaff.HospitalId.Value;
    }

    private static string RemoveVietnameseDiacritics(string text)
    {
        if (string.IsNullOrWhiteSpace(text))
        {
            return string.Empty;
        }

        var normalized = text.Normalize(NormalizationForm.FormD);
        var sb = new StringBuilder(normalized.Length);

        foreach (var ch in normalized)
        {
            var category = CharUnicodeInfo.GetUnicodeCategory(ch);
            if (category == UnicodeCategory.NonSpacingMark)
            {
                continue;
            }

            sb.Append(ch switch
            {
                'đ' => 'd',
                'Đ' => 'D',
                _ => ch,
            });
        }

        return sb.ToString().Normalize(NormalizationForm.FormC);
    }
}
