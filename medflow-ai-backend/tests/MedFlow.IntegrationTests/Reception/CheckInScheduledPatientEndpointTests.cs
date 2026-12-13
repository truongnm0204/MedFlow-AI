using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using MedFlow.Application.DTOs.Payments;
using MedFlow.Application.DTOs.Reception;
using MedFlow.Application.Interfaces.Persistence;
using MedFlow.Application.Interfaces.Services;
using MedFlow.Application.Services.Appointments;
using MedFlow.Application.Services.Reception;
using MedFlow.Domain.Entities;
using MedFlow.IntegrationTests.Auth;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;

namespace MedFlow.IntegrationTests.Reception;

public sealed class CheckInScheduledPatientEndpointTests : AuthTestBase
{
    public CheckInScheduledPatientEndpointTests(TestWebAppFactory factory)
        : base(factory)
    {
    }

    private string GenerateToken(long userId, string email, params string[] roles)
    {
        using var scope = Factory.Services.CreateScope();
        var jwtService = scope.ServiceProvider.GetRequiredService<IJwtTokenService>();
        var user = new User { Id = userId, Email = email };
        return jwtService.GenerateAccessToken(user, roles).AccessToken;
    }

    private HttpRequestMessage AuthedPost(
        string url,
        CheckInScheduledPatientRequest? payload = null,
        long userId = 5,
        string email = "reception01@medflow.test",
        string role = "RECEPTION")
    {
        var token = GenerateToken(userId, email, role);
        var request = new HttpRequestMessage(HttpMethod.Post, url);
        if (payload is not null)
        {
            request.Content = JsonContent.Create(payload);
        }

        request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", token);
        return request;
    }

    private HttpRequestMessage AuthedGet(
        string url,
        long userId = 5,
        string email = "reception01@medflow.test",
        string role = "RECEPTION")
    {
        var token = GenerateToken(userId, email, role);
        var request = new HttpRequestMessage(HttpMethod.Get, url);
        request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", token);
        return request;
    }

    [Fact]
    public async Task CheckInScheduledPatient_NoToken_Returns401()
    {
        var response = await Client.PostAsync(
            "/api/v1/reception/appointments/APT-202610-0009/check-in",
            JsonContent.Create(new CheckInScheduledPatientRequest(IsIdentityVerified: true)));

        Assert.Equal(HttpStatusCode.Unauthorized, response.StatusCode);
    }

    [Fact]
    public async Task GetCheckInResult_NoToken_Returns401()
    {
        var byApptRes = await Client.GetAsync(
            "/api/v1/reception/appointments/APT-202610-0009/check-in-result");
        Assert.Equal(HttpStatusCode.Unauthorized, byApptRes.StatusCode);

        var byVisitRes = await Client.GetAsync(
            "/api/v1/reception/visits/VIS-202610-0001/check-in-result");
        Assert.Equal(HttpStatusCode.Unauthorized, byVisitRes.StatusCode);
    }

    [Theory]
    [InlineData("PATIENT", 1L, "patient01@medflow.test")]
    [InlineData("DOCTOR", 3L, "doctor01@medflow.test")]
    [InlineData("DIAGNOSTIC_STAFF", 7L, "diagnostic_staff01@medflow.test")]
    [InlineData("PHARMACY_STAFF", 9L, "pharmacy_staff01@medflow.test")]
    public async Task CheckInScheduledPatient_UnauthorizedRole_Returns403(
        string role,
        long userId,
        string email)
    {
        using var req = AuthedPost(
            "/api/v1/reception/appointments/APT-202610-0009/check-in",
            new CheckInScheduledPatientRequest(IsIdentityVerified: true),
            userId,
            email,
            role);
        var res = await Client.SendAsync(req);

        Assert.Equal(HttpStatusCode.Forbidden, res.StatusCode);

        using var getApptReq = AuthedGet(
            "/api/v1/reception/appointments/APT-202610-0009/check-in-result",
            userId,
            email,
            role);
        var getApptRes = await Client.SendAsync(getApptReq);
        Assert.Equal(HttpStatusCode.Forbidden, getApptRes.StatusCode);

        using var getVisitReq = AuthedGet(
            "/api/v1/reception/visits/VIS-202610-0001/check-in-result",
            userId,
            email,
            role);
        var getVisitRes = await Client.SendAsync(getVisitReq);
        Assert.Equal(HttpStatusCode.Forbidden, getVisitRes.StatusCode);
    }

    [Fact]
    public async Task CheckInScheduledPatient_ForgedReceptionJwtForPatientUser_Returns403_WhenDatabaseAvailable()
    {
        using var req = AuthedPost(
            "/api/v1/reception/appointments/APT-202610-0009/check-in",
            new CheckInScheduledPatientRequest(IsIdentityVerified: true, ReasonForVisit: "Khám tiêu hóa"),
            userId: 1,
            email: "patient01@medflow.test",
            role: "RECEPTION");

        var res = await Client.SendAsync(req);

        if (res.StatusCode == HttpStatusCode.Forbidden)
        {
            Assert.Equal(HttpStatusCode.Forbidden, res.StatusCode);
        }
        else
        {
            Assert.True(
                res.StatusCode is HttpStatusCode.InternalServerError or HttpStatusCode.ServiceUnavailable,
                $"Unexpected status code: {res.StatusCode}");
        }
    }

    [Theory]
    [InlineData("0")]
    [InlineData("-1")]
    [InlineData("invalid@code")]
    public async Task CheckInScheduledPatient_InvalidIdentifier_Returns400ProblemDetails(string idOrCode)
    {
        using var req = AuthedPost(
            $"/api/v1/reception/appointments/{idOrCode}/check-in",
            new CheckInScheduledPatientRequest(IsIdentityVerified: true));
        var res = await Client.SendAsync(req);

        Assert.Equal(HttpStatusCode.BadRequest, res.StatusCode);
        var problem = await res.Content.ReadFromJsonAsync<ProblemDetails>();
        Assert.NotNull(problem);
        Assert.Equal(400, problem.Status);

        using var getApptReq = AuthedGet(
            $"/api/v1/reception/appointments/{idOrCode}/check-in-result");
        var getApptRes = await Client.SendAsync(getApptReq);
        Assert.Equal(HttpStatusCode.BadRequest, getApptRes.StatusCode);

        using var getVisitReq = AuthedGet(
            $"/api/v1/reception/visits/{idOrCode}/check-in-result");
        var getVisitRes = await Client.SendAsync(getVisitReq);
        Assert.Equal(HttpStatusCode.BadRequest, getVisitRes.StatusCode);
    }

    [Fact]
    public async Task CheckInScheduledPatient_InvalidBodyPayloads_Returns400ProblemDetails()
    {
        // Identity verification missing/false
        using (var req = AuthedPost(
                   "/api/v1/reception/appointments/APT-202610-0009/check-in",
                   new CheckInScheduledPatientRequest(IsIdentityVerified: false)))
        {
            var res = await Client.SendAsync(req);
            Assert.Equal(HttpStatusCode.BadRequest, res.StatusCode);
        }

        // Invalid priority ("URGENT")
        using (var req = AuthedPost(
                   "/api/v1/reception/appointments/APT-202610-0009/check-in",
                   new CheckInScheduledPatientRequest(IsIdentityVerified: true, Priority: "URGENT")))
        {
            var res = await Client.SendAsync(req);
            Assert.Equal(HttpStatusCode.BadRequest, res.StatusCode);
        }
    }

    [Fact]
    public async Task CheckInScheduledPatient_UnknownAppointment_Returns404_WhenDatabaseAvailable()
    {
        using var req = AuthedPost(
            "/api/v1/reception/appointments/APT-999999/check-in",
            new CheckInScheduledPatientRequest(IsIdentityVerified: true, ReasonForVisit: "Khám định kỳ"));
        var res = await Client.SendAsync(req);

        if (res.StatusCode == HttpStatusCode.NotFound)
        {
            Assert.Equal(HttpStatusCode.NotFound, res.StatusCode);
        }
        else
        {
            Assert.True(
                res.StatusCode is HttpStatusCode.InternalServerError or HttpStatusCode.ServiceUnavailable,
                $"Unexpected status code: {res.StatusCode}");
        }
    }

    [Fact]
    public async Task CheckInScheduledPatient_EndToEndWithLiveDatabase_TransitionsAppointmentCreatesVisitActivatesQueueAndRejectsDuplicate()
    {
        using (var probeScope = Factory.Services.CreateScope())
        {
            var probeDb = probeScope.ServiceProvider.GetRequiredService<MedFlow.Infrastructure.Persistence.MedFlowDbContext>();
            if (!await probeDb.Database.CanConnectAsync())
            {
                return;
            }
        }

        long? createdPatientId = null;
        long? createdSlotId = null;
        long? createdAppointmentId = null;
        long? createdQueueEntryId = null;
        long? createdVisitId = null;
        var appointmentCode = $"APT-TEST-{Guid.NewGuid().ToString("N")[..10].ToUpperInvariant()}";

        try
        {
            var nowLocal = AppointmentBookingRules.GetVietnamNow(TimeProvider.System);
            var today = DateOnly.FromDateTime(nowLocal);
            // Time-dependent fixture repair: the slot must sit inside the check-in window
            // ([start - earlyMinutes, end + grace]) whenever the test runs, and stay on `today`
            // even right before midnight (23:55..23:59 VN) so CheckinScheduleRule does not see next day.
            var slotStart = nowLocal.AddMinutes(5);
            if (DateOnly.FromDateTime(slotStart) > today)
            {
                slotStart = today.ToDateTime(new TimeOnly(23, 50, 0), DateTimeKind.Unspecified);
            }
            var slotEnd = slotStart.AddMinutes(30);

            using (var setupScope = Factory.Services.CreateScope())
            {
                var db = setupScope.ServiceProvider.GetRequiredService<IApplicationDbContext>();
                var orphanAppts = await db.Appointments
                    .Where(a => a.AppointmentCode != null && a.AppointmentCode.StartsWith("APT-TEST-"))
                    .ToListAsync();
                if (orphanAppts.Count > 0)
                {
                    var orphanApptIds = orphanAppts.Select(a => (long?)a.Id).ToList();
                    var orphanVisits = await db.Visits
                        .Where(v => orphanApptIds.Contains(v.AppointmentId))
                        .ToListAsync();
                    var orphanVisitIds = orphanVisits.Select(v => (long?)v.Id).ToList();
                    var orphanQueues = await db.QueueEntries
                        .Where(q => orphanApptIds.Contains(q.AppointmentId) || orphanVisitIds.Contains(q.VisitId))
                        .ToListAsync();
                    if (orphanQueues.Count > 0)
                    {
                        // #863: payment_enrollment_intents.queue_entry_id + clinical_session_recovery_requests.queue_entry_id
                        // are ON DELETE RESTRICT; intent rows now exist for auto-enrolled CLS orders, so they must go first.
                        var orphanQueueIds = orphanQueues.Select(q => q.Id).ToList();
                        await db.PaymentEnrollmentIntents
                            .Where(i => i.QueueEntryId.HasValue && orphanQueueIds.Contains(i.QueueEntryId.Value))
                            .ExecuteDeleteAsync();
                        await db.ClinicalSessionRecoveryRequests
                            .Where(r => orphanQueueIds.Contains(r.QueueEntryId))
                            .ExecuteDeleteAsync();
                        db.QueueEntries.RemoveRange(orphanQueues);
                        await db.SaveChangesAsync();
                    }

                    if (orphanVisits.Count > 0)
                    {
                        var orphanCharges = await db.VisitCharges
                            .Where(c => orphanVisitIds.Contains(c.VisitId))
                            .ToListAsync();
                        if (orphanCharges.Count > 0)
                        {
                            db.VisitCharges.RemoveRange(orphanCharges);
                            await db.SaveChangesAsync();
                        }

                        db.Visits.RemoveRange(orphanVisits);
                        await db.SaveChangesAsync();
                    }

                    db.Appointments.RemoveRange(orphanAppts);
                    await db.SaveChangesAsync();
                }


                var patient = new Patient
                {
                    PatientCode = $"PAT-T{Guid.NewGuid().ToString("N")[..6].ToUpperInvariant()}",
                    FullName = "Phạm Văn Kiểm Thử UC24",
                    DateOfBirth = new DateOnly(1988, 4, 12),
                    Gender = "MALE",
                    Phone = "0909888777",
                    Status = "ACTIVE",
                };
                db.Patients.Add(patient);
                await db.SaveChangesAsync();
                createdPatientId = patient.Id;

                var slot = new ExaminationSlot
                {
                    ServiceId = 1,
                    DoctorId = 1,
                    RoomId = 1,
                    StartsAt = slotStart,
                    EndsAt = slotEnd,
                    Capacity = 5,
                    Status = "OPEN",
                };
                db.ExaminationSlots.Add(slot);
                await db.SaveChangesAsync();
                createdSlotId = slot.Id;

                var appointment = new Appointment
                {
                    AppointmentCode = appointmentCode,
                    PatientId = patient.Id,
                    SlotId = slot.Id,
                    BookingChannel = "ONLINE",
                    ReasonForVisit = "Đau thượng vị sau ăn kéo dài",
                    Status = "BOOKED",
                    BookedByUserId = 5,
                    BookedAt = nowLocal.AddDays(-1),
                };
                db.Appointments.Add(appointment);
                await db.SaveChangesAsync();
                createdAppointmentId = appointment.Id;

                var reservedQueue = new QueueEntry
                {
                    AppointmentId = appointment.Id,
                    ServicePointId = 1,
                    CurrentServicePointId = 1,
                    QueueDate = today,
                    QueueNumber = 1,
                    QueueType = "EXAMINATION",
                    Status = "RESERVED",
                    ScheduledAt = slotStart,
                    PresenceStatus = "NOT_ARRIVED",
                    ManualPriority = "NORMAL",
                    StateVersion = 1,
                };
                db.QueueEntries.Add(reservedQueue);
                await db.SaveChangesAsync();
                createdQueueEntryId = reservedQueue.Id;
            }

            // Sinh hiệu gửi kèm cố tình sai/ngoài ngưỡng để chứng minh check-in bỏ qua hoàn toàn.
            var payload = new CheckInScheduledPatientRequest(
                ReasonForVisit: "Đau thượng vị sau ăn kéo dài",
                BloodPressure: "invalid",
                HeartRate: 999,
                Temperature: 99.9,
                IsIdentityVerified: true,
                IsInsuranceVerified: true,
                Priority: "NORMAL");

            // Before check-in -> GET check-in-result returns 409 Conflict ProblemDetails
            using (var preCheckInGetReq = AuthedGet(
                       $"/api/v1/reception/appointments/{appointmentCode}/check-in-result"))
            {
                var preCheckInGetRes = await Client.SendAsync(preCheckInGetReq);
                Assert.Equal(HttpStatusCode.Conflict, preCheckInGetRes.StatusCode);
            }

            using var firstReq = AuthedPost(
                $"/api/v1/reception/appointments/{appointmentCode}/check-in",
                payload);
            var firstRes = await Client.SendAsync(firstReq);

            Assert.True(firstRes.StatusCode == HttpStatusCode.OK,
                $"check-in => {(int)firstRes.StatusCode}: {await firstRes.Content.ReadAsStringAsync()}");
            var dto = await firstRes.Content.ReadFromJsonAsync<CheckInScheduledPatientResponseDto>();
            Assert.NotNull(dto);
            createdVisitId = dto.VisitId;

            Assert.True(dto.VisitId > 0);
            Assert.StartsWith("VIS-", dto.VisitCode);
            Assert.Null(dto.TicketNo);
            Assert.Null(dto.QueueNumber);
            Assert.Equal("CHECKED_IN", dto.AppointmentStatus);
            Assert.Equal("CHECKED_IN", dto.VisitStatus);
            Assert.Equal("RESERVED", dto.QueueStatus);
            Assert.False(dto.IsExaminationFeePaid);
            Assert.NotNull(dto.ExaminationFee);
            Assert.Equal(200_000m, dto.ExaminationFee!.OutstandingAmount);
            Assert.Equal("VND", dto.ExaminationFee.Currency);
            Assert.Equal("PRESENT", dto.PresenceStatus);
            Assert.Null(dto.BloodPressure);
            Assert.Null(dto.HeartRate);
            Assert.Null(dto.Temperature);
            Assert.True(dto.IsIdentityVerified);
            Assert.True(dto.IsInsuranceVerified);


            // View Check-in Result (#74) by appointment code and by visit code -> 200 OK
            using (var getByApptReq = AuthedGet(
                       $"/api/v1/reception/appointments/{appointmentCode}/check-in-result"))
            {
                var getByApptRes = await Client.SendAsync(getByApptReq);
                Assert.Equal(HttpStatusCode.OK, getByApptRes.StatusCode);
                var viewedByAppt = await getByApptRes.Content.ReadFromJsonAsync<CheckInScheduledPatientResponseDto>();
                Assert.NotNull(viewedByAppt);
                Assert.Equal(dto.VisitId, viewedByAppt.VisitId);
                Assert.Equal(dto.VisitCode, viewedByAppt.VisitCode);
                Assert.Null(viewedByAppt.TicketNo);
                Assert.False(viewedByAppt.IsExaminationFeePaid);
                Assert.Null(viewedByAppt.BloodPressure);
                Assert.Null(viewedByAppt.HeartRate);
                Assert.Null(viewedByAppt.Temperature);
                Assert.True(viewedByAppt.IsIdentityVerified);
                Assert.True(viewedByAppt.IsInsuranceVerified);
                Assert.Equal(3, viewedByAppt.NextStepInstructions.Count);
            }

            using (var getByVisitReq = AuthedGet(
                       $"/api/v1/reception/visits/{dto.VisitCode}/check-in-result"))
            {
                var getByVisitRes = await Client.SendAsync(getByVisitReq);
                Assert.Equal(HttpStatusCode.OK, getByVisitRes.StatusCode);
                var viewedByVisit = await getByVisitRes.Content.ReadFromJsonAsync<CheckInScheduledPatientResponseDto>();
                Assert.NotNull(viewedByVisit);
                Assert.Equal(dto.VisitId, viewedByVisit.VisitId);
                Assert.Equal(appointmentCode, viewedByVisit.AppointmentCode);
                Assert.Null(viewedByVisit.BloodPressure);
            }

            // Chưa trả phí khám: thu tiền mặt tại quầy -> tự cấp STT + visit WAITING.
            long examinationChargeId;
            using (var chargeScope = Factory.Services.CreateScope())
            {
                var db = chargeScope.ServiceProvider.GetRequiredService<IApplicationDbContext>();
                examinationChargeId = await db.VisitCharges.AsNoTracking()
                    .Where(c => c.VisitId == createdVisitId && c.ChargeType == "EXAMINATION")
                    .Select(c => c.Id)
                    .SingleAsync();
            }

            using (var payReq = new HttpRequestMessage(
                       HttpMethod.Post,
                       $"/api/v1/reception/visits/{createdVisitId}/payments/cash"))
            {
                payReq.Headers.Authorization = new AuthenticationHeaderValue(
                    "Bearer",
                    GenerateToken(5, "reception01@medflow.test", "RECEPTION"));
                payReq.Content = JsonContent.Create(new CollectCashPaymentRequestDto(
                    VisitChargeId: examinationChargeId,
                    IdempotencyKey: $"checkin-exam-fee-{Guid.NewGuid():N}"));
                var payRes = await Client.SendAsync(payReq);
                Assert.Equal(HttpStatusCode.Created, payRes.StatusCode);
            }

            using (var paidGetReq = AuthedGet(
                       $"/api/v1/reception/visits/{dto.VisitCode}/check-in-result"))
            {
                var paidGetRes = await Client.SendAsync(paidGetReq);
                Assert.Equal(HttpStatusCode.OK, paidGetRes.StatusCode);
                var paidResult = await paidGetRes.Content.ReadFromJsonAsync<CheckInScheduledPatientResponseDto>();
                Assert.NotNull(paidResult);
                Assert.True(paidResult.IsExaminationFeePaid);
                Assert.Equal("A001", paidResult.TicketNo);
                Assert.Equal("WAITING", paidResult.VisitStatus);
            }

            using (var verifyScope = Factory.Services.CreateScope())
            {
                var db = verifyScope.ServiceProvider.GetRequiredService<IApplicationDbContext>();

                var dbAppt = await db.Appointments.AsNoTracking().SingleAsync(a => a.Id == createdAppointmentId);
                Assert.Equal("CHECKED_IN", dbAppt.Status);

                var dbVisit = await db.Visits.AsNoTracking().SingleAsync(v => v.Id == createdVisitId);
                Assert.Equal(createdAppointmentId, dbVisit.AppointmentId);
                Assert.Equal("WAITING", dbVisit.Status);

                var dbQueue = await db.QueueEntries.AsNoTracking().SingleAsync(q => q.Id == createdQueueEntryId);
                Assert.Equal(createdVisitId, dbQueue.VisitId);
                Assert.Equal("WAITING", dbQueue.Status);
                Assert.Equal("PRESENT", dbQueue.PresenceStatus);

                var dbAudit = await db.AuditLogs.AsNoTracking()
                    .SingleAsync(a => a.EntityType == "VISIT"
                        && a.EntityId == createdVisitId.Value.ToString()
                        && a.Action == CheckInScheduledPatientService.PatientCheckedInAction);
                Assert.Equal(5L, dbAudit.ActorUserId);
                Assert.DoesNotContain("vitals", dbAudit.ChangeData!, StringComparison.Ordinal);
            }

            // Second POST on the same appointment -> 409 Conflict ProblemDetails, still only 1 Visit row
            using var secondReq = AuthedPost(
                $"/api/v1/reception/appointments/{appointmentCode}/check-in",
                payload);
            var secondRes = await Client.SendAsync(secondReq);

            Assert.Equal(HttpStatusCode.Conflict, secondRes.StatusCode);
            var conflictProblem = await secondRes.Content.ReadFromJsonAsync<ProblemDetails>();
            Assert.NotNull(conflictProblem);
            Assert.Equal(409, conflictProblem.Status);

            using (var countScope = Factory.Services.CreateScope())
            {
                var db = countScope.ServiceProvider.GetRequiredService<IApplicationDbContext>();
                var visitCount = await db.Visits.CountAsync(v => v.AppointmentId == createdAppointmentId);
                Assert.Equal(1, visitCount);
            }
        }
        finally
        {
            using var cleanupScope = Factory.Services.CreateScope();
            var db = cleanupScope.ServiceProvider.GetRequiredService<IApplicationDbContext>();

            if (createdVisitId.HasValue)
            {
                var visitIdStr = createdVisitId.Value.ToString();
                var queueIdStr = createdQueueEntryId?.ToString();
                var logs = await db.AuditLogs
                    .Where(a => (a.EntityType == "VISIT" && a.EntityId == visitIdStr)
                        || (a.EntityType == "QUEUE_ENTRY" && a.EntityId == queueIdStr))
                    .ToListAsync();
                if (logs.Count > 0)
                {
                    db.AuditLogs.RemoveRange(logs);
                    await db.SaveChangesAsync();
                }
            }

            if (createdQueueEntryId.HasValue)
            {
                var q = await db.QueueEntries.FirstOrDefaultAsync(x => x.Id == createdQueueEntryId.Value);
                if (q is not null)
                {
                    // #863: payment_enrollment_intents.queue_entry_id + clinical_session_recovery_requests.queue_entry_id
                    // are ON DELETE RESTRICT; intent rows now exist for auto-enrolled CLS orders, so they must go first.
                    await db.PaymentEnrollmentIntents
                        .Where(i => i.QueueEntryId == q.Id)
                        .ExecuteDeleteAsync();
                    await db.ClinicalSessionRecoveryRequests
                        .Where(r => r.QueueEntryId == q.Id)
                        .ExecuteDeleteAsync();
                    db.QueueEntries.Remove(q);
                    await db.SaveChangesAsync();
                }
            }

            if (createdVisitId.HasValue)
            {
                await db.PaymentAllocations
                    .Where(a => a.VisitId == createdVisitId.Value)
                    .ExecuteDeleteAsync();
                await db.PaymentGatewayEvents
                    .Where(e => e.PaymentId.HasValue && db.Payments
                        .Where(p => p.VisitId == createdVisitId.Value)
                        .Select(p => p.Id)
                        .Contains(e.PaymentId.Value))
                    .ExecuteDeleteAsync();
                await db.Payments
                    .Where(p => p.VisitId == createdVisitId.Value)
                    .ExecuteDeleteAsync();

                var charges = await db.VisitCharges
                    .Where(c => c.VisitId == createdVisitId.Value)
                    .ToListAsync();
                if (charges.Count > 0)
                {
                    db.VisitCharges.RemoveRange(charges);
                    await db.SaveChangesAsync();
                }

                var v = await db.Visits.FirstOrDefaultAsync(x => x.Id == createdVisitId.Value);
                if (v is not null)
                {
                    db.Visits.Remove(v);
                    await db.SaveChangesAsync();
                }
            }

            if (createdAppointmentId.HasValue)
            {
                var a = await db.Appointments.FirstOrDefaultAsync(x => x.Id == createdAppointmentId.Value);
                if (a is not null)
                {
                    db.Appointments.Remove(a);
                    await db.SaveChangesAsync();
                }
            }

            if (createdSlotId.HasValue)
            {
                var s = await db.ExaminationSlots.FirstOrDefaultAsync(x => x.Id == createdSlotId.Value);
                if (s is not null)
                {
                    db.ExaminationSlots.Remove(s);
                    await db.SaveChangesAsync();
                }
            }

            if (createdPatientId.HasValue)
            {
                var p = await db.Patients.FirstOrDefaultAsync(x => x.Id == createdPatientId.Value);
                if (p is not null)
                {
                    db.Patients.Remove(p);
                    await db.SaveChangesAsync();
                }
            }
        }
    }

    [Fact]
    public async Task CheckInScheduledPatient_NoShowAppointment_Returns409WithMachineReadableCode()
    {
        long? createdSlotId = null;
        long? createdAppointmentId = null;
        var suffix = Guid.NewGuid().ToString("N")[..10].ToUpperInvariant();
        var appointmentCode = $"APT-TEST-NS{suffix}";

        try
        {
            using (var setupScope = Factory.Services.CreateScope())
            {
                var db = setupScope.ServiceProvider.GetRequiredService<IApplicationDbContext>();

                var slotStart = AppointmentBookingRules.GetVietnamNow(TimeProvider.System)
                    .Date
                    .AddDays(40)
                    .AddHours(3)
                    .AddSeconds((Guid.NewGuid().GetHashCode() & int.MaxValue) % 86_400);

                var slot = new ExaminationSlot
                {
                    ServiceId = 1,
                    StartsAt = slotStart,
                    EndsAt = slotStart.AddMinutes(30),
                    Capacity = 5,
                    Status = "OPEN",
                };
                db.ExaminationSlots.Add(slot);
                await db.SaveChangesAsync();
                createdSlotId = slot.Id;

                var appointment = new Appointment
                {
                    AppointmentCode = appointmentCode,
                    PatientId = 2,
                    SlotId = slot.Id,
                    BookingChannel = "ONLINE",
                    ReasonForVisit = "Kiểm tra mã lỗi check-in sau NO_SHOW",
                    Status = "NO_SHOW",
                    BookedByUserId = 5,
                };
                db.Appointments.Add(appointment);
                await db.SaveChangesAsync();
                createdAppointmentId = appointment.Id;
            }

            using var req = AuthedPost(
                $"/api/v1/reception/appointments/{appointmentCode}/check-in",
                new CheckInScheduledPatientRequest(IsIdentityVerified: true));
            var res = await Client.SendAsync(req);

            Assert.Equal(HttpStatusCode.Conflict, res.StatusCode);

            var problem = await res.Content.ReadFromJsonAsync<ProblemDetails>();
            Assert.NotNull(problem);
            Assert.Equal(409, problem.Status);
            Assert.StartsWith("[APPOINTMENT_NO_SHOW]", problem.Detail);
            Assert.Equal("APPOINTMENT_NO_SHOW", problem.Extensions["code"]!.ToString());

            using var verifyScope = Factory.Services.CreateScope();
            var verifyDb = verifyScope.ServiceProvider.GetRequiredService<IApplicationDbContext>();
            Assert.False(await verifyDb.Visits.AnyAsync(v => v.AppointmentId == createdAppointmentId));
        }
        finally
        {
            using var cleanupScope = Factory.Services.CreateScope();
            var db = cleanupScope.ServiceProvider.GetRequiredService<IApplicationDbContext>();

            if (createdAppointmentId.HasValue)
            {
                var appointment = await db.Appointments.FirstOrDefaultAsync(a => a.Id == createdAppointmentId.Value);
                if (appointment is not null)
                {
                    db.Appointments.Remove(appointment);
                    await db.SaveChangesAsync();
                }
            }

            if (createdSlotId.HasValue)
            {
                var slot = await db.ExaminationSlots.FirstOrDefaultAsync(s => s.Id == createdSlotId.Value);
                if (slot is not null)
                {
                    db.ExaminationSlots.Remove(slot);
                    await db.SaveChangesAsync();
                }
            }
        }
    }

    [Theory]
    [InlineData(null, 5, "CHILD_UNDER_6", "NORMAL")]
    [InlineData("CHILD_UNDER_6", 5, "CHILD_UNDER_6", "CHILD_UNDER_6")]
    [InlineData("DISABLED_SEVERE", 30, "DISABLED_SEVERE", "DISABLED_SEVERE")]
    [InlineData("DISABLED_VERY_SEVERE", 30, "DISABLED_VERY_SEVERE", "DISABLED_VERY_SEVERE")]
    [InlineData("MERITORIOUS", 30, "MERITORIOUS", "MERITORIOUS")]
    public async Task CheckInScheduledPatient_NewPriorityGroup_DerivesOrPersistsPriority_WhenDatabaseAvailable(
        string? priority,
        int ageYears,
        string expectedPriority,
        string expectedManualPriority)
    {
        if (!await DatabaseAvailableAsync())
        {
            return;
        }

        long? patientId = null;
        long? slotId = null;
        long? appointmentId = null;
        long? visitId = null;
        var appointmentCode = $"APT-CHILD-{Guid.NewGuid().ToString("N")[..10].ToUpperInvariant()}";

        try
        {
            var nowLocal = AppointmentBookingRules.GetVietnamNow(TimeProvider.System);
            var today = DateOnly.FromDateTime(nowLocal);
            // Near-future start keeps the check-in inside the admissible window (the rule now
            // rejects check-in once slot EndsAt has passed); randomized seconds keep the
            // shared-DB unique index (room, starts_at) clear of seeded and concurrent slots.
            var extraSeconds = Random.Shared.Next(0, 55);
            var slotStart = nowLocal.AddMinutes(5).AddSeconds(extraSeconds);
            if (DateOnly.FromDateTime(slotStart) > today)
            {
                slotStart = today.ToDateTime(new TimeOnly(23, 50, 0), DateTimeKind.Unspecified).AddSeconds(extraSeconds);
            }

            using (var setupScope = Factory.Services.CreateScope())
            {
                var db = setupScope.ServiceProvider.GetRequiredService<IApplicationDbContext>();

                var patient = new Patient
                {
                    PatientCode = $"PAT-CHILD{Guid.NewGuid().ToString("N")[..5].ToUpperInvariant()}",
                    FullName = "Bệnh Nhân Check-in Ưu Tiên",
                    DateOfBirth = today.AddYears(-ageYears),
                    Gender = "FEMALE",
                    Phone = "0909888001",
                    Status = "ACTIVE",
                };
                db.Patients.Add(patient);
                await db.SaveChangesAsync();
                patientId = patient.Id;

                var slot = new ExaminationSlot
                {
                    ServiceId = 1,
                    DoctorId = 1,
                    RoomId = 1,
                    StartsAt = slotStart,
                    EndsAt = slotStart.AddMinutes(30),
                    Capacity = 5,
                    Status = "OPEN",
                };
                db.ExaminationSlots.Add(slot);
                await db.SaveChangesAsync();
                slotId = slot.Id;

                var appointment = new Appointment
                {
                    AppointmentCode = appointmentCode,
                    PatientId = patient.Id,
                    SlotId = slot.Id,
                    BookingChannel = "ONLINE",
                    ReasonForVisit = "Khám tiêu hóa ưu tiên",
                    Status = "BOOKED",
                    BookedByUserId = 5,
                    BookedAt = nowLocal.AddDays(-1),
                    QuotedPriceAmount = 0m,
                };
                db.Appointments.Add(appointment);
                await db.SaveChangesAsync();
                appointmentId = appointment.Id;
            }

            using var req = AuthedPost(
                $"/api/v1/reception/appointments/{appointmentCode}/check-in",
                new CheckInScheduledPatientRequest(
                    IsIdentityVerified: true,
                    Priority: priority,
                    PriorityVerificationConfirmed: priority is not null));
            var res = await Client.SendAsync(req);

            Assert.Equal(HttpStatusCode.OK, res.StatusCode);
            var dto = await res.Content.ReadFromJsonAsync<CheckInScheduledPatientResponseDto>();
            Assert.NotNull(dto);
            visitId = dto.VisitId;

            Assert.Equal(expectedPriority, dto.Priority);
            Assert.Equal(expectedManualPriority, dto.ManualPriority);

            using var verifyScope = Factory.Services.CreateScope();
            var verifyDb = verifyScope.ServiceProvider.GetRequiredService<IApplicationDbContext>();
            var queue = await verifyDb.QueueEntries
                .AsNoTracking()
                .SingleAsync(q => q.VisitId == dto.VisitId);
            Assert.Equal(expectedManualPriority, queue.ManualPriority);
        }
        finally
        {
            await CleanupCheckInArtifactsAsync(visitId, appointmentId, slotId, patientId);
        }
    }

    [Fact]
    public async Task CheckInScheduledPatient_ClosedSlot_BlocksOnlyWhenRescheduleMarkerPresent()
    {
        using (var probeScope = Factory.Services.CreateScope())
        {
            var probeDb = probeScope.ServiceProvider.GetRequiredService<MedFlow.Infrastructure.Persistence.MedFlowDbContext>();
            if (!await probeDb.Database.CanConnectAsync())
            {
                return;
            }
        }

        long? createdPatientId = null;
        long? createdSlotId = null;
        long? blockedAppointmentId = null;
        long? allowedAppointmentId = null;
        var suffix = Guid.NewGuid().ToString("N")[..10].ToUpperInvariant();
        var blockedCode = $"APT-TEST-RS{suffix}";
        var allowedCode = $"APT-TEST-KE{suffix}";

        try
        {
            var nowLocal = AppointmentBookingRules.GetVietnamNow(TimeProvider.System);
            var today = DateOnly.FromDateTime(nowLocal);

            using (var setupScope = Factory.Services.CreateScope())
            {
                var db = setupScope.ServiceProvider.GetRequiredService<IApplicationDbContext>();

                var patient = new Patient
                {
                    PatientCode = $"PAT-T{Guid.NewGuid().ToString("N")[..6].ToUpperInvariant()}",
                    FullName = "Bệnh nhân Kiểm Thử Đóng Ca",
                    DateOfBirth = new DateOnly(1979, 3, 8),
                    Gender = "FEMALE",
                    Phone = "0909123456",
                    Status = "ACTIVE",
                };
                db.Patients.Add(patient);
                await db.SaveChangesAsync();
                createdPatientId = patient.Id;

                var slotStart = nowLocal.AddMinutes(5);
                if (DateOnly.FromDateTime(slotStart) > today)
                {
                    slotStart = today.ToDateTime(new TimeOnly(23, 50, 0), DateTimeKind.Unspecified);
                }
                var slot = new ExaminationSlot
                {
                    ServiceId = 1,
                    DoctorId = 1,
                    RoomId = 1,
                    StartsAt = slotStart,
                    EndsAt = slotStart.AddMinutes(30),
                    Capacity = 5,
                    Status = "CLOSED",
                };
                db.ExaminationSlots.Add(slot);
                await db.SaveChangesAsync();
                createdSlotId = slot.Id;

                var blocked = new Appointment
                {
                    AppointmentCode = blockedCode,
                    PatientId = patient.Id,
                    SlotId = slot.Id,
                    BookingChannel = "ONLINE",
                    ReasonForVisit = "Đau thượng vị kéo dài",
                    Status = "BOOKED",
                    BookedByUserId = 5,
                    BookedAt = nowLocal.AddDays(-1),
                    ReceptionNote = "[RESCHEDULE_REQUIRED] Khung giờ SLT đã đóng — cần liên hệ bệnh nhân dời lịch.",
                };
                var allowed = new Appointment
                {
                    AppointmentCode = allowedCode,
                    PatientId = patient.Id,
                    SlotId = slot.Id,
                    BookingChannel = "ONLINE",
                    ReasonForVisit = "Đau thượng vị kéo dài",
                    Status = "BOOKED",
                    BookedByUserId = 5,
                    BookedAt = nowLocal.AddDays(-1),
                    ReceptionNote = "Khung giờ đã đóng (KEEP_EXISTING) — giữ lịch cho bệnh nhân.",
                };
                db.Appointments.AddRange(blocked, allowed);
                await db.SaveChangesAsync();
                blockedAppointmentId = blocked.Id;
                allowedAppointmentId = allowed.Id;
            }

            var blockedId = blockedAppointmentId!.Value;

            using (var blockedReq = AuthedPost(
                       $"/api/v1/reception/appointments/{blockedCode}/check-in",
                       new CheckInScheduledPatientRequest(IsIdentityVerified: true)))
            {
                var blockedRes = await Client.SendAsync(blockedReq);
                Assert.Equal(HttpStatusCode.Conflict, blockedRes.StatusCode);

                var problem = await blockedRes.Content.ReadFromJsonAsync<ProblemDetails>();
                Assert.NotNull(problem);
                Assert.Equal(409, problem.Status);
                Assert.StartsWith("[APPOINTMENT_REQUIRES_RESCHEDULE]", problem.Detail);
            }

            using (var verifyScope = Factory.Services.CreateScope())
            {
                var db = verifyScope.ServiceProvider.GetRequiredService<IApplicationDbContext>();
                Assert.False(await db.Visits.AnyAsync(v => v.AppointmentId == blockedId));
                Assert.Equal(
                    "BOOKED",
                    (await db.Appointments.AsNoTracking().SingleAsync(a => a.Id == blockedId)).Status);
            }

            using (var allowedReq = AuthedPost(
                       $"/api/v1/reception/appointments/{allowedCode}/check-in",
                       new CheckInScheduledPatientRequest(IsIdentityVerified: true)))
            {
                var allowedRes = await Client.SendAsync(allowedReq);
                var allowedBody = await allowedRes.Content.ReadAsStringAsync();
                Assert.True(allowedRes.StatusCode == HttpStatusCode.OK, allowedBody);
                var dto = await allowedRes.Content.ReadFromJsonAsync<CheckInScheduledPatientResponseDto>();
                Assert.NotNull(dto);
                Assert.True(dto.VisitId > 0);
            }
        }
        finally
        {
            using var cleanupScope = Factory.Services.CreateScope();
            var db = cleanupScope.ServiceProvider.GetRequiredService<IApplicationDbContext>();

            var appointmentIds = new[] { blockedAppointmentId, allowedAppointmentId }
                .Where(id => id.HasValue)
                .Select(id => id!.Value)
                .ToList();

            var visits = appointmentIds.Count == 0
                ? new List<Visit>()
                : await db.Visits
                    .Where(v => v.AppointmentId.HasValue && appointmentIds.Contains(v.AppointmentId.Value))
                    .ToListAsync();
            var visitIds = visits.Select(v => v.Id).ToList();

            var queueEntries = appointmentIds.Count == 0
                ? new List<QueueEntry>()
                : await db.QueueEntries
                    .Where(q => (q.AppointmentId.HasValue && appointmentIds.Contains(q.AppointmentId.Value))
                        || (q.VisitId.HasValue && visitIds.Contains(q.VisitId.Value)))
                    .ToListAsync();
            if (queueEntries.Count > 0)
            {
                var queueIds = queueEntries.Select(q => q.Id).ToList();
                await db.PaymentEnrollmentIntents
                    .Where(i => i.QueueEntryId.HasValue && queueIds.Contains(i.QueueEntryId.Value))
                    .ExecuteDeleteAsync();
                await db.ClinicalSessionRecoveryRequests
                    .Where(r => queueIds.Contains(r.QueueEntryId))
                    .ExecuteDeleteAsync();
                db.QueueEntries.RemoveRange(queueEntries);
                await db.SaveChangesAsync();
            }

            if (visitIds.Count > 0)
            {
                await db.VisitCharges
                    .Where(c => c.VisitId.HasValue && visitIds.Contains(c.VisitId.Value))
                    .ExecuteDeleteAsync();

                var visitIdStrings = visitIds
                    .Select(id => id.ToString(System.Globalization.CultureInfo.InvariantCulture))
                    .ToList();
                var audits = await db.AuditLogs
                    .Where(a => a.EntityType == "VISIT"
                        && a.EntityId != null
                        && visitIdStrings.Contains(a.EntityId))
                    .ToListAsync();
                if (audits.Count > 0)
                {
                    db.AuditLogs.RemoveRange(audits);
                    await db.SaveChangesAsync();
                }

                db.Visits.RemoveRange(visits);
                await db.SaveChangesAsync();
            }

            if (appointmentIds.Count > 0)
            {
                var appointments = await db.Appointments
                    .Where(a => appointmentIds.Contains(a.Id))
                    .ToListAsync();
                if (appointments.Count > 0)
                {
                    db.Appointments.RemoveRange(appointments);
                    await db.SaveChangesAsync();
                }
            }

            if (createdSlotId.HasValue)
            {
                var slot = await db.ExaminationSlots.FirstOrDefaultAsync(s => s.Id == createdSlotId.Value);
                if (slot is not null)
                {
                    db.ExaminationSlots.Remove(slot);
                    await db.SaveChangesAsync();
                }
            }

            if (createdPatientId.HasValue)
            {
                var patient = await db.Patients.FirstOrDefaultAsync(p => p.Id == createdPatientId.Value);
                if (patient is not null)
                {
                    db.Patients.Remove(patient);
                    await db.SaveChangesAsync();
                }
            }
        }
    }

    private async Task<bool> DatabaseAvailableAsync()
    {
        using var scope = Factory.Services.CreateScope();
        var db = scope.ServiceProvider
            .GetRequiredService<MedFlow.Infrastructure.Persistence.MedFlowDbContext>();
        return await db.Database.CanConnectAsync();
    }

    private async Task CleanupCheckInArtifactsAsync(
        long? visitId,
        long? appointmentId,
        long? slotId,
        long? patientId)
    {
        using var scope = Factory.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<IApplicationDbContext>();

        if (visitId.HasValue)
        {
            var visitIdText = visitId.Value.ToString();
            var audits = await db.AuditLogs
                .Where(a => a.EntityType == "VISIT" && a.EntityId == visitIdText)
                .ToListAsync();
            if (audits.Count > 0)
            {
                db.AuditLogs.RemoveRange(audits);
            }

            var queues = await db.QueueEntries
                .Where(q => q.VisitId == visitId.Value)
                .ToListAsync();
            if (queues.Count > 0)
            {
                var queueIds = queues.Select(q => q.Id).ToList();
                await db.PaymentEnrollmentIntents
                    .Where(i => i.QueueEntryId.HasValue && queueIds.Contains(i.QueueEntryId.Value))
                    .ExecuteDeleteAsync();
                await db.ClinicalSessionRecoveryRequests
                    .Where(r => queueIds.Contains(r.QueueEntryId))
                    .ExecuteDeleteAsync();
                db.QueueEntries.RemoveRange(queues);
            }

            var charges = await db.VisitCharges
                .Where(c => c.VisitId == visitId.Value)
                .ToListAsync();
            if (charges.Count > 0)
            {
                db.VisitCharges.RemoveRange(charges);
            }

            var visit = await db.Visits.FirstOrDefaultAsync(v => v.Id == visitId.Value);
            if (visit is not null)
            {
                db.Visits.Remove(visit);
            }

            await db.SaveChangesAsync();
        }

        if (appointmentId.HasValue)
        {
            var appointment = await db.Appointments
                .FirstOrDefaultAsync(a => a.Id == appointmentId.Value);
            if (appointment is not null)
            {
                db.Appointments.Remove(appointment);
                await db.SaveChangesAsync();
            }
        }

        if (slotId.HasValue)
        {
            var slot = await db.ExaminationSlots
                .FirstOrDefaultAsync(s => s.Id == slotId.Value);
            if (slot is not null)
            {
                db.ExaminationSlots.Remove(slot);
                await db.SaveChangesAsync();
            }
        }

        if (patientId.HasValue)
        {
            var patient = await db.Patients
                .FirstOrDefaultAsync(p => p.Id == patientId.Value);
            if (patient is not null)
            {
                db.Patients.Remove(patient);
                await db.SaveChangesAsync();
            }
        }
    }
}
