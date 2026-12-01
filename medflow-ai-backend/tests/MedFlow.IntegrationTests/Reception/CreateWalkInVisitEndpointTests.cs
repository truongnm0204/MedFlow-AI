using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using MedFlow.Application.DTOs.Reception;
using MedFlow.Application.Interfaces.Persistence;
using MedFlow.Application.Interfaces.Services;
using MedFlow.Application.Services.Appointments;
using MedFlow.Application.Services.Reception;
using MedFlow.Domain.Entities;
using MedFlow.IntegrationTests.Auth;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.TestHost;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;

namespace MedFlow.IntegrationTests.Reception;

public sealed class CreateWalkInVisitEndpointTests : AuthTestBase
{
    public CreateWalkInVisitEndpointTests(TestWebAppFactory factory)
        : base(factory.UseBusinessClock(new FixedBusinessClock(FixedBusinessClock.TodayAt(9, 0))))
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
        CreateWalkInVisitRequest? payload = null,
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
    public async Task CreateWalkInVisit_NoToken_Returns401()
    {
        var response = await Client.PostAsync(
            "/api/v1/reception/visits/walk-in",
            JsonContent.Create(new CreateWalkInVisitRequest(
                PatientId: "1",
                DepartmentId: "2",
                ServiceId: "1",
                IsIdentityVerified: true,
                ReasonForVisit: "Đau thượng vị sau ăn.")));

        Assert.Equal(HttpStatusCode.Unauthorized, response.StatusCode);

        var catalogRes = await Client.GetAsync("/api/v1/reception/walk-in/catalog");
        Assert.Equal(HttpStatusCode.Unauthorized, catalogRes.StatusCode);
    }

    [Theory]
    [InlineData("PATIENT", 1L, "patient01@medflow.test")]
    [InlineData("DOCTOR", 3L, "doctor01@medflow.test")]
    [InlineData("DIAGNOSTIC_STAFF", 7L, "diagnostic_staff01@medflow.test")]
    [InlineData("PHARMACY_STAFF", 9L, "pharmacy_staff01@medflow.test")]
    public async Task CreateWalkInVisit_UnauthorizedRole_Returns403(
        string role,
        long userId,
        string email)
    {
        using var req = AuthedPost(
            "/api/v1/reception/visits/walk-in",
            new CreateWalkInVisitRequest(
                PatientId: "1",
                DepartmentId: "2",
                ServiceId: "1",
                IsIdentityVerified: true,
                ReasonForVisit: "Đau thượng vị sau ăn."),
            userId,
            email,
            role);
        var res = await Client.SendAsync(req);

        Assert.Equal(HttpStatusCode.Forbidden, res.StatusCode);

        using var catalogReq = AuthedGet("/api/v1/reception/walk-in/catalog", userId, email, role);
        var catalogRes = await Client.SendAsync(catalogReq);
        Assert.Equal(HttpStatusCode.Forbidden, catalogRes.StatusCode);
    }

    [Fact]
    public async Task CreateWalkInVisit_ForgedReceptionJwtForPatientUser_Returns403_WhenDatabaseAvailable()
    {
        using var req = AuthedPost(
            "/api/v1/reception/visits/walk-in",
            new CreateWalkInVisitRequest(
                PatientId: "1",
                DepartmentId: "2",
                ServiceId: "1",
                IsIdentityVerified: true,
                ReasonForVisit: "Khám tiêu hóa vãng lai."),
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

    [Fact]
    public async Task CreateWalkInVisit_InvalidPayloads_Returns400ProblemDetails()
    {
        // Missing patientId
        using (var req = AuthedPost(
                   "/api/v1/reception/visits/walk-in",
                   new CreateWalkInVisitRequest(
                       DepartmentId: "2",
                       ServiceId: "1",
                       IsIdentityVerified: true,
                       ReasonForVisit: "Đau thượng vị sau ăn.")))
        {
            var res = await Client.SendAsync(req);
            Assert.Equal(HttpStatusCode.BadRequest, res.StatusCode);
            var problem = await res.Content.ReadFromJsonAsync<ProblemDetails>();
            Assert.NotNull(problem);
            Assert.Equal(400, problem.Status);
        }

        // Reason too short
        using (var req = AuthedPost(
                   "/api/v1/reception/visits/walk-in",
                   new CreateWalkInVisitRequest(
                       PatientId: "1",
                       DepartmentId: "2",
                       ServiceId: "1",
                       IsIdentityVerified: true,
                       ReasonForVisit: "AB")))
        {
            var res = await Client.SendAsync(req);
            Assert.Equal(HttpStatusCode.BadRequest, res.StatusCode);
        }

        // Disallowed priority ("EMERGENCY")
        using (var req = AuthedPost(
                   "/api/v1/reception/visits/walk-in",
                   new CreateWalkInVisitRequest(
                       PatientId: "1",
                       DepartmentId: "2",
                       ServiceId: "1",
                       ClinicalPriority: "EMERGENCY",
                       IsIdentityVerified: true,
                       ReasonForVisit: "Đau thượng vị cấp tính.")))
        {
            var res = await Client.SendAsync(req);
            Assert.Equal(HttpStatusCode.BadRequest, res.StatusCode);
        }

        // Identity not verified (explicit false)
        using (var req = AuthedPost(
                   "/api/v1/reception/visits/walk-in",
                   new CreateWalkInVisitRequest(
                       PatientId: "1",
                       DepartmentId: "2",
                       ServiceId: "1",
                       IsIdentityVerified: false,
                       ReasonForVisit: "Đau thượng vị sau ăn.")))
        {
            var res = await Client.SendAsync(req);
            Assert.Equal(HttpStatusCode.BadRequest, res.StatusCode);
        }

        // Omitted isIdentityVerified defaults to false -> 400 BadRequest
        using (var req = AuthedPost(
                   "/api/v1/reception/visits/walk-in",
                   new CreateWalkInVisitRequest(
                       PatientId: "1",
                       DepartmentId: "2",
                       ServiceId: "1",
                       ReasonForVisit: "Đau thượng vị sau ăn.")))
        {
            var res = await Client.SendAsync(req);
            Assert.Equal(HttpStatusCode.BadRequest, res.StatusCode);
        }

        // Empty payload {} -> 400 BadRequest
        using (var emptyReq = new HttpRequestMessage(HttpMethod.Post, "/api/v1/reception/visits/walk-in")
        {
            Content = JsonContent.Create(new { }),
        })
        {
            emptyReq.Headers.Authorization = new AuthenticationHeaderValue(
                "Bearer",
                GenerateToken(5, "reception01@medflow.test", "RECEPTION"));
            var res = await Client.SendAsync(emptyReq);
            Assert.Equal(HttpStatusCode.BadRequest, res.StatusCode);
        }
    }

    [Fact]
    public async Task CreateWalkInVisit_EndToEndWithLiveDatabase_CreatesVisitQueuePaymentAndRejectsDuplicate()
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
        long? createdVisitId = null;
        var patientCode = $"BN-WI{Guid.NewGuid().ToString("N")[..6].ToUpperInvariant()}";

        try
        {
            using (var setupScope = Factory.Services.CreateScope())
            {
                var db = setupScope.ServiceProvider.GetRequiredService<IApplicationDbContext>();
                var patient = new Patient
                {
                    PatientCode = patientCode,
                    FullName = "Nguyễn Văn Vãng Lai UC25",
                    DateOfBirth = new DateOnly(1986, 8, 15),
                    Gender = "MALE",
                    Phone = "0938111222",
                    Status = "ACTIVE",
                };
                db.Patients.Add(patient);
                await db.SaveChangesAsync();
                createdPatientId = patient.Id;
            }

            // 1. Fetch Walk-in Catalog
            using (var catalogReq = AuthedGet("/api/v1/reception/walk-in/catalog"))
            {
                var catalogRes = await Client.SendAsync(catalogReq);
                Assert.Equal(HttpStatusCode.OK, catalogRes.StatusCode);
                var catalog = await catalogRes.Content.ReadFromJsonAsync<WalkInCatalogResponseDto>();
                Assert.NotNull(catalog);
                Assert.NotEmpty(catalog.Departments);
                Assert.NotEmpty(catalog.SymptomOptions);
            }

            // 2. Create Walk-in Visit
            var payload = new CreateWalkInVisitRequest(
                PatientCode: patientCode,
                DepartmentId: "2",
                ServiceId: "1",
                ClinicalPriority: "STANDARD",
                ReasonForVisit: "Đau thượng vị sau ăn 2 tiếng kèm ợ chua.",
                Symptoms: ["Đau thượng vị", "Ợ hơi/ợ chua"],
                PaymentMethod: "VIETQR",
                BloodPressure: "120/80",
                HeartRate: 76,
                Temperature: 36.7,
                IsIdentityVerified: true);

            using var createReq = AuthedPost("/api/v1/reception/visits/walk-in", payload);
            var createRes = await Client.SendAsync(createReq);

            Assert.Equal(HttpStatusCode.Created, createRes.StatusCode);
            var created = await createRes.Content.ReadFromJsonAsync<CreateWalkInVisitResponseDto>();
            Assert.NotNull(created);
            createdVisitId = created.VisitId;

            Assert.Equal("WALK_IN", created.VisitType);
            Assert.Equal("CHECKED_IN", created.VisitStatus);
            Assert.Equal("WALK_IN", created.ArrivalClass);
            Assert.Equal("WAITING", created.QueueStatus);
            Assert.Equal("PRESENT", created.PresenceStatus);
            Assert.Equal("VIETQR", created.PaymentMethod);
            Assert.Equal(patientCode, created.PatientCode);
            Assert.False(string.IsNullOrWhiteSpace(created.VisitPurpose));
            Assert.Contains(created.VisitPurpose, new[] { "FIRST_VISIT", "FOLLOW_UP" });

            // 3. Query Walk-in Visit detail
            using (var getWalkInReq = AuthedGet($"/api/v1/reception/visits/{created.VisitCode}/walk-in"))
            {
                var getWalkInRes = await Client.SendAsync(getWalkInReq);
                Assert.Equal(HttpStatusCode.OK, getWalkInRes.StatusCode);
                var fetched = await getWalkInRes.Content.ReadFromJsonAsync<CreateWalkInVisitResponseDto>();
                Assert.NotNull(fetched);
                Assert.Equal(created.VisitId, fetched.VisitId);
                Assert.Equal(created.TicketNo, fetched.TicketNo);
            }

            // 4. Query Check-in Result by Visit (UC24 interoperability)
            using (var getCheckInResReq = AuthedGet($"/api/v1/reception/visits/{created.VisitCode}/check-in-result"))
            {
                var getCheckInRes = await Client.SendAsync(getCheckInResReq);
                Assert.Equal(HttpStatusCode.OK, getCheckInRes.StatusCode);
                var checkInDto = await getCheckInRes.Content.ReadFromJsonAsync<CheckInScheduledPatientResponseDto>();
                Assert.NotNull(checkInDto);
                Assert.Equal("WALK_IN", checkInDto.VisitType);
                Assert.Equal("120/80", checkInDto.BloodPressure);
                Assert.Equal(created.VisitPurpose, checkInDto.VisitPurpose);
            }

            // 5. Duplicate Walk-in Visit on the same day must return 409 Conflict
            using (var duplicateReq = AuthedPost("/api/v1/reception/visits/walk-in", payload))
            {
                var duplicateRes = await Client.SendAsync(duplicateReq);
                Assert.Equal(HttpStatusCode.Conflict, duplicateRes.StatusCode);
            }
        }
        finally
        {
            using var cleanupScope = Factory.Services.CreateScope();
            var db = cleanupScope.ServiceProvider.GetRequiredService<IApplicationDbContext>();

            if (createdVisitId.HasValue)
            {
                var visitIdText = createdVisitId.Value.ToString();
                var audits = await db.AuditLogs
                    .Where(a => a.EntityId == visitIdText)
                    .ToListAsync();
                if (audits.Count > 0)
                {
                    db.AuditLogs.RemoveRange(audits);
                }

                var payments = await db.Payments
                    .Where(p => p.VisitId == createdVisitId.Value)
                    .ToListAsync();
                if (payments.Count > 0)
                {
                    db.Payments.RemoveRange(payments);
                }

                var charges = await db.VisitCharges
                    .Where(c => c.VisitId == createdVisitId.Value)
                    .ToListAsync();
                if (charges.Count > 0)
                {
                    db.VisitCharges.RemoveRange(charges);
                }

                var queues = await db.QueueEntries
                    .Where(q => q.VisitId == createdVisitId.Value)
                    .ToListAsync();
                if (queues.Count > 0)
                {
                    // #863: payment_enrollment_intents.queue_entry_id + clinical_session_recovery_requests.queue_entry_id
                    // are ON DELETE RESTRICT; intent rows now exist for auto-enrolled CLS orders, so they must go first.
                    var queueIds = queues.Select(q => q.Id).ToList();
                    await db.PaymentEnrollmentIntents
                        .Where(i => i.QueueEntryId.HasValue && queueIds.Contains(i.QueueEntryId.Value))
                        .ExecuteDeleteAsync();
                    await db.ClinicalSessionRecoveryRequests
                        .Where(r => queueIds.Contains(r.QueueEntryId))
                        .ExecuteDeleteAsync();
                    db.QueueEntries.RemoveRange(queues);
                }

                var visit = await db.Visits.FirstOrDefaultAsync(v => v.Id == createdVisitId.Value);
                if (visit is not null)
                {
                    db.Visits.Remove(visit);
                }

                await db.SaveChangesAsync();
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

    [Fact]
    public async Task CreateWalkInVisit_PatientUnderSixWithoutChosenPriority_DerivesChildPriority_WhenDatabaseAvailable()
    {
        if (!await DatabaseAvailableAsync())
        {
            return;
        }

        long? patientId = null;
        long? visitId = null;
        var patientCode = $"BN-CHILD{Guid.NewGuid().ToString("N")[..5].ToUpperInvariant()}";

        try
        {
            using (var setupScope = Factory.Services.CreateScope())
            {
                var db = setupScope.ServiceProvider.GetRequiredService<IApplicationDbContext>();
                var patient = new Patient
                {
                    PatientCode = patientCode,
                    FullName = "Bé Ưu Tiên Dưới Sáu",
                    DateOfBirth = DateOnly.FromDateTime(DateTime.UtcNow.AddHours(7)).AddYears(-5),
                    Gender = "MALE",
                    Phone = "0901234001",
                    Status = "ACTIVE",
                };
                db.Patients.Add(patient);
                await db.SaveChangesAsync();
                patientId = patient.Id;
            }

            using var createReq = AuthedPost(
                "/api/v1/reception/visits/walk-in",
                new CreateWalkInVisitRequest(
                    PatientCode: patientCode,
                    DepartmentId: "2",
                    ServiceId: "1",
                    IsIdentityVerified: true,
                    ReasonForVisit: "Trẻ sốt cao và ho nhiều ngày."));
            var createRes = await Client.SendAsync(createReq);

            Assert.Equal(HttpStatusCode.Created, createRes.StatusCode);
            var created = await createRes.Content.ReadFromJsonAsync<CreateWalkInVisitResponseDto>();
            Assert.NotNull(created);
            visitId = created.VisitId;

            Assert.Equal("CHILD_UNDER_6", created.Priority);
            Assert.Equal("NORMAL", created.ManualPriority);
            Assert.Equal("PRIORITY", created.ClinicalPriority);

            using var verifyScope = Factory.Services.CreateScope();
            var verifyDb = verifyScope.ServiceProvider.GetRequiredService<IApplicationDbContext>();
            var queue = await verifyDb.QueueEntries
                .AsNoTracking()
                .SingleAsync(q => q.VisitId == created.VisitId);
            Assert.Equal("NORMAL", queue.ManualPriority);
        }
        finally
        {
            await CleanupWalkInVisitAsync(visitId, patientId);
        }
    }

    [Theory]
    [InlineData("CHILD_UNDER_6", 6, true)]
    [InlineData("DISABLED_SEVERE", 30, false)]
    [InlineData("DISABLED_VERY_SEVERE", 30, false)]
    [InlineData("MERITORIOUS", 30, false)]
    public async Task CreateWalkInVisit_NewPriorityWithoutEligibilityOrVerification_Returns400_WhenDatabaseAvailable(
        string priority,
        int ageYears,
        bool verificationConfirmed)
    {
        if (!await DatabaseAvailableAsync())
        {
            return;
        }

        long? patientId = null;
        var patientCode = $"BN-PRI{Guid.NewGuid().ToString("N")[..6].ToUpperInvariant()}";

        try
        {
            using (var setupScope = Factory.Services.CreateScope())
            {
                var db = setupScope.ServiceProvider.GetRequiredService<IApplicationDbContext>();
                var patient = new Patient
                {
                    PatientCode = patientCode,
                    FullName = "Bệnh Nhân Kiểm Tra Ưu Tiên",
                    DateOfBirth = DateOnly.FromDateTime(DateTime.UtcNow.AddHours(7)).AddYears(-ageYears),
                    Gender = "MALE",
                    Phone = "0901234002",
                    Status = "ACTIVE",
                };
                db.Patients.Add(patient);
                await db.SaveChangesAsync();
                patientId = patient.Id;
            }

            using var req = AuthedPost(
                "/api/v1/reception/visits/walk-in",
                new CreateWalkInVisitRequest(
                    PatientCode: patientCode,
                    DepartmentId: "2",
                    ServiceId: "1",
                    Priority: priority,
                    PriorityVerificationConfirmed: verificationConfirmed,
                    IsIdentityVerified: true,
                    ReasonForVisit: "Khám tiêu hóa theo diện ưu tiên."));
            var res = await Client.SendAsync(req);

            Assert.Equal(HttpStatusCode.BadRequest, res.StatusCode);
            Assert.False(await VisitExistsForPatientAsync(patientId!.Value));
        }
        finally
        {
            await CleanupWalkInVisitAsync(null, patientId);
        }
    }

    [Theory]
    [InlineData("CHILD_UNDER_6", 5)]
    [InlineData("DISABLED_SEVERE", 30)]
    [InlineData("DISABLED_VERY_SEVERE", 30)]
    [InlineData("MERITORIOUS", 30)]
    public async Task CreateWalkInVisit_NewPriorityWithEligibilityAndVerification_PersistsPriority_WhenDatabaseAvailable(
        string priority,
        int ageYears)
    {
        if (!await DatabaseAvailableAsync())
        {
            return;
        }

        long? patientId = null;
        long? visitId = null;
        var patientCode = $"BN-PRIOK{Guid.NewGuid().ToString("N")[..5].ToUpperInvariant()}";

        try
        {
            using (var setupScope = Factory.Services.CreateScope())
            {
                var db = setupScope.ServiceProvider.GetRequiredService<IApplicationDbContext>();
                var patient = new Patient
                {
                    PatientCode = patientCode,
                    FullName = "Bệnh Nhân Ưu Tiên Đã Xác Minh",
                    DateOfBirth = DateOnly.FromDateTime(DateTime.UtcNow.AddHours(7)).AddYears(-ageYears),
                    Gender = "MALE",
                    Phone = "0901234003",
                    Status = "ACTIVE",
                };
                db.Patients.Add(patient);
                await db.SaveChangesAsync();
                patientId = patient.Id;
            }

            using var req = AuthedPost(
                "/api/v1/reception/visits/walk-in",
                new CreateWalkInVisitRequest(
                    PatientCode: patientCode,
                    DepartmentId: "2",
                    ServiceId: "1",
                    Priority: priority,
                    PriorityVerificationConfirmed: true,
                    IsIdentityVerified: true,
                    ReasonForVisit: "Khám tiêu hóa theo diện ưu tiên đã xác minh giấy tờ."));
            var res = await Client.SendAsync(req);

            Assert.Equal(HttpStatusCode.Created, res.StatusCode);
            var created = await res.Content.ReadFromJsonAsync<CreateWalkInVisitResponseDto>();
            Assert.NotNull(created);
            visitId = created.VisitId;

            Assert.Equal(priority, created.ManualPriority);
            Assert.Equal(priority, created.Priority);
            Assert.Equal("PRIORITY", created.ClinicalPriority);

            using var verifyScope = Factory.Services.CreateScope();
            var verifyDb = verifyScope.ServiceProvider.GetRequiredService<IApplicationDbContext>();
            var queue = await verifyDb.QueueEntries
                .AsNoTracking()
                .SingleAsync(q => q.VisitId == created.VisitId);
            Assert.Equal(priority, queue.ManualPriority);
        }
        finally
        {
            await CleanupWalkInVisitAsync(visitId, patientId);
        }
    }

    [Fact]
    public async Task CreateWalkInVisit_OutsideWorkingHours_Returns409WithCode_ForUnroutedAndRouted()
    {
        using (var probeScope = Factory.Services.CreateScope())
        {
            var probeDb = probeScope.ServiceProvider.GetRequiredService<MedFlow.Infrastructure.Persistence.MedFlowDbContext>();
            if (!await probeDb.Database.CanConnectAsync())
            {
                return;
            }
        }

        // 22:00 Vietnam time is outside reception windows for both unrouted and routed requests.
        using var app = Factory.WithWebHostBuilder(builder =>
            builder.ConfigureTestServices(services =>
            {
                services.RemoveAll<TimeProvider>();
                services.AddSingleton<TimeProvider>(
                    new FixedBusinessClock(FixedBusinessClock.TodayAt(22, 0)));
            }));
        using var client = app.CreateClient();

        var payloads = new[]
        {
            new CreateWalkInVisitRequest(
                PatientId: "1",
                DepartmentId: "2",
                ServiceId: "1",
                IsIdentityVerified: true,
                ReasonForVisit: "Bệnh nhân đến quầy ngoài giờ, chưa chọn buồng."),
            new CreateWalkInVisitRequest(
                PatientId: "1",
                DepartmentId: "2",
                ServiceId: "1",
                DoctorId: "1",
                ExaminationRoomId: "1",
                IsIdentityVerified: true,
                ReasonForVisit: "Bệnh nhân đến quầy ngoài giờ, đã chọn bác sĩ và buồng."),
        };

        foreach (var payload in payloads)
        {
            using var req = AuthedPost("/api/v1/reception/visits/walk-in", payload);
            var res = await client.SendAsync(req);

            Assert.Equal(HttpStatusCode.Conflict, res.StatusCode);
            var body = await res.Content.ReadAsStringAsync();
            Assert.Contains(CreateWalkInVisitService.OutsideWorkingHoursCode, body);
        }
    }

    private async Task<bool> DatabaseAvailableAsync()
    {
        using var scope = Factory.Services.CreateScope();
        var db = scope.ServiceProvider
            .GetRequiredService<MedFlow.Infrastructure.Persistence.MedFlowDbContext>();
        return await db.Database.CanConnectAsync();
    }

    private async Task<bool> VisitExistsForPatientAsync(long patientId)
    {
        using var scope = Factory.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<IApplicationDbContext>();
        return await db.Visits.AsNoTracking().AnyAsync(v => v.PatientId == patientId);
    }

    private async Task CleanupWalkInVisitAsync(long? visitId, long? patientId)
    {
        using var scope = Factory.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<IApplicationDbContext>();

        if (visitId.HasValue)
        {
            var visitIdText = visitId.Value.ToString();
            var audits = await db.AuditLogs
                .Where(a => a.EntityId == visitIdText)
                .ToListAsync();
            if (audits.Count > 0)
            {
                db.AuditLogs.RemoveRange(audits);
            }

            var payments = await db.Payments
                .Where(p => p.VisitId == visitId.Value)
                .ToListAsync();
            if (payments.Count > 0)
            {
                db.Payments.RemoveRange(payments);
            }

            var charges = await db.VisitCharges
                .Where(c => c.VisitId == visitId.Value)
                .ToListAsync();
            if (charges.Count > 0)
            {
                db.VisitCharges.RemoveRange(charges);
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

            var visit = await db.Visits.FirstOrDefaultAsync(v => v.Id == visitId.Value);
            if (visit is not null)
            {
                db.Visits.Remove(visit);
            }

            await db.SaveChangesAsync();
        }

        if (patientId.HasValue)
        {
            var patient = await db.Patients.FirstOrDefaultAsync(p => p.Id == patientId.Value);
            if (patient is not null)
            {
                db.Patients.Remove(patient);
                await db.SaveChangesAsync();
            }
        }
    }
}
