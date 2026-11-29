using System.Globalization;
using MedFlow.Application.Common.Time;
using MedFlow.Application.DTOs.Patients;
using MedFlow.Application.Interfaces.Persistence;
using MedFlow.Application.Interfaces.Services;
using MedFlow.Application.Options;
using MedFlow.Application.Services.Appointments;
using MedFlow.Application.Services.Doctors;
using MedFlow.Domain.Entities;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Options;

namespace MedFlow.Application.Services.Patients;

/// <summary>
/// Tổng hợp dữ liệu trang chủ bệnh nhân (GET /api/v1/patients/me/home).
/// Phạm vi hồ sơ = bản thân + người thân có liên kết đặt lịch còn hiệu lực
/// (cùng phạm vi với GET /api/v1/appointments/me).
/// </summary>
public sealed class PatientHomeService : IPatientHomeService
{
    public const int MaxUpcomingAppointments = 5;

    private const string CompletedVisitStatus = "COMPLETED";
    private static readonly string[] ActivePrescriptionStatuses = ["ISSUED", "PREPARING", "READY"];

    private readonly IApplicationDbContext _db;
    private readonly TimeProvider _timeProvider;
    private readonly IOptions<IdentityHashOptions>? _identityHashOptions;

    public PatientHomeService(
        IApplicationDbContext db,
        TimeProvider? timeProvider = null,
        IOptions<IdentityHashOptions>? identityHashOptions = null)
    {
        ArgumentNullException.ThrowIfNull(db);

        _db = db;
        _timeProvider = timeProvider ?? TimeProvider.System;
        _identityHashOptions = identityHashOptions;
    }

    public async Task<PatientHomeSummaryResponse> GetMyHomeAsync(long userId, CancellationToken ct = default)
    {
        if (userId <= 0)
            throw new UnauthorizedAccessException("Thông tin định danh người dùng không hợp lệ.");

        var nowLocal = HospitalClock.GetNow(_timeProvider);
        var today = DateOnly.FromDateTime(nowLocal);

        var owned = await AppointmentBookingRules.LoadOwnedPatientsAsync(_db, userId, nowLocal, ct);
        var self = owned.Self;

        var ownedPatientIds = new List<long>(1 + owned.FamilyLinks.Count) { self.Id };
        ownedPatientIds.AddRange(owned.FamilyLinks.Select(l => l.MemberPatientId));
        ownedPatientIds = ownedPatientIds.Distinct().ToList();

        var familyMembersCount = await CountActiveFamilyMembersAsync(self.Id, nowLocal, ct);
        var completedVisitsCount = await CountCompletedVisitsAsync(ownedPatientIds, ct);
        var activePrescriptionsCount = await CountActivePrescriptionsAsync(ownedPatientIds, ct);

        var candidates = await _db.Appointments
            .AsNoTracking()
            .Where(a =>
                a.PatientId != null &&
                ownedPatientIds.Contains(a.PatientId.Value) &&
                a.Slot != null &&
                a.Slot.StartsAt != null &&
                a.Slot.EndsAt != null &&
                a.Slot.EndsAt > nowLocal)
            .Include(a => a.Slot)
                .ThenInclude(s => s!.Service)
                    .ThenInclude(svc => svc!.Specialty)
            .Include(a => a.Slot)
                .ThenInclude(s => s!.Doctor)
                    .ThenInclude(d => d!.Staff)
            .Include(a => a.Slot)
                .ThenInclude(s => s!.Doctor)
                    .ThenInclude(d => d!.Specialty)
            .Include(a => a.Slot)
                .ThenInclude(s => s!.Room)
            .OrderBy(a => a.Slot!.StartsAt)
            .ThenBy(a => a.Id)
            .ToListAsync(ct);

        var appointmentIds = candidates.Select(a => a.Id).ToList();
        var visitsByAppointmentId = appointmentIds.Count == 0
            ? new Dictionary<long, Visit>()
            : (await _db.Visits
                .AsNoTracking()
                .Where(v => v.AppointmentId != null && appointmentIds.Contains(v.AppointmentId.Value))
                .ToListAsync(ct))
                .GroupBy(v => v.AppointmentId!.Value)
                .ToDictionary(g => g.Key, g => g.OrderByDescending(v => v.Id).First());

        var patientNames = BuildPatientNameLookup(self, owned.FamilyLinks);

        var upcoming = new List<PatientHomeUpcomingAppointmentDto>();
        foreach (var appointment in candidates)
        {
            var slot = appointment.Slot!;
            visitsByAppointmentId.TryGetValue(appointment.Id, out var visit);

            var effectiveStatus = AppointmentReadModel.ResolveEffectiveStatus(appointment, visit);
            var feStatus = MapToPatientHomeStatus(effectiveStatus);
            if (feStatus is null)
                continue;

            var startsAt = slot.StartsAt!.Value;
            var endsAt = slot.EndsAt!.Value;
            var specialtyName = slot.Service?.Specialty?.Name ?? slot.Doctor?.Specialty?.Name ?? string.Empty;
            var doctorTitle = string.IsNullOrWhiteSpace(slot.Doctor?.ProfessionalTitle)
                ? "BS"
                : slot.Doctor!.ProfessionalTitle!.Trim();
            var doctorName = DoctorCatalogService.FormatDisplayName(slot.Doctor?.Staff?.FullName, doctorTitle);
            var patientName = appointment.PatientId.HasValue && patientNames.TryGetValue(appointment.PatientId.Value, out var mapped)
                ? mapped
                : self.FullName;

            upcoming.Add(new PatientHomeUpcomingAppointmentDto(
                Id: appointment.Id.ToString(CultureInfo.InvariantCulture),
                AppointmentCode: appointment.AppointmentCode ?? $"APT-{appointment.Id.ToString(CultureInfo.InvariantCulture)}",
                SpecialtyName: specialtyName,
                DoctorName: doctorName,
                RoomName: slot.Room?.Name ?? string.Empty,
                ScheduledDate: FormatScheduledDate(startsAt, today),
                ScheduledTime: $"{startsAt.ToString("HH:mm", CultureInfo.InvariantCulture)} - {endsAt.ToString("HH:mm", CultureInfo.InvariantCulture)}",
                PatientName: patientName,
                Status: feStatus));
        }

        var metrics = new PatientHomeMetricsDto(
            UpcomingAppointmentsCount: upcoming.Count,
            FamilyMembersCount: familyMembersCount,
            CompletedVisitsCount: completedVisitsCount,
            ActivePrescriptionsCount: activePrescriptionsCount);

        return new PatientHomeSummaryResponse(
            PatientCode: self.PatientCode,
            FullName: self.FullName,
            IsVerified: IdentificationNumber.HasVerifiedIdentity(self, _identityHashOptions),
            Metrics: metrics,
            UpcomingAppointments: upcoming.Take(MaxUpcomingAppointments).ToList(),
            LastUpdatedLabel: $"Cập nhật lúc {nowLocal.ToString("HH:mm", CultureInfo.InvariantCulture)} ngày {nowLocal.ToString("dd/MM/yyyy", CultureInfo.InvariantCulture)}");
    }

    /// <summary>Map status vận hành backend sang 3 giá trị FE hỗ trợ; null = không hiển thị ở "sắp tới".</summary>
    internal static string? MapToPatientHomeStatus(string effectiveStatus) => effectiveStatus switch
    {
        "CHECKED_IN" => "CHECKED_IN",
        "CONFIRMED" or "BOOKED" => "CONFIRMED",
        "PENDING" => "PENDING",
        _ => null,
    };

    internal static string FormatScheduledDate(DateTime startsAt, DateOnly today)
    {
        var date = DateOnly.FromDateTime(startsAt);
        var ddMmYyyy = startsAt.ToString("dd/MM/yyyy", CultureInfo.InvariantCulture);

        if (date == today)
            return $"Hôm nay, {ddMmYyyy}";
        if (date == today.AddDays(1))
            return $"Ngày mai, {ddMmYyyy}";

        return ddMmYyyy;
    }

    private static Dictionary<long, string> BuildPatientNameLookup(Patient self, IReadOnlyList<PatientFamilyLink> familyLinks)
    {
        var lookup = new Dictionary<long, string> { [self.Id] = $"{self.FullName} (Bản thân)" };

        foreach (var link in familyLinks)
        {
            if (link.MemberPatient is null)
                continue;

            lookup[link.MemberPatientId] =
                $"{link.MemberPatient.FullName} ({AppointmentReadModel.FormatRelationshipLabel(link.Relationship)})";
        }

        return lookup;
    }

    private Task<int> CountActiveFamilyMembersAsync(long ownerPatientId, DateTime nowLocal, CancellationToken ct)
        => _db.PatientFamilyLinks
            .AsNoTracking()
            .CountAsync(l =>
                l.OwnerPatientId == ownerPatientId &&
                l.RevokedAt == null &&
                (l.ValidUntil == null || l.ValidUntil > nowLocal) &&
                l.MemberPatient != null &&
                l.MemberPatient.Status != null &&
                l.MemberPatient.Status.ToUpper() == "ACTIVE", ct);

    private Task<int> CountCompletedVisitsAsync(IReadOnlyCollection<long> ownedPatientIds, CancellationToken ct)
    {
        var ids = ownedPatientIds.ToList();

        return _db.Visits
            .AsNoTracking()
            .CountAsync(v =>
                v.Status != null &&
                v.Status.ToUpper() == CompletedVisitStatus &&
                ((v.PatientId != null && ids.Contains(v.PatientId.Value)) ||
                 (v.AppointmentId != null && _db.Appointments.Any(a =>
                     a.Id == v.AppointmentId.Value &&
                     a.PatientId != null &&
                     ids.Contains(a.PatientId.Value)))), ct);
    }

    private Task<int> CountActivePrescriptionsAsync(IReadOnlyCollection<long> ownedPatientIds, CancellationToken ct)
    {
        var ids = ownedPatientIds.ToList();

        return _db.Prescriptions
            .AsNoTracking()
            .CountAsync(p =>
                p.VisitId != null &&
                p.Status != null &&
                ActivePrescriptionStatuses.Contains(p.Status.ToUpper()) &&
                _db.Visits.Any(v =>
                    v.Id == p.VisitId.Value &&
                    ((v.PatientId != null && ids.Contains(v.PatientId.Value)) ||
                     (v.AppointmentId != null && _db.Appointments.Any(a =>
                         a.Id == v.AppointmentId.Value &&
                         a.PatientId != null &&
                         ids.Contains(a.PatientId.Value))))), ct);
    }
}
