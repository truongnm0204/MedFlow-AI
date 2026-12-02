using MedFlow.Application.DTOs.Visits;
using MedFlow.Application.Interfaces.Persistence;
using MedFlow.Application.Interfaces.Services;
using MedFlow.Application.Services.Appointments;
using MedFlow.Application.Services.Payments;
using MedFlow.Domain.Constants;
using MedFlow.Domain.Entities;
using MedFlow.Domain.Exceptions;
using Microsoft.EntityFrameworkCore;

namespace MedFlow.Application.Services.Visits.Journey;

/// <summary>
/// Truy xuất timeline lượt khám sau khi kiểm tra quyền: bệnh nhân/người thân đã xác minh PHI,
/// lễ tân cùng cơ sở, hoặc bác sĩ phụ trách lượt khám. Dữ liệu do <see cref="VisitJourneyService"/> dựng.
/// </summary>
public sealed class VisitTimelineService : IVisitTimelineService
{
    private const string ForbiddenMessage = "Bạn không có quyền xem lộ trình của lượt khám này.";
    private const string VisitNotFoundMessage = "Không tìm thấy lượt khám.";
    private const string AppointmentNotFoundMessage = "Không tìm thấy lịch hẹn hoặc lịch hẹn chưa có lượt khám.";

    private readonly IApplicationDbContext _db;
    private readonly IVisitJourneyService _journeyService;
    private readonly TimeProvider _timeProvider;

    public VisitTimelineService(
        IApplicationDbContext db,
        IVisitJourneyService journeyService,
        TimeProvider timeProvider)
    {
        _db = db;
        _journeyService = journeyService;
        _timeProvider = timeProvider;
    }

    public async Task<VisitTimelineDto> GetVisitTimelineAsync(
        long actorUserId,
        string visitIdOrCode,
        CancellationToken ct = default)
    {
        var parsed = VisitPaymentAccess.ParseVisitIdentifier(visitIdOrCode);
        var visit = await VisitPaymentAccess.FindVisitAsync(_db, parsed, ct)
            ?? throw new NotFoundException(VisitNotFoundMessage);

        await AuthorizeAsync(actorUserId, visit, ct);
        return await _journeyService.GetTimelineAsync(visit, ct);
    }

    public async Task<VisitTimelineDto> GetAppointmentTimelineAsync(
        long actorUserId,
        string appointmentIdOrCode,
        CancellationToken ct = default)
    {
        var (_, appointmentId, appointmentCode) =
            AppointmentBookingRules.ParseAppointmentIdentifier(appointmentIdOrCode);
        var appointment = appointmentId is long id
            ? await _db.Appointments.AsNoTracking().FirstOrDefaultAsync(a => a.Id == id, ct)
            : await _db.Appointments.AsNoTracking()
                .FirstOrDefaultAsync(a => a.AppointmentCode != null &&
                                          a.AppointmentCode.ToUpper() == appointmentCode, ct);
        if (appointment is null)
            throw new NotFoundException(AppointmentNotFoundMessage);

        var visits = await _db.Visits.AsNoTracking()
            .Where(v => v.AppointmentId == appointment.Id)
            .OrderByDescending(v => v.Id)
            .ToListAsync(ct);
        var visit = visits.FirstOrDefault(v =>
                        VisitBillingReadModel.Normalize(v.Status) != "CANCELLED")
                    ?? visits.FirstOrDefault()
                    ?? throw new NotFoundException(AppointmentNotFoundMessage);

        await AuthorizeAsync(actorUserId, visit, ct);
        return await _journeyService.GetTimelineAsync(visit, ct);
    }

    private async Task AuthorizeAsync(long actorUserId, Visit visit, CancellationToken ct)
    {
        await VisitPaymentAccess.RequireActiveUserAsync(_db, actorUserId, _timeProvider, ct);
        var (_, roleCodes) = await VisitPaymentAccess.LoadActorRolesAsync(_db, actorUserId, ct);

        var hospitalIds = await VisitHospitalResolver.CollectAsync(_db, visit, ct);
        if (hospitalIds.Count == 0)
            throw new NotFoundException(VisitNotFoundMessage);
        if (hospitalIds.Count > 1)
            throw new ConflictException(VisitPaymentAccess.HospitalConflictMessage);
        var visitHospitalId = hospitalIds.First();

        if (roleCodes.Contains(RoleNames.Patient) && visit.PatientId.HasValue)
        {
            // Cùng phạm vi với cổng lịch hẹn: bản thân + người thân có link còn hiệu lực.
            var nowLocal = AppointmentBookingRules.GetVietnamNow(_timeProvider);
            var owned = await AppointmentBookingRules.LoadOwnedPatientsAsync(
                _db,
                actorUserId,
                nowLocal,
                ct);
            if (owned.Self.Id == visit.PatientId.Value ||
                owned.FamilyLinks.Any(l => l.MemberPatientId == visit.PatientId.Value))
            {
                return;
            }
        }

        if (roleCodes.Contains(RoleNames.Reception) &&
            await IsActiveStaffAtHospitalAsync(actorUserId, visitHospitalId, ct))
        {
            return;
        }

        if (roleCodes.Contains(RoleNames.Doctor) &&
            await IsAttendingDoctorAsync(actorUserId, visit, visitHospitalId, ct))
        {
            return;
        }

        throw new ForbiddenException(ForbiddenMessage);
    }

    private async Task<bool> IsActiveStaffAtHospitalAsync(
        long actorUserId,
        long visitHospitalId,
        CancellationToken ct)
    {
        var staff = await _db.Staff.AsNoTracking()
            .FirstOrDefaultAsync(s => s.UserId == actorUserId, ct);
        if (staff is null ||
            !string.Equals(staff.Status?.Trim(), "ACTIVE", StringComparison.OrdinalIgnoreCase) ||
            staff.HospitalId != visitHospitalId)
        {
            return false;
        }

        return await _db.Hospitals.AsNoTracking()
            .AnyAsync(h => h.Id == visitHospitalId && h.IsActive == true, ct);
    }

    private async Task<bool> IsAttendingDoctorAsync(
        long actorUserId,
        Visit visit,
        long visitHospitalId,
        CancellationToken ct)
    {
        var staff = await _db.Staff.AsNoTracking()
            .FirstOrDefaultAsync(s => s.UserId == actorUserId, ct);
        if (staff is null ||
            !string.Equals(staff.Status?.Trim(), "ACTIVE", StringComparison.OrdinalIgnoreCase) ||
            staff.HospitalId != visitHospitalId)
        {
            return false;
        }

        var doctor = await _db.Doctors.AsNoTracking()
            .FirstOrDefaultAsync(d => d.StaffId == staff.Id, ct);
        if (doctor is null || doctor.IsActive == false ||
            (doctor.HospitalId.HasValue && doctor.HospitalId != visitHospitalId))
        {
            return false;
        }

        try
        {
            await VisitPaymentAccess.EnsureDoctorAssignedToVisitAsync(
                _db,
                doctor,
                visit,
                visitHospitalId,
                ForbiddenMessage,
                ct);
            return true;
        }
        catch (ForbiddenException)
        {
            return false;
        }
    }
}
