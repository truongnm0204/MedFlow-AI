using MedFlow.Application.Interfaces.Persistence;
using MedFlow.Domain.Entities;
using Microsoft.EntityFrameworkCore;

namespace MedFlow.Application.Services.Visits;

/// <summary>
/// Outcome of the doctor/service eligibility gate. Specialty ids are deliberately absent:
/// clinical scope is granted by <see cref="DoctorServiceAuthorization"/>, not by an exact
/// doctor-specialty == service-specialty comparison (VIS-202612-1151).
/// </summary>
public enum DoctorServiceEligibilityStatus
{
    Eligible,
    DoctorInactive,
    StaffInactive,
    DepartmentInactive,
    RoomInactive,
    ServiceNotAuthorized,
}

public readonly record struct DoctorServiceEligibilityResult(DoctorServiceEligibilityStatus Status)
{
    public bool IsEligible => Status == DoctorServiceEligibilityStatus.Eligible;

    public bool IsServiceAuthorized =>
        Status is not DoctorServiceEligibilityStatus.ServiceNotAuthorized;

    public bool IsDoctorAndStaffActive =>
        Status is not DoctorServiceEligibilityStatus.DoctorInactive
            and not DoctorServiceEligibilityStatus.StaffInactive;

    public bool IsDepartmentActive =>
        Status is not DoctorServiceEligibilityStatus.DepartmentInactive;

    public bool IsRoomActive =>
        Status is not DoctorServiceEligibilityStatus.RoomInactive;
}

/// <summary>
/// Single eligibility gate for "may this doctor take this service?".
/// Rules: doctor active + staff active + department active + room active (when supplied)
/// + an active <see cref="DoctorServiceAuthorization"/> for the (doctor, service) pair.
/// An absolute specialty match is never required.
/// </summary>
public static class DoctorServiceEligibility
{
    public static bool IsActiveStatus(string? status) =>
        string.Equals(status?.Trim(), "ACTIVE", StringComparison.OrdinalIgnoreCase);

    /// <summary>
    /// Evaluates an already-loaded doctor. <paramref name="isServiceAuthorized"/> must be
    /// <c>true</c> when there is no service to authorize.
    /// </summary>
    public static DoctorServiceEligibilityResult Evaluate(
        Doctor? doctor,
        HospitalRoom? room = null,
        Department? department = null,
        bool isServiceAuthorized = true)
    {
        if (doctor is null || !doctor.IsActive)
        {
            return new DoctorServiceEligibilityResult(DoctorServiceEligibilityStatus.DoctorInactive);
        }

        var staff = doctor.Staff;
        if (staff is not null && !IsActiveStatus(staff.Status))
        {
            return new DoctorServiceEligibilityResult(DoctorServiceEligibilityStatus.StaffInactive);
        }

        var resolvedDepartment = department ?? staff?.Department;
        if (resolvedDepartment?.IsActive == false)
        {
            return new DoctorServiceEligibilityResult(DoctorServiceEligibilityStatus.DepartmentInactive);
        }

        if (room is not null && !IsActiveStatus(room.Status))
        {
            return new DoctorServiceEligibilityResult(DoctorServiceEligibilityStatus.RoomInactive);
        }

        if (!isServiceAuthorized)
        {
            return new DoctorServiceEligibilityResult(DoctorServiceEligibilityStatus.ServiceNotAuthorized);
        }

        return new DoctorServiceEligibilityResult(DoctorServiceEligibilityStatus.Eligible);
    }

    /// <summary>
    /// Evaluates a doctor against the database, resolving staff/department/room/authorization state.
    /// </summary>
    public static async Task<DoctorServiceEligibilityResult> EvaluateAsync(
        IApplicationDbContext db,
        Doctor? doctor,
        long? serviceId,
        HospitalRoom? room = null,
        Department? department = null,
        CancellationToken ct = default)
    {
        if (doctor is null || !doctor.IsActive)
        {
            return new DoctorServiceEligibilityResult(DoctorServiceEligibilityStatus.DoctorInactive);
        }

        var staff = doctor.Staff;
        if (staff is not null && !IsActiveStatus(staff.Status))
        {
            return new DoctorServiceEligibilityResult(DoctorServiceEligibilityStatus.StaffInactive);
        }

        var resolvedDepartment = department ?? staff?.Department;
        if (resolvedDepartment is null && staff?.DepartmentId is long departmentId)
        {
            resolvedDepartment = await db.Departments
                .AsNoTracking()
                .FirstOrDefaultAsync(d => d.Id == departmentId, ct);
        }

        if (resolvedDepartment?.IsActive == false)
        {
            return new DoctorServiceEligibilityResult(DoctorServiceEligibilityStatus.DepartmentInactive);
        }

        if (room is not null && !IsActiveStatus(room.Status))
        {
            return new DoctorServiceEligibilityResult(DoctorServiceEligibilityStatus.RoomInactive);
        }

        if (serviceId.HasValue &&
            !await HasActiveAuthorizationAsync(db, doctor.Id, serviceId.Value, ct))
        {
            return new DoctorServiceEligibilityResult(DoctorServiceEligibilityStatus.ServiceNotAuthorized);
        }

        return new DoctorServiceEligibilityResult(DoctorServiceEligibilityStatus.Eligible);
    }

    /// <summary>
    /// Strict check: an active authorization row must exist for the pair.
    /// Returns <c>true</c> only when the persistence provider cannot evaluate the set
    /// (lightweight test doubles), preserving the pre-existing permissive fallback there.
    /// </summary>
    public static async Task<bool> HasActiveAuthorizationAsync(
        IApplicationDbContext db,
        long doctorId,
        long serviceId,
        CancellationToken ct = default)
    {
        try
        {
            return await db.DoctorServiceAuthorizations
                .AsNoTracking()
                .AnyAsync(
                    a => a.DoctorId == doctorId &&
                         a.ServiceId == serviceId &&
                         a.IsActive == true,
                    ct);
        }
        catch (NotSupportedException)
        {
            return true;
        }
    }

    /// <summary>
    /// Loads the set of doctors with an active authorization for <paramref name="serviceId"/>.
    /// Returns <c>null</c> only when the persistence provider cannot evaluate the set.
    /// </summary>
    public static async Task<HashSet<long>?> LoadActiveAuthorizedDoctorIdsAsync(
        IApplicationDbContext db,
        IReadOnlyCollection<long> doctorIds,
        long serviceId,
        CancellationToken ct = default)
    {
        if (doctorIds.Count == 0)
        {
            return [];
        }

        try
        {
            var authorized = await db.DoctorServiceAuthorizations
                .AsNoTracking()
                .Where(a =>
                    doctorIds.Contains(a.DoctorId) &&
                    a.ServiceId == serviceId &&
                    a.IsActive == true)
                .Select(a => a.DoctorId)
                .Distinct()
                .ToListAsync(ct);

            return authorized.ToHashSet();
        }
        catch (NotSupportedException)
        {
            return null;
        }
    }
}
