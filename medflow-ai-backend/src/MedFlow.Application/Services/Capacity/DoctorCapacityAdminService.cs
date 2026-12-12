using System.Globalization;
using MedFlow.Application.Common.Time;
using MedFlow.Application.DTOs.Capacity;
using MedFlow.Application.Interfaces.Persistence;
using MedFlow.Application.Interfaces.Services;
using MedFlow.Application.Services.Appointments;
using MedFlow.Domain.Entities;
using MedFlow.Domain.Exceptions;
using Microsoft.EntityFrameworkCore;

namespace MedFlow.Application.Services.Capacity;

public sealed class DoctorCapacityAdminService : IDoctorCapacityAdminService
{
    public const string CapacityUpdatedAction = "DOCTOR_CAPACITY_SETTING_UPDATED";
    public const string CapacityDeletedAction = "DOCTOR_CAPACITY_SETTING_DELETED";
    public const string CapacityEntityType = "DOCTOR_CAPACITY_SETTING";

    private const int MaxLimit = 1000;

    private readonly IApplicationDbContext _db;
    private readonly IAuditLogger _audit;
    private readonly IDoctorCapacityGuard _guard;
    private readonly TimeProvider _timeProvider;

    public DoctorCapacityAdminService(
        IApplicationDbContext db,
        IAuditLogger audit,
        IDoctorCapacityGuard guard,
        TimeProvider? timeProvider = null)
    {
        _db = db;
        _audit = audit;
        _guard = guard;
        _timeProvider = timeProvider ?? TimeProvider.System;
    }

    public async Task<DoctorCapacityListResponseDto> GetListAsync(long userId, CancellationToken ct = default)
    {
        var hospitalId = await ResolveAdminHospitalIdAsync(userId, ct);
        var nowLocal = HospitalClock.GetNow(_timeProvider);

        var doctors = await _db.Doctors
            .AsNoTracking()
            .Include(d => d.Staff)
            .Where(d => d.HospitalId == hospitalId ||
                        (d.HospitalId == null && d.Staff != null && d.Staff.HospitalId == hospitalId))
            .OrderBy(d => d.DoctorCode)
            .ThenBy(d => d.Id)
            .ToListAsync(ct);

        var doctorIds = doctors.Select(d => d.Id).ToList();
        var settings = await _db.DoctorCapacitySettings
            .AsNoTracking()
            .Where(s => doctorIds.Contains(s.DoctorId) &&
                        s.EffectiveFrom <= nowLocal &&
                        (s.EffectiveTo == null || s.EffectiveTo > nowLocal))
            .OrderByDescending(s => s.EffectiveFrom)
            .ThenByDescending(s => s.Version)
            .ThenByDescending(s => s.Id)
            .ToListAsync(ct);

        var currentByDoctor = settings
            .GroupBy(s => s.DoctorId)
            .ToDictionary(g => g.Key, g => g.First());

        var items = doctors
            .Select(d => BuildDto(d, hospitalId, currentByDoctor.GetValueOrDefault(d.Id), usage: null))
            .ToList();

        return new DoctorCapacityListResponseDto(items);
    }

    public async Task<DoctorCapacitySettingDto> GetAsync(
        long userId,
        long doctorId,
        CancellationToken ct = default)
    {
        var hospitalId = await ResolveAdminHospitalIdAsync(userId, ct);
        var doctor = await LoadScopedDoctorAsync(doctorId, hospitalId, ct);
        var nowLocal = HospitalClock.GetNow(_timeProvider);
        var setting = await LoadEffectiveSettingAsync(doctorId, nowLocal, ct);
        var usage = await _guard.EvaluateAsync(doctorId, nowLocal, ct: ct);

        return BuildDto(doctor, hospitalId, setting, usage);
    }

    public async Task<DoctorCapacitySettingDto> UpdateAsync(
        long userId,
        long doctorId,
        UpdateDoctorCapacityRequest request,
        string? ipAddress,
        CancellationToken ct = default)
    {
        ArgumentNullException.ThrowIfNull(request);

        var hospitalId = await ResolveAdminHospitalIdAsync(userId, ct);
        var doctor = await LoadScopedDoctorAsync(doctorId, hospitalId, ct);

        if (request.DoctorId.HasValue && request.DoctorId.Value != doctorId)
        {
            throw new ValidationException("DoctorId trong body không khớp với bác sĩ trên đường dẫn.");
        }

        var dailyLimit = ValidateOptionalLimit(request.DailyPatientLimit, "Giới hạn bệnh nhân/ngày");
        var shiftLimit = ValidateOptionalLimit(request.ShiftPatientLimit, "Giới hạn bệnh nhân/ca");

        await using var tx = await AppointmentBookingService.BeginTransactionSafeAsync(_db, ct);
        await _db.TryLockDoctorsForUpdateAsync([doctorId], ct);

        var nowLocal = HospitalClock.GetNow(_timeProvider);
        var rows = await _db.DoctorCapacitySettings
            .Where(s => s.DoctorId == doctorId)
            .ToListAsync(ct);

        var current = rows
            .Where(s => s.EffectiveTo == null || s.EffectiveTo > nowLocal)
            .Where(s => s.EffectiveFrom <= nowLocal)
            .OrderByDescending(s => s.EffectiveFrom)
            .ThenByDescending(s => s.Version)
            .ThenByDescending(s => s.Id)
            .FirstOrDefault();

        foreach (var open in rows.Where(s => s.EffectiveTo == null))
        {
            open.EffectiveTo = nowLocal;
        }

        var nextVersion = rows.Select(s => s.Version).DefaultIfEmpty(0).Max() + 1;
        var created = new DoctorCapacitySetting
        {
            HospitalId = hospitalId,
            DoctorId = doctorId,
            DailyLimit = dailyLimit,
            ShiftLimit = shiftLimit,
            Version = nextVersion,
            EffectiveFrom = nowLocal,
            EffectiveTo = null,
        };
        _db.DoctorCapacitySettings.Add(created);

        _audit.Add(
            userId,
            hospitalId,
            CapacityUpdatedAction,
            CapacityEntityType,
            doctorId.ToString(CultureInfo.InvariantCulture),
            new
            {
                HospitalId = hospitalId,
                DoctorId = doctorId,
                DoctorCode = doctor.DoctorCode,
                OldDailyLimit = current?.DailyLimit,
                OldShiftLimit = current?.ShiftLimit,
                DailyLimit = dailyLimit,
                ShiftLimit = shiftLimit,
                Version = nextVersion,
                EffectiveFrom = nowLocal,
            },
            ipAddress);

        await _db.SaveChangesAsync(ct);
        if (tx is not null)
        {
            await tx.CommitAsync(ct);
        }

        var usage = await _guard.EvaluateAsync(doctorId, nowLocal, ct: ct);
        return BuildDto(doctor, hospitalId, created, usage);
    }

    public async Task<DoctorCapacitySettingDto> DeleteAsync(
        long userId,
        long doctorId,
        string? ipAddress,
        CancellationToken ct = default)
    {
        var hospitalId = await ResolveAdminHospitalIdAsync(userId, ct);
        var doctor = await LoadScopedDoctorAsync(doctorId, hospitalId, ct);

        await using var tx = await AppointmentBookingService.BeginTransactionSafeAsync(_db, ct);
        await _db.TryLockDoctorsForUpdateAsync([doctorId], ct);

        var nowLocal = HospitalClock.GetNow(_timeProvider);
        var openRows = await _db.DoctorCapacitySettings
            .Where(s => s.DoctorId == doctorId && s.EffectiveTo == null)
            .ToListAsync(ct);

        if (openRows.Count > 0)
        {
            foreach (var row in openRows)
            {
                row.EffectiveTo = nowLocal;
            }

            _audit.Add(
                userId,
                hospitalId,
                CapacityDeletedAction,
                CapacityEntityType,
                doctorId.ToString(CultureInfo.InvariantCulture),
                new
                {
                    HospitalId = hospitalId,
                    DoctorId = doctorId,
                    DoctorCode = doctor.DoctorCode,
                    RemovedDailyLimit = openRows.OrderByDescending(r => r.Version).First().DailyLimit,
                    RemovedShiftLimit = openRows.OrderByDescending(r => r.Version).First().ShiftLimit,
                    EffectiveTo = nowLocal,
                },
                ipAddress);

            await _db.SaveChangesAsync(ct);
        }

        if (tx is not null)
        {
            await tx.CommitAsync(ct);
        }

        var usage = await _guard.EvaluateAsync(doctorId, nowLocal, ct: ct);
        return BuildDto(doctor, hospitalId, setting: null, usage);
    }

    private async Task<long> ResolveAdminHospitalIdAsync(long userId, CancellationToken ct)
    {
        var hospitalId = await _db.Staff
            .AsNoTracking()
            .Where(s => s.UserId == userId && s.Status == "ACTIVE")
            .Select(s => s.HospitalId)
            .FirstOrDefaultAsync(ct);

        if (hospitalId is null)
        {
            throw new ForbiddenException("Tài khoản quản trị chưa được gán bệnh viện.");
        }

        return hospitalId.Value;
    }

    private async Task<Doctor> LoadScopedDoctorAsync(long doctorId, long hospitalId, CancellationToken ct)
    {
        var doctor = await _db.Doctors
            .AsNoTracking()
            .Include(d => d.Staff)
            .FirstOrDefaultAsync(d => d.Id == doctorId, ct)
            ?? throw new NotFoundException("Doctor", doctorId);

        var doctorHospitalId = doctor.HospitalId ?? doctor.Staff?.HospitalId;
        if (doctorHospitalId != hospitalId)
        {
            throw new ForbiddenException("Bác sĩ không thuộc bệnh viện bạn quản trị.");
        }

        return doctor;
    }

    private Task<DoctorCapacitySetting?> LoadEffectiveSettingAsync(
        long doctorId,
        DateTime nowLocal,
        CancellationToken ct)
        => _db.DoctorCapacitySettings
            .AsNoTracking()
            .Where(s =>
                s.DoctorId == doctorId &&
                s.EffectiveFrom <= nowLocal &&
                (s.EffectiveTo == null || s.EffectiveTo > nowLocal))
            .OrderByDescending(s => s.EffectiveFrom)
            .ThenByDescending(s => s.Version)
            .ThenByDescending(s => s.Id)
            .FirstOrDefaultAsync(ct);

    private static int? ValidateOptionalLimit(int? value, string label)
    {
        if (value is null)
        {
            return null;
        }

        if (value.Value < 1 || value.Value > MaxLimit)
        {
            throw new ValidationException($"{label} phải từ 1 đến {MaxLimit} hoặc để trống (không giới hạn).");
        }

        return value.Value;
    }

    private static DoctorCapacitySettingDto BuildDto(
        Doctor doctor,
        long hospitalId,
        DoctorCapacitySetting? setting,
        DoctorCapacityUsage? usage)
        => new(
            DoctorId: doctor.Id,
            DoctorCode: doctor.DoctorCode,
            DoctorName: doctor.Staff?.FullName,
            HospitalId: hospitalId,
            DailyPatientLimit: setting?.DailyLimit,
            ShiftPatientLimit: setting?.ShiftLimit,
            Version: setting?.Version,
            EffectiveFrom: setting?.EffectiveFrom,
            TodayDailyUsed: usage?.DailyUsed,
            TodayShiftUsed: usage?.ShiftUsed,
            TodayShiftCode: usage?.ShiftCode);
}
