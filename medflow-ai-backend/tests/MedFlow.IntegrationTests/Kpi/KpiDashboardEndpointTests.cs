using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using MedFlow.Application.DTOs.Kpi;
using MedFlow.Application.Interfaces.Services;
using MedFlow.Application.Services.Kpi;
using MedFlow.Domain.Constants;
using MedFlow.Domain.Entities;
using MedFlow.Domain.Enums;
using MedFlow.Infrastructure.Persistence;
using MedFlow.IntegrationTests.Auth;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.AspNetCore.TestHost;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;

namespace MedFlow.IntegrationTests.Kpi;

/// <summary>
/// Serial PostgreSQL coverage for the three KPI dashboards. Seeds one unique hospital
/// (patients, doctors, rooms, slots, appointments, visits, queue entries, payments,
/// diagnostic orders, audit logs) and asserts every documented metric without hardcoded ids.
/// </summary>
public sealed class KpiDashboardEndpointTests : IClassFixture<TestWebAppFactory>, IDisposable
{
    private static readonly DateTime ClockLocal = new(2031, 7, 10, 10, 0, 0, DateTimeKind.Unspecified);
    private static readonly DateOnly Day = DateOnly.FromDateTime(ClockLocal);
    private static readonly DateOnly WeekFrom = new(2031, 7, 7);
    private static readonly DateOnly WeekTo = new(2031, 7, 13);
    private static readonly DateTime DayStart = Day.ToDateTime(TimeOnly.MinValue, DateTimeKind.Unspecified);

    private readonly WebApplicationFactory<Program> _app;
    private readonly HttpClient _client;
    private readonly List<long> _patientIds = [];
    private readonly List<long> _userIds = [];
    private readonly List<long> _staffIds = [];
    private readonly List<long> _doctorIds = [];
    private readonly List<long> _roomIds = [];
    private readonly List<long> _slotIds = [];
    private readonly List<long> _appointmentIds = [];
    private readonly List<long> _visitIds = [];
    private readonly List<long> _queueEntryIds = [];
    private readonly List<long> _paymentIds = [];
    private readonly List<long> _diagnosticOrderIds = [];
    private readonly List<long> _auditLogIds = [];
    private long _hospitalId;
    private long _doctorUserId;
    private long _receptionUserId;
    private long _adminUserId;

    public KpiDashboardEndpointTests(TestWebAppFactory factory)
    {
        _app = factory.WithWebHostBuilder(builder =>
            builder.ConfigureTestServices(services =>
            {
                services.RemoveAll<TimeProvider>();
                services.AddSingleton<TimeProvider>(new FixedBusinessClock(ClockLocal));
            }));
        _client = _app.CreateClient();
    }

    [Fact]
    public async Task KpiEndpoints_Day_ReturnDocumentedMetrics()
    {
        if (!await CanConnectAsync())
        {
            return;
        }

        await SeedAsync();

        var doctor = await GetAsync<DoctorKpiDashboardResponseDto>(
            $"/api/v1/doctor/kpi-dashboard?period=DAY&date={Day:yyyy-MM-dd}",
            TokenFor(_doctorUserId, "DOCTOR"));
        Assert.Equal(Day, doctor.Range.FromDate);
        Assert.Equal(Day, doctor.Range.ToDate);
        Assert.Equal(3, doctor.Stats.AssignedPatients);
        Assert.Equal(1, doctor.Stats.WaitingNow);
        Assert.Equal(1, doctor.Stats.InDiagnosticsNow);
        Assert.Equal(20.0, doctor.Stats.AverageConsultationMinutes);
        Assert.Equal(10.0, doctor.Stats.AverageWaitMinutes);
        Assert.Equal(1, doctor.Stats.CompletedInPeriod);
        Assert.Equal(2, doctor.Stats.DiagnosticVisitCount);
        Assert.Equal(3, doctor.Stats.AssignedVisitCount);
        Assert.Equal(66.7, doctor.Stats.DiagnosticOrderRatePercent);
        Assert.Equal(1, doctor.Stats.VisitsByHour.Single(point => point.Hour == 9).Count);

        var reception = await GetAsync<ReceptionKpiDashboardResponseDto>(
            $"/api/v1/reception/kpi-dashboard?period=DAY&date={Day:yyyy-MM-dd}",
            TokenFor(_receptionUserId, "RECEPTION"));
        Assert.Equal(1, reception.Stats.AppointmentsAwaitingCheckIn);
        Assert.Equal(5, reception.Stats.IntakeCapacity.SlotCapacity);
        Assert.Equal(3, reception.Stats.IntakeCapacity.BookedAppointments);
        Assert.Equal(4, reception.Stats.IntakeCapacity.IntakeVisits);
        Assert.Equal(80.0, reception.Stats.IntakeCapacity.UtilizationPercent);
        Assert.Equal(1, reception.Stats.EarlyBackfillCount);
        Assert.Equal(1, reception.Stats.LateRecoveryCount);
        Assert.Equal(4, reception.Stats.DueAppointments);
        Assert.Equal(1, reception.Stats.NoShowAppointments);
        Assert.Equal(25.0, reception.Stats.NoShowRatePercent);
        Assert.Equal(2, reception.Stats.WalkInVisits);
        Assert.Equal(2, reception.Stats.ScheduledVisits);
        Assert.Equal(1, reception.Stats.ArrivalBreakdown.Early);
        Assert.Equal(1, reception.Stats.ArrivalBreakdown.OnTimeOrGrace);
        Assert.Equal(1, reception.Stats.ArrivalBreakdown.Late);
        Assert.Equal(1, reception.Stats.CheckInsByHour.Single(point => point.Hour == 8).Count);
        Assert.Equal(2, reception.Stats.CheckInsByHour.Single(point => point.Hour == 9).Count);
        Assert.Equal(1, reception.Stats.CheckInsByHour.Single(point => point.Hour == 10).Count);
        Assert.Equal(3, reception.Stats.PaymentsCollected.Count);
        Assert.Equal(1_349_000m, reception.Stats.PaymentsCollected.TotalAmount);
        Assert.Equal(1_149_000m, reception.Stats.PaymentsCollected.CashAmount);
        Assert.Equal(200_000m, reception.Stats.PaymentsCollected.VietQrAmount);

        var admin = await GetAsync<AdminKpiDashboardResponseDto>(
            $"/api/v1/admin/kpi-dashboard?period=DAY&date={Day:yyyy-MM-dd}",
            TokenFor(_adminUserId, "HOSPITAL_ADMIN"));
        Assert.Equal(3, admin.Stats.RoomUtilization.ActiveRooms);
        Assert.Equal(2, admin.Stats.RoomUtilization.RoomsUsed);
        Assert.Equal(66.7, admin.Stats.RoomUtilization.UtilizationPercent);
        Assert.Equal(2, admin.Stats.DoctorCapacity.ActiveDoctors);
        Assert.Equal(2, admin.Stats.DoctorCapacity.DoctorsWithSlots);
        Assert.Equal(5, admin.Stats.DoctorCapacity.SlotCapacity);
        Assert.Equal(3, admin.Stats.DoctorCapacity.BookedAppointments);
        Assert.Equal(60.0, admin.Stats.DoctorCapacity.SlotUtilizationPercent);
        Assert.Equal(2, admin.Stats.DoctorCapacity.CompletedVisits);
        Assert.Equal(1.0, admin.Stats.DoctorCapacity.CompletedVisitsPerDoctor);
    }

    [Fact]
    public async Task KpiEndpoints_Week_UseMondayToSundayWindow()
    {
        if (!await CanConnectAsync())
        {
            return;
        }

        await SeedAsync();

        var doctor = await GetAsync<DoctorKpiDashboardResponseDto>(
            $"/api/v1/doctor/kpi-dashboard?period=WEEK&date={Day:yyyy-MM-dd}",
            TokenFor(_doctorUserId, "DOCTOR"));
        Assert.Equal(WeekFrom, doctor.Range.FromDate);
        Assert.Equal(WeekTo, doctor.Range.ToDate);
        Assert.Equal(4, doctor.Stats.AssignedPatients);
        Assert.Equal(4, doctor.Stats.AssignedVisitCount);
        Assert.Equal(2, doctor.Stats.CompletedInPeriod);
        Assert.Equal(20.0, doctor.Stats.AverageConsultationMinutes);
        Assert.Equal(5.0, doctor.Stats.AverageWaitMinutes);
        Assert.Equal(50.0, doctor.Stats.DiagnosticOrderRatePercent);
        Assert.Equal(2, doctor.Stats.VisitsByHour.Single(point => point.Hour == 9).Count);

        var reception = await GetAsync<ReceptionKpiDashboardResponseDto>(
            $"/api/v1/reception/kpi-dashboard?period=WEEK&date={Day:yyyy-MM-dd}",
            TokenFor(_receptionUserId, "RECEPTION"));
        Assert.Equal(2, reception.Stats.AppointmentsAwaitingCheckIn);
        Assert.Equal(9, reception.Stats.IntakeCapacity.SlotCapacity);
        Assert.Equal(4, reception.Stats.IntakeCapacity.BookedAppointments);
        Assert.Equal(5, reception.Stats.IntakeCapacity.IntakeVisits);
        Assert.Equal(55.6, reception.Stats.IntakeCapacity.UtilizationPercent);
        Assert.Equal(1, reception.Stats.ArrivalBreakdown.Early);
        Assert.Equal(2, reception.Stats.ArrivalBreakdown.OnTimeOrGrace);
        Assert.Equal(1, reception.Stats.ArrivalBreakdown.Late);
        Assert.Equal(3, reception.Stats.CheckInsByHour.Single(point => point.Hour == 9).Count);
        Assert.Equal(4, reception.Stats.PaymentsCollected.Count);
        Assert.Equal(1_449_000m, reception.Stats.PaymentsCollected.TotalAmount);

        var admin = await GetAsync<AdminKpiDashboardResponseDto>(
            $"/api/v1/admin/kpi-dashboard?period=WEEK&date={Day:yyyy-MM-dd}",
            TokenFor(_adminUserId, "HOSPITAL_ADMIN"));
        Assert.Equal(9, admin.Stats.DoctorCapacity.SlotCapacity);
        Assert.Equal(4, admin.Stats.DoctorCapacity.BookedAppointments);
        Assert.Equal(44.4, admin.Stats.DoctorCapacity.SlotUtilizationPercent);
        Assert.Equal(3, admin.Stats.DoctorCapacity.CompletedVisits);
        Assert.Equal(1.5, admin.Stats.DoctorCapacity.CompletedVisitsPerDoctor);
    }

    [Fact]
    public async Task KpiEndpoints_RequireRoleAndRejectUnknownPeriod()
    {
        var unauthorized = await _client.GetAsync($"/api/v1/doctor/kpi-dashboard?date={Day:yyyy-MM-dd}");
        Assert.Equal(HttpStatusCode.Unauthorized, unauthorized.StatusCode);

        using var patientRequest = AuthedGet(
            $"/api/v1/doctor/kpi-dashboard?date={Day:yyyy-MM-dd}",
            TokenFor(900_001, "PATIENT"));
        Assert.Equal(HttpStatusCode.Forbidden, (await _client.SendAsync(patientRequest)).StatusCode);

        using var patientReceptionRequest = AuthedGet(
            $"/api/v1/reception/kpi-dashboard?date={Day:yyyy-MM-dd}",
            TokenFor(900_002, "PATIENT"));
        Assert.Equal(HttpStatusCode.Forbidden, (await _client.SendAsync(patientReceptionRequest)).StatusCode);

        using var doctorAdminRequest = AuthedGet(
            $"/api/v1/admin/kpi-dashboard?date={Day:yyyy-MM-dd}",
            TokenFor(900_003, "DOCTOR"));
        Assert.Equal(HttpStatusCode.Forbidden, (await _client.SendAsync(doctorAdminRequest)).StatusCode);

        using var invalidPeriodRequest = AuthedGet(
            $"/api/v1/doctor/kpi-dashboard?period=MONTH&date={Day:yyyy-MM-dd}",
            TokenFor(900_004, "DOCTOR"));
        Assert.Equal(
            HttpStatusCode.BadRequest,
            (await _client.SendAsync(invalidPeriodRequest)).StatusCode);
    }

    private async Task<bool> CanConnectAsync()
    {
        using var scope = _app.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<MedFlowDbContext>();
        return await db.Database.CanConnectAsync();
    }

    private async Task<T> GetAsync<T>(string url, string token)
    {
        using var request = AuthedGet(url, token);
        var response = await _client.SendAsync(request);
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        var body = await response.Content.ReadFromJsonAsync<T>();
        Assert.NotNull(body);
        return body;
    }

    private static HttpRequestMessage AuthedGet(string url, string token)
    {
        var request = new HttpRequestMessage(HttpMethod.Get, url);
        request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", token);
        return request;
    }

    private string TokenFor(long userId, params string[] roles)
    {
        using var scope = _app.Services.CreateScope();
        var jwtService = scope.ServiceProvider.GetRequiredService<IJwtTokenService>();
        return jwtService
            .GenerateAccessToken(
                new User { Id = userId, Email = $"kpi-{userId}@medflow.test" },
                roles)
            .AccessToken;
    }

    private async Task SeedAsync()
    {
        var tag = Guid.NewGuid().ToString("N")[..8].ToUpperInvariant();

        using var scope = _app.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<MedFlowDbContext>();

        var doctorRole = await db.Roles.AsNoTracking().FirstAsync(role => role.Code == RoleNames.Doctor);
        var receptionRole = await db.Roles.AsNoTracking().FirstAsync(role => role.Code == RoleNames.Reception);
        var adminRole = await db.Roles.AsNoTracking().FirstAsync(role => role.Code == RoleNames.HospitalAdmin);

        var hospital = new Hospital
        {
            HospitalCode = $"KPI-{tag}",
            Name = $"Bệnh viện KPI {tag}",
            IsActive = true,
        };
        db.Hospitals.Add(hospital);
        await db.SaveChangesAsync();
        _hospitalId = hospital.Id;

        for (var index = 1; index <= 9; index++)
        {
            var patient = new Patient
            {
                PatientCode = $"KPI{tag[..4]}{index:D2}",
                FullName = $"KPI Patient {index}",
                DateOfBirth = new DateOnly(1990, 1, index),
                Gender = "MALE",
                Status = "ACTIVE",
            };
            db.Patients.Add(patient);
            await db.SaveChangesAsync();
            _patientIds.Add(patient.Id);
        }

        var doctorUser = new User { Email = $"kpi-doctor-{tag}@medflow.test", AccountStatus = AccountStatus.ACTIVE };
        var receptionUser = new User { Email = $"kpi-reception-{tag}@medflow.test", AccountStatus = AccountStatus.ACTIVE };
        var adminUser = new User { Email = $"kpi-admin-{tag}@medflow.test", AccountStatus = AccountStatus.ACTIVE };
        db.Users.AddRange(doctorUser, receptionUser, adminUser);
        await db.SaveChangesAsync();
        _doctorUserId = doctorUser.Id;
        _receptionUserId = receptionUser.Id;
        _adminUserId = adminUser.Id;
        _userIds.AddRange(doctorUser.Id, receptionUser.Id, adminUser.Id);

        db.UserRoles.AddRange(
            new UserRole { UserId = doctorUser.Id, RoleId = doctorRole.Id },
            new UserRole { UserId = receptionUser.Id, RoleId = receptionRole.Id },
            new UserRole { UserId = adminUser.Id, RoleId = adminRole.Id });
        await db.SaveChangesAsync();

        var doctorStaff = new Staff { UserId = doctorUser.Id, HospitalId = hospital.Id, StaffCode = $"S1{tag}", FullName = "KPI Doctor One", Status = "ACTIVE" };
        var receptionStaff = new Staff { UserId = receptionUser.Id, HospitalId = hospital.Id, StaffCode = $"S2{tag}", FullName = "KPI Reception", Status = "ACTIVE" };
        var adminStaff = new Staff { UserId = adminUser.Id, HospitalId = hospital.Id, StaffCode = $"S3{tag}", FullName = "KPI Admin", Status = "ACTIVE" };
        var doctorTwoStaff = new Staff { HospitalId = hospital.Id, StaffCode = $"S4{tag}", FullName = "KPI Doctor Two", Status = "ACTIVE" };
        var doctorThreeStaff = new Staff { HospitalId = hospital.Id, StaffCode = $"S5{tag}", FullName = "KPI Doctor Inactive", Status = "ACTIVE" };
        db.Staff.AddRange(doctorStaff, receptionStaff, adminStaff, doctorTwoStaff, doctorThreeStaff);
        await db.SaveChangesAsync();
        _staffIds.AddRange(doctorStaff.Id, receptionStaff.Id, adminStaff.Id, doctorTwoStaff.Id, doctorThreeStaff.Id);

        var doctorOne = new Doctor { StaffId = doctorStaff.Id, HospitalId = hospital.Id, DoctorCode = $"DOC1{tag}", ProfessionalTitle = "Bác sĩ", IsActive = true };
        var doctorTwo = new Doctor { StaffId = doctorTwoStaff.Id, HospitalId = hospital.Id, DoctorCode = $"DOC2{tag}", IsActive = true };
        var doctorInactive = new Doctor { StaffId = doctorThreeStaff.Id, HospitalId = hospital.Id, DoctorCode = $"DOC3{tag}", IsActive = false };
        db.Doctors.AddRange(doctorOne, doctorTwo, doctorInactive);
        await db.SaveChangesAsync();
        _doctorIds.AddRange(doctorOne.Id, doctorTwo.Id, doctorInactive.Id);

        var roomOne = NewRoom(hospital.Id, $"R1{tag}", "ACTIVE");
        var roomTwo = NewRoom(hospital.Id, $"R2{tag}", "ACTIVE");
        var roomThree = NewRoom(hospital.Id, $"R3{tag}", "ACTIVE");
        var roomMaintenance = NewRoom(hospital.Id, $"R4{tag}", "MAINTENANCE");
        db.HospitalRooms.AddRange(roomOne, roomTwo, roomThree, roomMaintenance);
        await db.SaveChangesAsync();
        _roomIds.AddRange(roomOne.Id, roomTwo.Id, roomThree.Id, roomMaintenance.Id);

        var slotOne = new ExaminationSlot { RoomId = roomOne.Id, DoctorId = doctorOne.Id, StartsAt = DayStart.AddHours(9), EndsAt = DayStart.AddHours(9).AddMinutes(30), Capacity = 3, Status = "OPEN" };
        var slotTwo = new ExaminationSlot { RoomId = roomTwo.Id, DoctorId = doctorTwo.Id, StartsAt = DayStart.AddHours(9).AddMinutes(30), EndsAt = DayStart.AddHours(10), Capacity = 2, Status = "OPEN" };
        var slotClosed = new ExaminationSlot { RoomId = roomOne.Id, DoctorId = doctorOne.Id, StartsAt = DayStart.AddHours(11), EndsAt = DayStart.AddHours(11).AddMinutes(30), Capacity = 1, Status = "CLOSED" };
        var slotTomorrow = new ExaminationSlot { RoomId = roomOne.Id, DoctorId = doctorOne.Id, StartsAt = DayStart.AddDays(1).AddHours(9), EndsAt = DayStart.AddDays(1).AddHours(9).AddMinutes(30), Capacity = 4, Status = "OPEN" };
        db.ExaminationSlots.AddRange(slotOne, slotTwo, slotClosed, slotTomorrow);
        await db.SaveChangesAsync();
        _slotIds.AddRange(slotOne.Id, slotTwo.Id, slotClosed.Id, slotTomorrow.Id);

        var appointmentAwaiting = NewAppointment(_patientIds[0], slotOne.Id, "BOOKED", tag, "A1");
        var appointmentCompleted = NewAppointment(_patientIds[1], slotOne.Id, "COMPLETED", tag, "A2");
        var appointmentNoShow = NewAppointment(_patientIds[2], slotTwo.Id, "NO_SHOW", tag, "A3");
        var appointmentCancelled = NewAppointment(_patientIds[3], slotTwo.Id, "CANCELLED", tag, "A4");
        var appointmentTomorrow = NewAppointment(_patientIds[4], slotTomorrow.Id, "BOOKED", tag, "A5");
        var appointmentWaiting = NewAppointment(_patientIds[5], slotOne.Id, "BOOKED", tag, "A6");
        db.Appointments.AddRange(
            appointmentAwaiting,
            appointmentCompleted,
            appointmentNoShow,
            appointmentCancelled,
            appointmentTomorrow,
            appointmentWaiting);
        await db.SaveChangesAsync();
        _appointmentIds.AddRange(
            appointmentAwaiting.Id,
            appointmentCompleted.Id,
            appointmentNoShow.Id,
            appointmentCancelled.Id,
            appointmentTomorrow.Id,
            appointmentWaiting.Id);

        var visitCompleted = new Visit
        {
            PatientId = _patientIds[1],
            AppointmentId = appointmentCompleted.Id,
            AssignedDoctorId = doctorOne.Id,
            ExaminationRoomId = roomOne.Id,
            Status = "COMPLETED",
            CheckedInAt = DayStart.AddHours(8).AddMinutes(50),
            CompletedAt = DayStart.AddHours(9).AddMinutes(30),
            CompletedByDoctorId = doctorOne.Id,
        };
        var visitWaiting = new Visit
        {
            PatientId = _patientIds[5],
            AppointmentId = appointmentWaiting.Id,
            AssignedDoctorId = doctorOne.Id,
            ExaminationRoomId = roomOne.Id,
            Status = "WAITING",
            CheckedInAt = DayStart.AddHours(9).AddMinutes(10),
        };
        var visitDiagnostic = new Visit
        {
            PatientId = _patientIds[6],
            AssignedDoctorId = doctorOne.Id,
            ExaminationRoomId = roomOne.Id,
            Status = "AWAITING_RESULTS",
            CheckedInAt = DayStart.AddHours(9).AddMinutes(20),
        };
        var visitOtherDoctor = new Visit
        {
            PatientId = _patientIds[7],
            AssignedDoctorId = doctorTwo.Id,
            ExaminationRoomId = roomTwo.Id,
            Status = "COMPLETED",
            CheckedInAt = DayStart.AddHours(10).AddMinutes(5),
            CompletedAt = DayStart.AddHours(10).AddMinutes(40),
            CompletedByDoctorId = doctorTwo.Id,
        };
        var visitYesterday = new Visit
        {
            PatientId = _patientIds[8],
            AssignedDoctorId = doctorOne.Id,
            ExaminationRoomId = roomOne.Id,
            Status = "COMPLETED",
            CheckedInAt = DayStart.AddDays(-1).AddHours(9),
            CompletedAt = DayStart.AddDays(-1).AddHours(9).AddMinutes(30),
            CompletedByDoctorId = doctorOne.Id,
        };
        db.Visits.AddRange(visitCompleted, visitWaiting, visitDiagnostic, visitOtherDoctor, visitYesterday);
        await db.SaveChangesAsync();
        _visitIds.AddRange(
            visitCompleted.Id,
            visitWaiting.Id,
            visitDiagnostic.Id,
            visitOtherDoctor.Id,
            visitYesterday.Id);

        var queueCompleted = NewQueueEntry(visitCompleted.Id, appointmentCompleted.Id, tag, 1, "EXAMINATION", "COMPLETED", DayStart.AddHours(8).AddMinutes(50), "EARLY");
        queueCompleted.ScheduledAt = DayStart.AddHours(9);
        queueCompleted.CalledAt = DayStart.AddHours(9);
        queueCompleted.StartedAt = DayStart.AddHours(9).AddMinutes(5);
        queueCompleted.CompletedAt = DayStart.AddHours(9).AddMinutes(25);

        var queueWaiting = NewQueueEntry(visitWaiting.Id, appointmentWaiting.Id, tag, 2, "EXAMINATION", "WAITING", DayStart.AddHours(9).AddMinutes(10), "ON_TIME_OR_GRACE");
        queueWaiting.ScheduledAt = DayStart.AddHours(9);

        var queueDiagnostic = NewQueueEntry(visitDiagnostic.Id, null, tag, 1, "DIAGNOSTIC", "IN_PROGRESS", DayStart.AddHours(9).AddMinutes(20), null);
        queueDiagnostic.StartedAt = DayStart.AddHours(9).AddMinutes(25);

        var queueLate = NewQueueEntry(visitOtherDoctor.Id, null, tag, 1, "EXAMINATION", "COMPLETED", DayStart.AddHours(10).AddMinutes(5), "LATE");
        queueLate.CalledAt = DayStart.AddHours(10).AddMinutes(10);
        queueLate.StartedAt = DayStart.AddHours(10).AddMinutes(10);
        queueLate.CompletedAt = DayStart.AddHours(10).AddMinutes(35);

        var queueYesterday = NewQueueEntry(visitYesterday.Id, null, tag, 1, "EXAMINATION", "COMPLETED", DayStart.AddDays(-1).AddHours(9), "ON_TIME_OR_GRACE");
        queueYesterday.QueueDate = Day.AddDays(-1);
        queueYesterday.CalledAt = DayStart.AddDays(-1).AddHours(9);
        queueYesterday.StartedAt = DayStart.AddDays(-1).AddHours(9).AddMinutes(5);
        queueYesterday.CompletedAt = DayStart.AddDays(-1).AddHours(9).AddMinutes(25);

        db.QueueEntries.AddRange(queueCompleted, queueWaiting, queueDiagnostic, queueLate, queueYesterday);
        await db.SaveChangesAsync();
        _queueEntryIds.AddRange(
            queueCompleted.Id,
            queueWaiting.Id,
            queueDiagnostic.Id,
            queueLate.Id,
            queueYesterday.Id);

        var diagnosticAccepted = new DiagnosticOrder { VisitId = visitCompleted.Id, OrderingDoctorId = doctorOne.Id, Status = "ORDERED", SelectionStatus = "ACCEPTED", OrderedAt = DayStart.AddHours(9) };
        var diagnosticDeclined = new DiagnosticOrder { VisitId = visitWaiting.Id, OrderingDoctorId = doctorOne.Id, Status = "ORDERED", SelectionStatus = "DECLINED", OrderedAt = DayStart.AddHours(9) };
        var diagnosticConfirmed = new DiagnosticOrder { VisitId = visitDiagnostic.Id, OrderingDoctorId = doctorOne.Id, Status = "CONFIRMED", SelectionStatus = "ACCEPTED", OrderedAt = DayStart.AddHours(9) };
        db.DiagnosticOrders.AddRange(diagnosticAccepted, diagnosticDeclined, diagnosticConfirmed);
        await db.SaveChangesAsync();
        _diagnosticOrderIds.AddRange(diagnosticAccepted.Id, diagnosticDeclined.Id, diagnosticConfirmed.Id);

        var paymentCash = NewPayment(visitCompleted.Id, 150_000m, PaymentMethods.Cash, "PAID", DayStart.AddHours(9).AddMinutes(30), tag, "P1", receptionStaff.Id);
        var paymentQr = NewPayment(visitWaiting.Id, 200_000m, PaymentMethods.VietQr, "PAID", DayStart.AddHours(9).AddMinutes(15), tag, "P2", receptionStaff.Id);
        var paymentOtherDoctor = NewPayment(visitOtherDoctor.Id, 999_000m, PaymentMethods.Cash, "PAID", DayStart.AddHours(10).AddMinutes(40), tag, "P3", receptionStaff.Id);
        var paymentPending = NewPayment(visitCompleted.Id, 50_000m, PaymentMethods.Cash, "PENDING", null, tag, "P4", receptionStaff.Id);
        var paymentYesterday = NewPayment(visitYesterday.Id, 100_000m, PaymentMethods.Cash, "PAID", DayStart.AddDays(-1).AddHours(9).AddMinutes(30), tag, "P5", receptionStaff.Id);
        db.Payments.AddRange(paymentCash, paymentQr, paymentOtherDoctor, paymentPending, paymentYesterday);
        await db.SaveChangesAsync();
        _paymentIds.AddRange(paymentCash.Id, paymentQr.Id, paymentOtherDoctor.Id, paymentPending.Id, paymentYesterday.Id);

        var auditSafeBackfill = new AuditLog
        {
            HospitalId = hospital.Id,
            Action = "QUEUE_EARLY_ARRIVAL_BACKFILL",
            EntityType = "QUEUE_ENTRY",
            EntityId = queueWaiting.Id.ToString(System.Globalization.CultureInfo.InvariantCulture),
            ChangeData = """{"actionMode":"SAFE_BACKFILL"}""",
            OccurredAt = new DateTime(2031, 7, 10, 2, 0, 0, DateTimeKind.Utc),
        };
        var auditHoldForSlot = new AuditLog
        {
            HospitalId = hospital.Id,
            Action = "QUEUE_EARLY_ARRIVAL_BACKFILL",
            EntityType = "QUEUE_ENTRY",
            EntityId = queueWaiting.Id.ToString(System.Globalization.CultureInfo.InvariantCulture),
            ChangeData = """{"actionMode":"HOLD_FOR_SLOT"}""",
            OccurredAt = new DateTime(2031, 7, 10, 2, 5, 0, DateTimeKind.Utc),
        };
        db.AuditLogs.AddRange(auditSafeBackfill, auditHoldForSlot);
        await db.SaveChangesAsync();
        _auditLogIds.AddRange(auditSafeBackfill.Id, auditHoldForSlot.Id);
    }

    private static HospitalRoom NewRoom(long hospitalId, string code, string status)
        => new()
        {
            HospitalId = hospitalId,
            RoomCode = code[..Math.Min(code.Length, 20)],
            Name = $"Phòng {code}",
            RoomType = "EXAMINATION",
            Capacity = 5,
            Status = status,
        };

    private static Appointment NewAppointment(long patientId, long slotId, string status, string tag, string suffix)
        => new()
        {
            AppointmentCode = $"KPI-{tag}-{suffix}",
            PatientId = patientId,
            SlotId = slotId,
            Status = status,
            BookedAt = DayStart.AddHours(8),
        };

    private static QueueEntry NewQueueEntry(
        long visitId,
        long? appointmentId,
        string tag,
        int queueNumber,
        string queueType,
        string status,
        DateTime arrivedAt,
        string? arrivalClass)
        => new()
        {
            VisitId = visitId,
            AppointmentId = appointmentId,
            QueueDate = Day,
            QueueNumber = queueNumber,
            QueueType = queueType,
            Status = status,
            PresenceStatus = "PRESENT",
            ArrivedAt = arrivedAt,
            ArrivalClass = arrivalClass,
            ManualPriority = "NORMAL",
            StateVersion = 1,
        };

    private static Payment NewPayment(
        long visitId,
        decimal amount,
        string method,
        string status,
        DateTime? paidAt,
        string tag,
        string suffix,
        long collectedByStaffId)
        => new()
        {
            PaymentCode = $"KPI-{tag}-{suffix}",
            VisitId = visitId,
            Amount = amount,
            PaymentMethod = method,
            PaymentScope = PaymentScopes.LegacyVisit,
            CollectedByStaffId = collectedByStaffId,
            IdempotencyKey = $"KPI-{tag}-{suffix}",
            Status = status,
            CreatedAt = paidAt ?? DayStart.AddHours(9),
            PaidAt = paidAt,
        };

    public void Dispose()
    {
        try
        {
            if (_hospitalId <= 0)
            {
                return;
            }

            using var scope = _app.Services.CreateScope();
            var db = scope.ServiceProvider.GetRequiredService<MedFlowDbContext>();

            if (_auditLogIds.Count > 0)
            {
                db.AuditLogs.Where(log => _auditLogIds.Contains(log.Id)).ExecuteDelete();
            }

            if (_diagnosticOrderIds.Count > 0)
            {
                db.DiagnosticOrders.Where(order => _diagnosticOrderIds.Contains(order.Id)).ExecuteDelete();
            }

            if (_paymentIds.Count > 0)
            {
                db.Payments.Where(payment => _paymentIds.Contains(payment.Id)).ExecuteDelete();
            }

            if (_queueEntryIds.Count > 0)
            {
                db.QueueEntries.Where(entry => _queueEntryIds.Contains(entry.Id)).ExecuteDelete();
            }

            if (_visitIds.Count > 0)
            {
                db.Visits.Where(visit => _visitIds.Contains(visit.Id)).ExecuteDelete();
            }

            if (_appointmentIds.Count > 0)
            {
                db.Appointments.Where(appointment => _appointmentIds.Contains(appointment.Id)).ExecuteDelete();
            }

            if (_slotIds.Count > 0)
            {
                db.ExaminationSlots.Where(slot => _slotIds.Contains(slot.Id)).ExecuteDelete();
            }

            if (_patientIds.Count > 0)
            {
                db.Patients.Where(patient => _patientIds.Contains(patient.Id)).ExecuteDelete();
            }

            if (_doctorIds.Count > 0)
            {
                db.Doctors.Where(doctor => _doctorIds.Contains(doctor.Id)).ExecuteDelete();
            }

            if (_staffIds.Count > 0)
            {
                db.Staff.Where(staff => _staffIds.Contains(staff.Id)).ExecuteDelete();
            }

            if (_userIds.Count > 0)
            {
                db.UserRoles.Where(userRole => _userIds.Contains(userRole.UserId)).ExecuteDelete();
                db.Users.Where(user => _userIds.Contains(user.Id)).ExecuteDelete();
            }

            if (_roomIds.Count > 0)
            {
                db.HospitalRooms.Where(room => _roomIds.Contains(room.Id)).ExecuteDelete();
            }

            db.Hospitals.Where(hospital => hospital.Id == _hospitalId).ExecuteDelete();
        }
        catch
        {
            // Best-effort cleanup; each fixture uses a unique tag so leftovers never collide.
        }
    }
}
