using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using MedFlow.Application.DTOs.Visits;
using MedFlow.Application.Interfaces.Services;
using MedFlow.Application.Services.Visits;
using MedFlow.Domain.Entities;
using MedFlow.Infrastructure.Persistence;
using MedFlow.IntegrationTests.Auth;
using Microsoft.AspNetCore.Authentication.JwtBearer;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.AspNetCore.TestHost;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;

namespace MedFlow.IntegrationTests.Visits;

public sealed class ReturnToDoctorQueueEndpointTests : IClassFixture<TestWebAppFactory>, IDisposable
{
    // Fixed working-hours clock so the suite never depends on the wall-clock time of the run.
    // Doctor 1's last seeded slot of the day ends 16:30 VN; against the real clock the explicit
    // doctor pick is rejected after that with 409 [DOCTOR_CAPACITY_CHANGED] (shift exhausted),
    // which made this test fail only when CI ran late in the day.
    private static readonly DateTime FixedVietnamNow = new(2026, 11, 17, 9, 0, 0, DateTimeKind.Unspecified);

    private readonly FixedVietnamClock _clock = new(FixedVietnamNow);
    private readonly WebApplicationFactory<Program> _app;
    private readonly HttpClient Client;
    private readonly IServiceScope _scope;

    public ReturnToDoctorQueueEndpointTests(TestWebAppFactory factory)
    {
        _app = factory.WithWebHostBuilder(builder =>
        {
            builder.ConfigureTestServices(services =>
            {
                services.RemoveAll<TimeProvider>();
                services.AddSingleton<TimeProvider>(_clock);
                // Tokens are minted against the virtual clock, so validate lifetimes against it
                // instead of the real system clock (same pattern as StageE1...PostgresTests).
                services.PostConfigure<JwtBearerOptions>(JwtBearerDefaults.AuthenticationScheme, options =>
                {
                    options.TokenValidationParameters.LifetimeValidator = (notBefore, expires, _, _) =>
                    {
                        var nowUtc = _clock.GetUtcNow().UtcDateTime;
                        var afterStart = !notBefore.HasValue || nowUtc >= notBefore.Value;
                        var beforeExpiry = !expires.HasValue || nowUtc < expires.Value;
                        return afterStart && beforeExpiry;
                    };
                });
            });
        });
        Client = _app.CreateClient();
        _scope = _app.Services.CreateScope();
    }

    private MedFlowDbContext Db => _scope.ServiceProvider.GetRequiredService<MedFlowDbContext>();

    public void Dispose()
    {
        Client.Dispose();
        _scope.Dispose();
        _app.Dispose();
        GC.SuppressFinalize(this);
    }

    private string GenerateToken(long userId, string email, params string[] roles)
    {
        using var scope = _app.Services.CreateScope();
        var jwtService = scope.ServiceProvider.GetRequiredService<IJwtTokenService>();
        var user = new User { Id = userId, Email = email };
        return jwtService.GenerateAccessToken(user, roles).AccessToken;
    }

    private HttpRequestMessage AuthedPost<TBody>(
        string url,
        TBody body,
        long userId = 5,
        string email = "reception01@medflow.test",
        string role = "RECEPTION")
    {
        var token = GenerateToken(userId, email, role);
        var request = new HttpRequestMessage(HttpMethod.Post, url)
        {
            Content = JsonContent.Create(body),
        };
        request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", token);
        return request;
    }

    [Fact]
    public async Task ReturnToDoctor_WithoutToken_Returns401()
    {
        var res = await Client.PostAsJsonAsync(
            "/api/v1/reception/queue-entries/q-001/return-to-doctor",
            new CreateReturnToDoctorQueueEntryRequest(
                ServicePointId: "sp-1",
                ConfirmPresent: true,
                Reason: "Quay lại khám đọc kết quả cận lâm sàng"));

        Assert.Equal(HttpStatusCode.Unauthorized, res.StatusCode);
    }

    [Fact]
    public async Task ReturnToDoctor_PatientAndDiagnosticStaffRoles_Return403()
    {
        using var patientReq = AuthedPost(
            "/api/v1/reception/queue-entries/q-001/return-to-doctor",
            new CreateReturnToDoctorQueueEntryRequest(
                ServicePointId: "sp-1",
                ConfirmPresent: true,
                Reason: "Quay lại khám đọc kết quả cận lâm sàng"),
            userId: 1,
            email: "patient01@medflow.test",
            role: "PATIENT");

        var patientRes = await Client.SendAsync(patientReq);
        Assert.Equal(HttpStatusCode.Forbidden, patientRes.StatusCode);

        using var diagReq = AuthedPost(
            "/api/v1/reception/queue-entries/q-001/return-to-doctor",
            new CreateReturnToDoctorQueueEntryRequest(
                ServicePointId: "sp-1",
                ConfirmPresent: true,
                Reason: "Quay lại khám đọc kết quả cận lâm sàng"),
            userId: 6,
            email: "diag01@medflow.test",
            role: "DIAGNOSTIC_STAFF");

        var diagRes = await Client.SendAsync(diagReq);
        Assert.Equal(HttpStatusCode.Forbidden, diagRes.StatusCode);
    }

    [Fact]
    public async Task ReturnToDoctor_LiveDatabase_CreatesWaitingWhileDiagnosticOpenThenActivatesReadyAndCallsNextWithFairness()
    {
        if (!await Db.Database.CanConnectAsync())
        {
            return;
        }

        var baseTime = FixedVietnamNow;
        var todayLocal = DateOnly.FromDateTime(baseTime);

        var roomCode = $"RTD-{Guid.NewGuid():N}"[..10].ToUpperInvariant();
        var visitCodeReturn = $"VIS-RTD1-{Guid.NewGuid():N}"[..20].ToUpperInvariant();
        var visitCodeNormal = $"VIS-RTD2-{Guid.NewGuid():N}"[..20].ToUpperInvariant();

        long? createdRoomId = null;
        long? createdServicePointId = null;
        var createdVisitIds = new List<long>();

        try
        {
            var staleSpIds = await Db.QueueServicePoints
                .Where(sp => sp.Name.StartsWith("Điểm phục vụ ReturnToDoctor RTD-"))
                .Select(sp => sp.Id)
                .ToListAsync();
            if (staleSpIds.Count > 0)
            {
                await Db.QueueFairnessStates.Where(s => staleSpIds.Contains(s.ServicePointId)).ExecuteDeleteAsync();
                var staleQueueIds = await Db.QueueEntries
                    .Where(q => q.ServicePointId.HasValue && staleSpIds.Contains(q.ServicePointId.Value))
                    .Select(q => q.Id)
                    .ToListAsync();
                if (staleQueueIds.Count > 0)
                {
                    // #863: payment_enrollment_intents.queue_entry_id + clinical_session_recovery_requests.queue_entry_id
                    // are ON DELETE RESTRICT; intent rows now exist for auto-enrolled CLS orders, so they must go first.
                    await Db.PaymentEnrollmentIntents
                        .Where(i => i.QueueEntryId.HasValue && staleQueueIds.Contains(i.QueueEntryId.Value))
                        .ExecuteDeleteAsync();
                    await Db.ClinicalSessionRecoveryRequests
                        .Where(r => staleQueueIds.Contains(r.QueueEntryId))
                        .ExecuteDeleteAsync();
                }
                await Db.QueueEntries.Where(q => q.ServicePointId.HasValue && staleSpIds.Contains(q.ServicePointId.Value)).ExecuteDeleteAsync();
                await Db.QueueServicePoints.Where(sp => staleSpIds.Contains(sp.Id)).ExecuteDeleteAsync();
            }

            var staleRooms = await Db.HospitalRooms
                .Where(r => r.RoomCode.StartsWith("RTD-"))
                .Select(r => r.Id)
                .ToListAsync();
            if (staleRooms.Count > 0)
            {
                var staleVisitIds = await Db.Visits
                    .Where(v => v.ExaminationRoomId.HasValue && staleRooms.Contains(v.ExaminationRoomId.Value))
                    .Select(v => v.Id)
                    .ToListAsync();
                if (staleVisitIds.Count > 0)
                {
                    await Db.Payments.Where(p => p.VisitId != null && staleVisitIds.Contains(p.VisitId.Value)).ExecuteDeleteAsync();
                    await Db.VisitCharges.Where(c => c.VisitId != null && staleVisitIds.Contains(c.VisitId.Value)).ExecuteDeleteAsync();
                }
                await Db.Visits.Where(v => v.ExaminationRoomId.HasValue && staleRooms.Contains(v.ExaminationRoomId.Value)).ExecuteDeleteAsync();
                await Db.HospitalRooms.Where(r => staleRooms.Contains(r.Id)).ExecuteDeleteAsync();
            }

            var newRoom = new HospitalRoom
            {
                HospitalId = 1,
                DepartmentId = 2,
                RoomCode = roomCode,
                Name = $"Phòng khám ReturnToDoctor {roomCode}",
                RoomType = "EXAMINATION",
                Location = "Tầng 1",
                Capacity = 2,
                Status = "ACTIVE",
            };
            Db.HospitalRooms.Add(newRoom);
            await Db.SaveChangesAsync();
            createdRoomId = newRoom.Id;

            var newSp = new QueueServicePoint
            {
                HospitalId = 1,
                RoomId = newRoom.Id,
                DoctorId = 1,
                PointType = "DOCTOR",
                Name = $"Điểm phục vụ ReturnToDoctor {roomCode}",
                IsActive = true,
            };
            Db.QueueServicePoints.Add(newSp);
            await Db.SaveChangesAsync();
            createdServicePointId = newSp.Id;

            var visitReturn = new Visit
            {
                VisitCode = visitCodeReturn,
                PatientId = 1,
                AssignedDoctorId = 1,
                ExaminationRoomId = newRoom.Id,
                CheckedInByStaffId = 3,
                ReasonForVisit = "Khám tổng quát có chỉ định cận lâm sàng",
                Status = "IN_PROGRESS",
                CheckedInAt = baseTime.AddMinutes(-40),
            };
            var visitNormal = new Visit
            {
                VisitCode = visitCodeNormal,
                PatientId = 4,
                AssignedDoctorId = 1,
                ExaminationRoomId = newRoom.Id,
                CheckedInByStaffId = 3,
                ReasonForVisit = "Khám thường đang chờ",
                Status = "WAITING",
                CheckedInAt = baseTime.AddMinutes(-25),
            };
            Db.Visits.AddRange(visitReturn, visitNormal);
            await Db.SaveChangesAsync();
            createdVisitIds.AddRange([visitReturn.Id, visitNormal.Id]);

            var initialExamEntry = new QueueEntry
            {
                VisitId = visitReturn.Id,
                ServicePointId = newSp.Id,
                CurrentServicePointId = newSp.Id,
                QueueDate = todayLocal,
                QueueNumber = 1,
                QueueType = "EXAMINATION",
                Status = "IN_PROGRESS",
                PresenceStatus = "PRESENT",
                ArrivalClass = "WALK_IN",
                ManualPriority = "NORMAL",
                StateVersion = 2,
                ArrivedAt = baseTime.AddMinutes(-40),
                ReadyAt = baseTime.AddMinutes(-40),
                CalledAt = baseTime.AddMinutes(-35),
                StartedAt = baseTime.AddMinutes(-34),
            };
            var waitingNormalEntry = new QueueEntry
            {
                VisitId = visitNormal.Id,
                ServicePointId = newSp.Id,
                CurrentServicePointId = newSp.Id,
                QueueDate = todayLocal,
                QueueNumber = 2,
                QueueType = "EXAMINATION",
                Status = "READY",
                PresenceStatus = "PRESENT",
                ArrivalClass = "WALK_IN",
                ManualPriority = "NORMAL",
                StateVersion = 1,
                ArrivedAt = baseTime.AddMinutes(-25),
                ReadyAt = baseTime.AddMinutes(-25),
            };
            var openDiagnosticEntry = new QueueEntry
            {
                VisitId = visitReturn.Id,
                ServicePointId = null,
                CurrentServicePointId = null,
                QueueDate = todayLocal,
                QueueNumber = 1,
                QueueType = "DIAGNOSTIC",
                Status = "IN_PROGRESS",
                PresenceStatus = "PRESENT",
                StateVersion = 1,
                ArrivedAt = baseTime.AddMinutes(-20),
            };
            Db.QueueEntries.AddRange(initialExamEntry, waitingNormalEntry, openDiagnosticEntry);
            await Db.SaveChangesAsync();

            // 1. Stage E2 / Option-3 strict single-active: while the DIAGNOSTIC entry is still an active
            // serving ticket (IN_PROGRESS), a RETURN_CONSULTATION ticket cannot be minted for the same
            // patient -> 409 Conflict (one active serving queue per patient per hospital).
            using (var createWhileOpenReq = AuthedPost(
                $"/api/v1/reception/queue-entries/q-{initialExamEntry.Id:D3}/return-to-doctor",
                new CreateReturnToDoctorQueueEntryRequest(
                    ServicePointId: $"sp-{newSp.Id}",
                    ConfirmPresent: true,
                    Reason: "Thử tạo lượt khám lại khi cận lâm sàng chưa hoàn tất",
                    Notes: "Cận lâm sàng đang thực hiện",
                    ExpectedStateVersion: 2)))
            {
                var createWhileOpenRes = await Client.SendAsync(createWhileOpenReq);
                Assert.Equal(HttpStatusCode.Conflict, createWhileOpenRes.StatusCode);
            }

            // 2. Complete the open DIAGNOSTIC entry (UC42 done; releases the single-active ticket).
            await Db.QueueEntries
                .Where(q => q.Id == openDiagnosticEntry.Id)
                .ExecuteUpdateAsync(s => s
                    .SetProperty(q => q.Status, "COMPLETED")
                    .SetProperty(q => q.CompletedAt, baseTime.AddMinutes(-2)));

            // 3. Now the RETURN_CONSULTATION ticket is created cleanly -> READY + ELIGIBLE.
            using var createReq = AuthedPost(
                $"/api/v1/reception/queue-entries/q-{initialExamEntry.Id:D3}/return-to-doctor",
                new CreateReturnToDoctorQueueEntryRequest(
                    ServicePointId: $"sp-{newSp.Id}",
                    ConfirmPresent: true,
                    Reason: "Đã có đủ kết quả xét nghiệm bắt buộc, tạo lượt khám lại",
                    Notes: "Đủ điều kiện gọi vào phòng khám",
                    ExpectedStateVersion: 2));

            var createRes = await Client.SendAsync(createReq);
            Assert.Equal(HttpStatusCode.OK, createRes.StatusCode);

            var createdBody = await createRes.Content.ReadFromJsonAsync<CreateReturnToDoctorQueueEntryResponseDto>();
            Assert.NotNull(createdBody);
            Assert.Equal("CREATED", createdBody!.ActionOutcome);
            Assert.Equal("RETURN_CONSULTATION", createdBody.QueueType);
            Assert.Equal("READY", createdBody.CurrentStatus);
            Assert.Equal(3, createdBody.QueueNumber);
            Assert.True(createdBody.IsEligible);
            Assert.Equal("ELIGIBLE", createdBody.QueueGroup);
            Assert.Null(createdBody.IneligibleReason);
            Assert.Equal(0, createdBody.OpenDiagnosticCount);

            // 4. Call-next selects the RETURN_CONSULTATION entry ahead of the waiting NORMAL entry.
            using var callNextReq = AuthedPost(
                $"/api/v1/queue/service-points/sp-{newSp.Id}/call-next",
                new CallNextPatientRequest(Notes: "Gọi bệnh nhân khám lại đọc kết quả CLS"));

            var callNextRes = await Client.SendAsync(callNextReq);
            Assert.Equal(HttpStatusCode.OK, callNextRes.StatusCode);

            var callNextBody = await callNextRes.Content.ReadFromJsonAsync<CallNextPatientResponseDto>();
            Assert.NotNull(callNextBody);
            Assert.Equal("CALLED", callNextBody!.Outcome);
            Assert.Equal("RETURN_CONSULTATION", callNextBody.SelectionReason);
            Assert.Equal(createdBody.QueueEntryId, callNextBody.CalledEntry!.Id);

            // Verify QUEUE_RETURN_TO_DOCTOR audit log was persisted for the created ticket.
            var returnAudits = await Db.AuditLogs
                .AsNoTracking()
                .Where(a => a.Action == ExaminationQueueService.ReturnToDoctorAction &&
                            a.EntityType == QueueStatusService.QueueEntryEntityType)
                .ToListAsync();
            Assert.True(returnAudits.Count >= 1);
        }
        finally
        {
            if (createdServicePointId is long spId)
            {
                await Db.QueueFairnessStates.Where(s => s.ServicePointId == spId).ExecuteDeleteAsync();
                var spQueueIds = await Db.QueueEntries
                    .Where(q => q.ServicePointId == spId || q.CurrentServicePointId == spId)
                    .Select(q => q.Id)
                    .ToListAsync();
                if (spQueueIds.Count > 0)
                {
                    // #863: payment_enrollment_intents.queue_entry_id + clinical_session_recovery_requests.queue_entry_id
                    // are ON DELETE RESTRICT; intent rows now exist for auto-enrolled CLS orders, so they must go first.
                    await Db.PaymentEnrollmentIntents
                        .Where(i => i.QueueEntryId.HasValue && spQueueIds.Contains(i.QueueEntryId.Value))
                        .ExecuteDeleteAsync();
                    await Db.ClinicalSessionRecoveryRequests
                        .Where(r => spQueueIds.Contains(r.QueueEntryId))
                        .ExecuteDeleteAsync();
                }
                await Db.QueueEntries.Where(q => q.ServicePointId == spId || q.CurrentServicePointId == spId).ExecuteDeleteAsync();
            }

            if (createdVisitIds.Count > 0)
            {
                await Db.Payments.Where(p => p.VisitId != null && createdVisitIds.Contains(p.VisitId.Value)).ExecuteDeleteAsync();
                await Db.VisitCharges.Where(c => c.VisitId != null && createdVisitIds.Contains(c.VisitId.Value)).ExecuteDeleteAsync();
                var visitQueueIds = await Db.QueueEntries
                    .Where(q => q.VisitId.HasValue && createdVisitIds.Contains(q.VisitId.Value))
                    .Select(q => q.Id)
                    .ToListAsync();
                if (visitQueueIds.Count > 0)
                {
                    // #863: payment_enrollment_intents.queue_entry_id + clinical_session_recovery_requests.queue_entry_id
                    // are ON DELETE RESTRICT; intent rows now exist for auto-enrolled CLS orders, so they must go first.
                    await Db.PaymentEnrollmentIntents
                        .Where(i => i.QueueEntryId.HasValue && visitQueueIds.Contains(i.QueueEntryId.Value))
                        .ExecuteDeleteAsync();
                    await Db.ClinicalSessionRecoveryRequests
                        .Where(r => visitQueueIds.Contains(r.QueueEntryId))
                        .ExecuteDeleteAsync();
                }
                await Db.QueueEntries.Where(q => q.VisitId.HasValue && createdVisitIds.Contains(q.VisitId.Value)).ExecuteDeleteAsync();
                await Db.Visits.Where(v => createdVisitIds.Contains(v.Id)).ExecuteDeleteAsync();
            }

            if (createdServicePointId is long spIdToDelete)
            {
                await Db.QueueServicePoints.Where(sp => sp.Id == spIdToDelete).ExecuteDeleteAsync();
            }

            if (createdRoomId is long roomIdToDelete)
            {
                await Db.HospitalRooms.Where(r => r.Id == roomIdToDelete).ExecuteDeleteAsync();
            }
        }
    }

    private sealed class FixedVietnamClock : TimeProvider
    {
        private readonly DateTimeOffset _utcNow;

        public FixedVietnamClock(DateTime vietnamLocalTime)
        {
            var unspecified = DateTime.SpecifyKind(vietnamLocalTime, DateTimeKind.Unspecified);
            _utcNow = new DateTimeOffset(unspecified, TimeSpan.FromHours(7)).ToUniversalTime();
        }

        public override DateTimeOffset GetUtcNow() => _utcNow;
    }
}
