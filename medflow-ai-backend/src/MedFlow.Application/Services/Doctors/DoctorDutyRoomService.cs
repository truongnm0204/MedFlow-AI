using MedFlow.Application.DTOs.Doctors;
using MedFlow.Application.Interfaces.Persistence;
using MedFlow.Application.Interfaces.Services;
using MedFlow.Application.Services.Appointments;
using MedFlow.Domain.Constants;
using MedFlow.Domain.Enums;
using MedFlow.Domain.Exceptions;
using Microsoft.EntityFrameworkCore;

namespace MedFlow.Application.Services.Doctors;

public interface IDoctorDutyRoomService
{
    Task<DoctorDutyRoomDto?> GetMyDutyRoomAsync(long actorUserId, CancellationToken ct = default);
}

public sealed class DoctorDutyRoomService : IDoctorDutyRoomService
{
    private readonly IApplicationDbContext _db;
    private readonly TimeProvider _timeProvider;

    public DoctorDutyRoomService(IApplicationDbContext db, TimeProvider? timeProvider = null)
    {
        _db = db;
        _timeProvider = timeProvider ?? TimeProvider.System;
    }

    public async Task<DoctorDutyRoomDto?> GetMyDutyRoomAsync(long actorUserId, CancellationToken ct = default)
    {
        if (actorUserId <= 0)
        {
            throw new UnauthorizedAccessException("Thông tin định danh người dùng không hợp lệ.");
        }

        var nowUtc = _timeProvider.GetUtcNow().UtcDateTime;
        var user = await _db.Users.AsNoTracking()
            .FirstOrDefaultAsync(u => u.Id == actorUserId, ct)
            ?? throw new NotFoundException("User", actorUserId);
        if (user.AccountStatus != AccountStatus.ACTIVE)
        {
            throw new ForbiddenException("Tài khoản bác sĩ không ở trạng thái hoạt động.");
        }

        var isDoctor = await (
                from userRole in _db.UserRoles.AsNoTracking()
                join role in _db.Roles.AsNoTracking() on userRole.RoleId equals role.Id
                where userRole.UserId == actorUserId && role.Code == RoleNames.Doctor
                select role.Id)
            .AnyAsync(ct);
        if (!isDoctor)
        {
            throw new ForbiddenException("Người dùng không có quyền xem phòng trực của bác sĩ.");
        }

        var staff = await _db.Staff.AsNoTracking()
            .FirstOrDefaultAsync(s => s.UserId == actorUserId, ct);
        if (staff is null ||
            !string.Equals(staff.Status?.Trim(), "ACTIVE", StringComparison.OrdinalIgnoreCase) ||
            !staff.HospitalId.HasValue)
        {
            throw new ForbiddenException("Tài khoản bác sĩ chưa được gán cơ sở y tế hoặc đã ngừng hoạt động.");
        }

        var doctor = await _db.Doctors.AsNoTracking()
            .FirstOrDefaultAsync(d => d.StaffId == staff.Id, ct);
        if (doctor is null || !doctor.IsActive)
        {
            throw new ForbiddenException("Hồ sơ hành nghề của bác sĩ không hợp lệ hoặc đã ngừng hoạt động.");
        }

        var nowLocal = AppointmentBookingRules.GetVietnamNow(_timeProvider);
        return await DoctorDutyRoomResolver.ResolveAsync(_db, doctor, nowLocal, ct);
    }
}
