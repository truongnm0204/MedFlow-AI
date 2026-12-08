using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.Json;
using MedFlow.Application.DTOs.Reception;
using MedFlow.Application.Interfaces.Persistence;
using MedFlow.Application.Interfaces.Services;
using MedFlow.Domain.Entities;
using MedFlow.IntegrationTests.Auth;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;

namespace MedFlow.IntegrationTests.Reception;

[CollectionDefinition("CheckinEarlyWindowSerial", DisableParallelization = true)]
public sealed class CheckinEarlyWindowSerialCollection
{
}

/// <summary>
/// Pinned business clock factory (2026-06-15 08:00 Vietnam) so the "tomorrow" and early-window
/// thresholds are deterministic and provably read from the DI business clock, not the real system
/// clock. Real-PostgreSQL (<c>medflow_test_chk</c>) rows are unique and cleaned in finally.
/// </summary>
public sealed class CheckinEarlyWindowFixture : IDisposable
{
    public static readonly DateTime PinnedLocal =
        new(2026, 6, 15, 8, 0, 0, DateTimeKind.Unspecified);

    public TestWebAppFactory Factory { get; } =
        new TestWebAppFactory().UseBusinessClock(new FixedBusinessClock(PinnedLocal));

    public void Dispose() => Factory.Dispose();
}

[Collection("CheckinEarlyWindowSerial")]
public sealed class CheckinEarlyWindowEndpointTests : IClassFixture<CheckinEarlyWindowFixture>, IDisposable
{
    private const string ReceptionEmail = "reception01@medflow.test";
    private const string Route = "/api/v1/reception/appointments";

    private readonly CheckinEarlyWindowFixture _fixture;
    private readonly HttpClient _client;
    private readonly IServiceScope _scope;

    public CheckinEarlyWindowEndpointTests(CheckinEarlyWindowFixture fixture)
    {
        _fixture = fixture;
        _client = fixture.Factory.CreateClient();
        _scope = fixture.Factory.Services.CreateScope();
    }

    private IApplicationDbContext Db =>
        _scope.ServiceProvider.GetRequiredService<IApplicationDbContext>();

    public void Dispose()
    {
        _client.Dispose();
        _scope.Dispose();
    }

    private sealed record Fixture(
        long PatientId,
        long SlotId,
        long AppointmentId,
        string AppointmentCode,
        DateTime SlotStartsAt);

    private HttpRequestMessage AuthedPost(string url, object payload)
    {
        var token = GenerateToken();
        var request = new HttpRequestMessage(HttpMethod.Post, url)
        {
            Content = JsonContent.Create(payload),
        };
        request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", token);
        return request;
    }

    private HttpRequestMessage AuthedGet(string url)
    {
        var token = GenerateToken();
        var request = new HttpRequestMessage(HttpMethod.Get, url);
        request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", token);
        return request;
    }

    private string GenerateToken()
    {
        using var tokenScope = _fixture.Factory.Services.CreateScope();
        var jwt = tokenScope.ServiceProvider.GetRequiredService<IJwtTokenService>();
        var user = new User { Id = 5, Email = ReceptionEmail };
        return jwt.GenerateAccessToken(user, ["RECEPTION"]).AccessToken;
    }

    [Fact]
    public async Task FutureDayAppointment_IsRejectedOnCanonicalAndBodyAliasRoutes()
    {
        if (!await DatabaseAvailableAsync())
        {
            return;
        }

        var appointments = new List<long>();
        var patients = new List<long>();
        var slots = new List<long>();
        try
        {
            var tomorrow = await CreateAppointmentAsync(
                slotStartsAt: CheckinEarlyWindowFixture.PinnedLocal.Date.AddDays(1).AddHours(9));
            appointments.Add(tomorrow.AppointmentId);
            patients.Add(tomorrow.PatientId);
            slots.Add(tomorrow.SlotId);

            var payload = new
            {
                isIdentityVerified = true,
                reasonForVisit = "Kiểm tra chặn ngày mai",
                priority = "NORMAL",
            };

            using (var canonical = AuthedPost(
                       $"{Route}/{tomorrow.AppointmentCode}/check-in",
                       payload))
            {
                var response = await _client.SendAsync(canonical);
                Assert.Equal(HttpStatusCode.Conflict, response.StatusCode);
                var problem = await response.Content.ReadFromJsonAsync<ProblemDetails>();
                Assert.NotNull(problem);
                // Pinned clock = 2026-06-15 → 2026-06-16 is FUTURE. If the service used the real
                // system clock (2026-12-02) the same slot would be PAST and this message would differ.
                Assert.Contains("Chưa đến ngày hẹn khám", problem.Detail, StringComparison.Ordinal);
            }

            using (var alias = AuthedPost(
                       "/api/v1/reception/check-in",
                       new
                       {
                           appointmentId = tomorrow.AppointmentId,
                           isIdentityVerified = true,
                           reasonForVisit = "Kiểm tra chặn ngày mai",
                           priority = "NORMAL",
                       }))
            {
                var response = await _client.SendAsync(alias);
                Assert.Equal(HttpStatusCode.Conflict, response.StatusCode);
                var problem = await response.Content.ReadFromJsonAsync<ProblemDetails>();
                Assert.NotNull(problem);
                Assert.Contains("Chưa đến ngày hẹn khám", problem.Detail, StringComparison.Ordinal);
            }

            Assert.Equal(
                0,
                await Db.Visits.CountAsync(v => v.AppointmentId == tomorrow.AppointmentId));
        }
        finally
        {
            await CleanupAsync(appointments, patients, slots, []);
        }
    }

    [Fact]
    public async Task EarlyWindow_TooEarlyReturns409CheckinTooEarly_ExactBoundaryPasses_AndPolicyChangeMovesThreshold()
    {
        if (!await DatabaseAvailableAsync())
        {
            return;
        }

        var appointments = new List<long>();
        var patients = new List<long>();
        var slots = new List<long>();
        var policies = new List<long>();
        try
        {
            // Slot 10:00, default N=120 → opens exactly 08:00 == pinned now → allowed.
            var boundary = await CreateAppointmentAsync(
                CheckinEarlyWindowFixture.PinnedLocal.Date.AddHours(10));
            appointments.Add(boundary.AppointmentId);
            patients.Add(boundary.PatientId);
            slots.Add(boundary.SlotId);

            using (var early = AuthedPost(
                       $"{Route}/{boundary.AppointmentCode}/check-in",
                       new
                       {
                           isIdentityVerified = true,
                           reasonForVisit = "Đúng mép cửa sổ sớm",
                           priority = "NORMAL",
                       }))
            {
                var response = await _client.SendAsync(early);
                Assert.Equal(HttpStatusCode.OK, response.StatusCode);
                var dto = await response.Content.ReadFromJsonAsync<CheckInScheduledPatientResponseDto>();
                Assert.NotNull(dto);
                Assert.Equal("CHECKED_IN", dto.AppointmentStatus);
            }

            // Slot 10:30, default N=120 → opens 08:30 > 08:00 → 409 CHECKIN_TOO_EARLY.
            var tooEarly = await CreateAppointmentAsync(
                CheckinEarlyWindowFixture.PinnedLocal.Date.AddHours(10).AddMinutes(30));
            appointments.Add(tooEarly.AppointmentId);
            patients.Add(tooEarly.PatientId);
            slots.Add(tooEarly.SlotId);

            using (var request = AuthedPost(
                       $"{Route}/{tooEarly.AppointmentCode}/check-in",
                       new
                       {
                           isIdentityVerified = true,
                           reasonForVisit = "Quá sớm",
                           priority = "NORMAL",
                       }))
            {
                var response = await _client.SendAsync(request);
                Assert.Equal(HttpStatusCode.Conflict, response.StatusCode);
                var problem = await response.Content.ReadFromJsonAsync<ProblemDetails>();
                Assert.NotNull(problem);
                Assert.Equal("CHECKIN_TOO_EARLY", problem.Extensions["code"]?.ToString());
                Assert.Contains("Sớm nhất từ 08:30", problem.Detail, StringComparison.Ordinal);
            }

            // Detail exposes the same threshold.
            using (var detailRequest = AuthedGet($"{Route}/{tooEarly.AppointmentCode}"))
            {
                var response = await _client.SendAsync(detailRequest);
                Assert.Equal(HttpStatusCode.OK, response.StatusCode);
                var json = await response.Content.ReadAsStringAsync();
                using var document = JsonDocument.Parse(json);
                Assert.True(document.RootElement.TryGetProperty("checkInOpensAt", out var opensAt));
                Assert.Equal(
                    new DateTime(2026, 6, 15, 8, 30, 0),
                    opensAt.GetDateTime());
            }

            // Hospital admin changes N → 180 for hospital 1 → opens 07:30 → same appointment passes.
            var policyId = await InsertCheckinPolicyAsync(minutes: 180);
            policies.Add(policyId);

            using (var detailRequest = AuthedGet($"{Route}/{tooEarly.AppointmentCode}"))
            {
                var response = await _client.SendAsync(detailRequest);
                var dto = await response.Content.ReadFromJsonAsync<ReceptionAppointmentDetailDto>();
                Assert.NotNull(dto);
                Assert.Equal(new DateTime(2026, 6, 15, 7, 30, 0), dto.CheckInOpensAt);
            }

            using (var request = AuthedPost(
                       $"{Route}/{tooEarly.AppointmentCode}/check-in",
                       new
                       {
                           isIdentityVerified = true,
                           reasonForVisit = "Quá sớm sau khi đổi policy",
                           priority = "NORMAL",
                       }))
            {
                var response = await _client.SendAsync(request);
                Assert.Equal(HttpStatusCode.OK, response.StatusCode);
            }
        }
        finally
        {
            await CleanupAsync(appointments, patients, slots, policies);
        }
    }

    [Fact]
    public async Task CheckIn_AfterEndsAt_JobNotYetRun_StillRejectedWithWindowClosed()
    {
        // TC04: appointment status is still BOOKED (the NO_SHOW sweep has not run — the pinned
        // clock 08:00 is well past the 06:30-07:00 slot end), yet check-in must already be
        // rejected at the rule level with 409 CHECKIN_WINDOW_CLOSED.
        if (!await DatabaseAvailableAsync())
        {
            return;
        }

        var appointments = new List<long>();
        var patients = new List<long>();
        var slots = new List<long>();
        try
        {
            // Pinned now = 08:00. Slot 06:30-07:00 ended an hour ago.
            var overdue = await CreateAppointmentAsync(
                slotStartsAt: CheckinEarlyWindowFixture.PinnedLocal.Date.AddHours(6).AddMinutes(30),
                slotDurationMinutes: 30);
            appointments.Add(overdue.AppointmentId);
            patients.Add(overdue.PatientId);
            slots.Add(overdue.SlotId);

            using var request = AuthedPost(
                $"{Route}/{overdue.AppointmentCode}/check-in",
                new
                {
                    isIdentityVerified = true,
                    reasonForVisit = "Đến sau giờ kết thúc ca",
                    priority = "NORMAL",
                });

            var response = await _client.SendAsync(request);
            Assert.Equal(HttpStatusCode.Conflict, response.StatusCode);
            var problem = await response.Content.ReadFromJsonAsync<ProblemDetails>();
            Assert.NotNull(problem);
            Assert.Equal("CHECKIN_WINDOW_CLOSED", problem.Extensions["code"]?.ToString());
            Assert.Contains("07:00", problem.Detail, StringComparison.Ordinal);

            // Appointment status untouched — the sweep never ran in this suite.
            var appt = await Db.Appointments.AsNoTracking().SingleAsync(a => a.Id == overdue.AppointmentId);
            Assert.Equal("BOOKED", appt.Status);
            Assert.Equal(0, await Db.Visits.CountAsync(v => v.AppointmentId == overdue.AppointmentId));

            // Detail response exposes the additive window fields for FE.
            using var detailRequest = AuthedGet($"{Route}/{overdue.AppointmentCode}");
            var detailResponse = await _client.SendAsync(detailRequest);
            Assert.Equal(HttpStatusCode.OK, detailResponse.StatusCode);
            var detail = await detailResponse.Content.ReadFromJsonAsync<ReceptionAppointmentDetailDto>();
            Assert.NotNull(detail);
            Assert.Equal(
                CheckinEarlyWindowFixture.PinnedLocal.Date.AddHours(7),
                detail.CheckInClosesAt);
            Assert.True(detail.CheckInWindowClosed);
        }
        finally
        {
            await CleanupAsync(appointments, patients, slots, []);
        }
    }

    [Fact]
    public async Task CheckIn_OneMinuteBeforeEndsAt_StillAllowed()
    {
        // Boundary: pinned now 08:00, slot 07:00-08:01 → one minute before close → admitted.
        if (!await DatabaseAvailableAsync())
        {
            return;
        }

        var appointments = new List<long>();
        var patients = new List<long>();
        var slots = new List<long>();
        try
        {
            var fixture = await CreateAppointmentAsync(
                slotStartsAt: CheckinEarlyWindowFixture.PinnedLocal.Date.AddHours(7),
                slotDurationMinutes: 61);
            appointments.Add(fixture.AppointmentId);
            patients.Add(fixture.PatientId);
            slots.Add(fixture.SlotId);

            using var request = AuthedPost(
                $"{Route}/{fixture.AppointmentCode}/check-in",
                new
                {
                    isIdentityVerified = true,
                    reasonForVisit = "Đến một phút trước khi đóng cửa sổ",
                    priority = "NORMAL",
                });

            var response = await _client.SendAsync(request);
            Assert.Equal(HttpStatusCode.OK, response.StatusCode);
            var dto = await response.Content.ReadFromJsonAsync<CheckInScheduledPatientResponseDto>();
            Assert.NotNull(dto);
            Assert.Equal("CHECKED_IN", dto.AppointmentStatus);

            // Detail response reports the window as still open.
            using var detailRequest = AuthedGet($"{Route}/{fixture.AppointmentCode}");
            var detailResponse = await _client.SendAsync(detailRequest);
            var detail = await detailResponse.Content.ReadFromJsonAsync<ReceptionAppointmentDetailDto>();
            Assert.NotNull(detail);
            Assert.False(detail.CheckInWindowClosed);
        }
        finally
        {
            await CleanupAsync(appointments, patients, slots, []);
        }
    }

    [Fact]
    public async Task CheckIn_AtExactEndsAt_RejectedWithWindowClosed()
    {
        // Inclusive boundary: pinned now 08:00, slot 07:00-08:00 ends exactly now → rejected.
        if (!await DatabaseAvailableAsync())
        {
            return;
        }

        var appointments = new List<long>();
        var patients = new List<long>();
        var slots = new List<long>();
        try
        {
            var fixture = await CreateAppointmentAsync(
                slotStartsAt: CheckinEarlyWindowFixture.PinnedLocal.Date.AddHours(7),
                slotDurationMinutes: 60);
            appointments.Add(fixture.AppointmentId);
            patients.Add(fixture.PatientId);
            slots.Add(fixture.SlotId);

            using var request = AuthedPost(
                $"{Route}/{fixture.AppointmentCode}/check-in",
                new
                {
                    isIdentityVerified = true,
                    reasonForVisit = "Đến đúng giờ đóng cửa sổ",
                    priority = "NORMAL",
                });

            var response = await _client.SendAsync(request);
            Assert.Equal(HttpStatusCode.Conflict, response.StatusCode);
            var problem = await response.Content.ReadFromJsonAsync<ProblemDetails>();
            Assert.NotNull(problem);
            Assert.Equal("CHECKIN_WINDOW_CLOSED", problem.Extensions["code"]?.ToString());
            Assert.Contains("08:00", problem.Detail, StringComparison.Ordinal);
        }
        finally
        {
            await CleanupAsync(appointments, patients, slots, []);
        }
    }

    private async Task<bool> DatabaseAvailableAsync()
    {
        try
        {
            using var probeScope = _fixture.Factory.Services.CreateScope();
            var db = probeScope.ServiceProvider
                .GetRequiredService<MedFlow.Infrastructure.Persistence.MedFlowDbContext>();
            return await db.Database.CanConnectAsync();
        }
        catch
        {
            return false;
        }
    }

    private async Task<Fixture> CreateAppointmentAsync(DateTime slotStartsAt, int slotDurationMinutes = 30)
    {
        var appointmentCode = $"APT-CHKW-{Guid.NewGuid().ToString("N")[..10].ToUpperInvariant()}";
        var patientCode = $"PAT-CHKW-{Guid.NewGuid().ToString("N")[..8].ToUpperInvariant()}";

        var patient = new Patient
        {
            PatientCode = patientCode,
            FullName = "Bệnh nhân Check-in Window",
            DateOfBirth = new DateOnly(1990, 3, 20),
            Gender = "MALE",
            Phone = "0909988776",
            Status = "ACTIVE",
        };
        Db.Patients.Add(patient);
        await Db.SaveChangesAsync();

        var slot = new ExaminationSlot
        {
            ServiceId = 1,
            DoctorId = 1,
            RoomId = 1,
            StartsAt = slotStartsAt,
            EndsAt = slotStartsAt.AddMinutes(slotDurationMinutes),
            Capacity = 5,
            Status = "OPEN",
        };
        Db.ExaminationSlots.Add(slot);
        await Db.SaveChangesAsync();

        var appointment = new Appointment
        {
            AppointmentCode = appointmentCode,
            PatientId = patient.Id,
            SlotId = slot.Id,
            BookingChannel = "ONLINE",
            ReasonForVisit = "Kiểm tra cửa sổ check-in",
            Status = "BOOKED",
            BookedByUserId = 5,
            BookedAt = slotStartsAt.AddDays(-1),
        };
        Db.Appointments.Add(appointment);
        await Db.SaveChangesAsync();

        return new Fixture(patient.Id, slot.Id, appointment.Id, appointmentCode, slotStartsAt);
    }

    private async Task<long> InsertCheckinPolicyAsync(int minutes)
    {
        var maxVersion = await Db.HospitalPolicies
            .Where(p => p.HospitalId == 1
                && p.PolicyType == "APPOINTMENT"
                && p.PolicyKey == "checkin_early_minutes"
                && p.QueueServicePointId == null)
            .MaxAsync(p => (int?)p.PolicyVersion) ?? 0;

        var policy = new HospitalPolicy
        {
            HospitalId = 1,
            QueueServicePointId = null,
            PolicyType = "APPOINTMENT",
            PolicyKey = "checkin_early_minutes",
            PolicyValue = $$"""{"minutes":{{minutes}}}""",
            PolicyVersion = maxVersion + 1000,
            EffectiveFrom = new DateTime(2026, 1, 1, 0, 0, 0, DateTimeKind.Utc),
        };
        Db.HospitalPolicies.Add(policy);
        await Db.SaveChangesAsync();
        return policy.Id;
    }

    private async Task CleanupAsync(
        IReadOnlyList<long> appointmentIds,
        IReadOnlyList<long> patientIds,
        IReadOnlyList<long> slotIds,
        IReadOnlyList<long> policyIds)
    {
        if (appointmentIds.Count > 0)
        {
            var appointments = appointmentIds.ToList();
            var visits = await Db.Visits
                .Where(v => v.AppointmentId.HasValue && appointments.Contains(v.AppointmentId.Value))
                .ToListAsync();
            var visitIds = visits.Select(v => v.Id).ToList();

            var queueEntries = await Db.QueueEntries
                .Where(q => (q.AppointmentId.HasValue && appointments.Contains(q.AppointmentId.Value))
                    || (q.VisitId.HasValue && visitIds.Contains(q.VisitId.Value)))
                .ToListAsync();
            if (queueEntries.Count > 0)
            {
                var queueIds = queueEntries.Select(q => q.Id).ToList();
                await Db.PaymentEnrollmentIntents
                    .Where(i => i.QueueEntryId.HasValue && queueIds.Contains(i.QueueEntryId.Value))
                    .ExecuteDeleteAsync();
                await Db.ClinicalSessionRecoveryRequests
                    .Where(r => queueIds.Contains(r.QueueEntryId))
                    .ExecuteDeleteAsync();
                await Db.QueueEntries
                    .Where(q => queueIds.Contains(q.Id))
                    .ExecuteDeleteAsync();
            }

            if (visitIds.Count > 0)
            {
                await Db.VisitCharges
                    .Where(c => c.VisitId.HasValue && visitIds.Contains(c.VisitId.Value))
                    .ExecuteDeleteAsync();
                await Db.Visits
                    .Where(v => visitIds.Contains(v.Id))
                    .ExecuteDeleteAsync();

                var auditVisitIds = visitIds
                    .Select(id => id.ToString(System.Globalization.CultureInfo.InvariantCulture))
                    .ToList();
                var visitAudits = await Db.AuditLogs
                    .Where(a => a.EntityType == "VISIT" && a.EntityId != null && auditVisitIds.Contains(a.EntityId))
                    .ToListAsync();
                if (visitAudits.Count > 0)
                {
                    var auditIds = visitAudits.Select(a => a.Id).ToList();
                    await Db.AuditLogs
                        .Where(a => auditIds.Contains(a.Id))
                        .ExecuteDeleteAsync();
                }
            }

            var appointmentAuditIds = appointments
                .Select(id => id.ToString(System.Globalization.CultureInfo.InvariantCulture))
                .ToList();
            var appointmentAudits = await Db.AuditLogs
                .Where(a => a.EntityType == "APPOINTMENT" && a.EntityId != null
                    && appointmentAuditIds.Contains(a.EntityId))
                .ToListAsync();
            if (appointmentAudits.Count > 0)
            {
                var auditIds = appointmentAudits.Select(a => a.Id).ToList();
                await Db.AuditLogs
                    .Where(a => auditIds.Contains(a.Id))
                    .ExecuteDeleteAsync();
            }

            await Db.Appointments
                .Where(a => appointments.Contains(a.Id))
                .ExecuteDeleteAsync();
        }

        if (patientIds.Count > 0)
        {
            await Db.Patients
                .Where(p => patientIds.Contains(p.Id))
                .ExecuteDeleteAsync();
        }

        if (slotIds.Count > 0)
        {
            await Db.ExaminationSlots
                .Where(s => slotIds.Contains(s.Id))
                .ExecuteDeleteAsync();
        }

        if (policyIds.Count > 0)
        {
            await Db.HospitalPolicies
                .Where(p => policyIds.Contains(p.Id))
                .ExecuteDeleteAsync();
        }
    }
}
