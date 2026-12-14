using System.Data;
using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.Json;
using MedFlow.Application.Common.Time;
using MedFlow.Application.DTOs.Diagnostic;
using MedFlow.Application.DTOs.Visits;
using MedFlow.Application.Interfaces.Services;
using MedFlow.Application.Services.Visits;
using MedFlow.Domain.Constants;
using MedFlow.Domain.Entities;
using MedFlow.Domain.Enums;
using MedFlow.Domain.Exceptions;
using MedFlow.IntegrationTests.Auth;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;

namespace MedFlow.IntegrationTests.Visits;

[CollectionDefinition("ReturnAutoEnrollmentSerial", DisableParallelization = true)]
public sealed class ReturnAutoEnrollmentSerialCollection
{
}

/// <summary>
/// P2 mục A — tự tạo lượt RETURN_CONSULTATION sau khi chốt kết quả CLS bắt buộc cuối,
/// chặn gọi trước khi xác nhận có mặt, sweeper bù lượt cũ và migration 061 idempotent.
/// Chạy SERIAL trên PostgreSQL; mỗi test dựng bệnh viện riêng.
/// </summary>
[Collection("ReturnAutoEnrollmentSerial")]
public sealed class ReturnAutoEnrollmentPostgresTests : AuthTestBase
{
    public ReturnAutoEnrollmentPostgresTests(TestWebAppFactory factory)
        : base(factory)
    {
    }

    [Fact]
    public async Task FinalizingLastRequiredOrder_CreatesExactlyOneAutoReturnEntry_AndJourneyShowsPresencePending()
    {
        var fx = await CreateFixtureAsync();
        var seeded = await SeedVisitAsync(fx, orderCount: 2, presenceState: VisitPresenceStates.Present);

        await FinalizeAsync(fx, seeded.OrderCodes[0]);
        Db.ChangeTracker.Clear();
        Assert.False(await Db.QueueEntries.AsNoTracking()
            .AnyAsync(q => q.VisitId == seeded.VisitId && q.QueueType == "RETURN_CONSULTATION"));

        await FinalizeAsync(fx, seeded.OrderCodes[1]);
        Db.ChangeTracker.Clear();

        var entries = await Db.QueueEntries.AsNoTracking()
            .Where(q => q.VisitId == seeded.VisitId && q.QueueType == "RETURN_CONSULTATION")
            .ToListAsync();
        var entry = Assert.Single(entries);
        Assert.Equal("AUTO_RETURN", entry.Source);
        Assert.Equal("WAITING", entry.Status);
        Assert.Equal("NOT_ARRIVED", entry.PresenceStatus);
        Assert.Null(entry.PresenceConfirmedAt);
        Assert.Equal(fx.ExamServicePointId, entry.ServicePointId);
        Assert.NotNull(entry.QueueNumber);
        Assert.StartsWith("auto-return:", entry.IdempotencyKey);

        var visit = await Db.Visits.AsNoTracking().SingleAsync(v => v.Id == seeded.VisitId);
        Assert.Equal("RETURN_CONSULTATION", visit.Status);
        Assert.Equal(fx.ExamRoomId, visit.ExaminationRoomId);
        Assert.Equal(fx.DoctorId, visit.AssignedDoctorId);

        var notification = await Db.Notifications.AsNoTracking()
            .SingleAsync(n => n.VisitId == seeded.VisitId && n.NotificationType == Notification.TypeVisitReturnReady);
        Assert.Contains($"STT R{entry.QueueNumber:D3}", notification.Body, StringComparison.OrdinalIgnoreCase);
        Assert.Contains("quét QR", notification.Body, StringComparison.OrdinalIgnoreCase);

        var journey = await BuildJourneyAsync(seeded.VisitId);
        Assert.NotNull(journey);
        Assert.Equal("RETURN_CONSULTATION", journey!.CurrentStep);
        Assert.NotNull(journey.ReturnQueue);
        Assert.False(journey.ReturnQueue!.PresenceConfirmed);
        Assert.StartsWith("R", journey.ReturnQueue.TicketNo);
        Assert.Contains("quét QR khi đến", journey.NextAction!.Instruction, StringComparison.OrdinalIgnoreCase);

        await using var scope = Factory.Services.CreateAsyncScope();
        var auto = scope.ServiceProvider.GetRequiredService<IReturnAutoEnrollmentService>();
        var replay = await auto.TryAutoEnrollAsync(seeded.VisitId);
        Assert.NotNull(replay);
        Assert.Equal(ReturnAutoEnrollmentService.OutcomeAlreadyEnqueued, replay!.OutcomeCode);

        Db.ChangeTracker.Clear();
        Assert.Equal(1, await Db.QueueEntries.AsNoTracking()
            .CountAsync(q => q.VisitId == seeded.VisitId && q.QueueType == "RETURN_CONSULTATION"));
    }

    [Fact]
    public async Task MissingRoomOrDoctor_SkipsWithoutEntry_AndWritesExceptionAudit()
    {
        var fx = await CreateFixtureAsync();
        var seeded = await SeedVisitAsync(fx, orderCount: 1, missingContext: true);

        await FinalizeAsync(fx, seeded.OrderCodes[0]);
        Db.ChangeTracker.Clear();

        Assert.False(await Db.QueueEntries.AsNoTracking()
            .AnyAsync(q => q.VisitId == seeded.VisitId && q.QueueType == "RETURN_CONSULTATION"));

        var visitCode = (await Db.Visits.AsNoTracking().SingleAsync(v => v.Id == seeded.VisitId)).VisitCode;
        Assert.True(await Db.AuditLogs.AsNoTracking().AnyAsync(a =>
            a.Action == ReturnAutoEnrollmentService.AutoSkippedMissingContextAuditAction &&
            a.EntityId == visitCode));
    }

    [Fact]
    public async Task PatientAlreadyLeft_StillCreatesWaitingEntry_UntilPresenceConfirmed()
    {
        var fx = await CreateFixtureAsync();
        var seeded = await SeedVisitAsync(fx, orderCount: 1, presenceState: VisitPresenceStates.Left);

        await FinalizeAsync(fx, seeded.OrderCodes[0]);
        Db.ChangeTracker.Clear();

        var entry = await Db.QueueEntries.AsNoTracking()
            .SingleAsync(q => q.VisitId == seeded.VisitId && q.QueueType == "RETURN_CONSULTATION");
        Assert.Equal("AUTO_RETURN", entry.Source);
        Assert.Equal("WAITING", entry.Status);
        Assert.Equal("NOT_ARRIVED", entry.PresenceStatus);
        Assert.Null(entry.PresenceConfirmedAt);
    }

    [Fact]
    public async Task CallNext_IgnoresAutoReturnUntilPresenceConfirmed_ThenCallsIt()
    {
        var fx = await CreateFixtureAsync();
        var seeded = await SeedVisitAsync(fx, orderCount: 1);
        await FinalizeAsync(fx, seeded.OrderCodes[0]);
        Db.ChangeTracker.Clear();

        var entry = await Db.QueueEntries.AsNoTracking()
            .SingleAsync(q => q.VisitId == seeded.VisitId && q.QueueType == "RETURN_CONSULTATION");
        var token = GenerateToken(fx.ReceptionUserId, fx.ReceptionEmail, RoleNames.Reception);

        var before = await Client.SendAsync(Authed(
            HttpMethod.Post,
            $"/api/v1/queue/service-points/{fx.ExamServicePointId}/call-next",
            token,
            new CallNextPatientRequest()));
        Assert.Equal(HttpStatusCode.Conflict, before.StatusCode);
        using (var problem = JsonDocument.Parse(await before.Content.ReadAsStringAsync()))
        {
            Assert.Equal(
                QueueStatusService.QueuePresenceRequiredErrorCode,
                problem.RootElement.GetProperty("code").GetString());
        }

        // Gọi đích danh entry chưa xác nhận cũng trả cùng mã lỗi.
        var callSingle = await Client.SendAsync(Authed(
            HttpMethod.Post,
            $"/api/v1/queue-entries/{entry.Id}/call",
            token,
            new { note = (string?)null }));
        Assert.Equal(HttpStatusCode.Conflict, callSingle.StatusCode);
        using (var problem = JsonDocument.Parse(await callSingle.Content.ReadAsStringAsync()))
        {
            Assert.Equal(
                QueueStatusService.QueuePresenceRequiredErrorCode,
                problem.RootElement.GetProperty("code").GetString());
        }

        var seededVisitCode = (await Db.Visits.AsNoTracking().SingleAsync(v => v.Id == seeded.VisitId)).VisitCode;

        // Bảng hàng đợi bác sĩ/lễ tân expose presenceConfirmed để FE khoá nút Gọi.
        var boardBefore = await Client.SendAsync(Authed(
            HttpMethod.Get,
            "/api/v1/reception/examination-queue",
            token));
        Assert.Equal(HttpStatusCode.OK, boardBefore.StatusCode);
        var boardBeforeDto = (await boardBefore.Content.ReadFromJsonAsync<ExaminationQueueResponseDto>())!;
        var beforeEntry = Assert.Single(
            boardBeforeDto.ServicePoints.SelectMany(sp => sp.Entries),
            e => e.VisitCode == seededVisitCode);
        Assert.False(beforeEntry.PresenceConfirmed);

        var presence = await Client.SendAsync(Authed(
            HttpMethod.Post,
            $"/api/v1/reception/visits/{seeded.VisitId}/presence",
            token,
            new { method = "QR", note = "Quét mã tại phòng" }));
        Assert.Equal(HttpStatusCode.OK, presence.StatusCode);
        var ticket = (await presence.Content.ReadFromJsonAsync<VisitQueueEnrollmentTicketDto>())!;
        Assert.True(ticket.PresenceConfirmed);
        Assert.NotNull(ticket.PresenceConfirmedAt);
        Assert.StartsWith("R", ticket.TicketNo);

        var boardAfter = await Client.SendAsync(Authed(
            HttpMethod.Get,
            "/api/v1/reception/examination-queue",
            token));
        Assert.Equal(HttpStatusCode.OK, boardAfter.StatusCode);
        var boardAfterDto = (await boardAfter.Content.ReadFromJsonAsync<ExaminationQueueResponseDto>())!;
        var afterEntry = Assert.Single(
            boardAfterDto.ServicePoints.SelectMany(sp => sp.Entries),
            e => e.VisitCode == seededVisitCode);
        Assert.True(afterEntry.PresenceConfirmed);

        Assert.True(await Db.AuditLogs.AsNoTracking().AnyAsync(a =>
            a.Action == ReturnCoordinationService.QueuePresenceConfirmedAuditAction &&
            a.EntityId == entry.Id.ToString()));

        var after = await Client.SendAsync(Authed(
            HttpMethod.Post,
            $"/api/v1/queue/service-points/{fx.ExamServicePointId}/call-next",
            token,
            new CallNextPatientRequest()));
        Assert.Equal(HttpStatusCode.OK, after.StatusCode);
        var afterDto = (await after.Content.ReadFromJsonAsync<CallNextPatientResponseDto>())!;
        Assert.NotNull(afterDto.CalledEntry);
        Assert.Equal("CALLED", afterDto.CalledEntry!.Status);
        Assert.Equal("RETURN_CONSULTATION", afterDto.CalledEntry.QueueType);
        Assert.StartsWith("R", afterDto.CalledEntry.TicketNo);
    }

    [Fact]
    public async Task ManualCall_RejectsAutoReturnUntilPresenceConfirmed_ThenCallsIt()
    {
        var fx = await CreateFixtureAsync();
        var seeded = await SeedVisitAsync(fx, orderCount: 1);
        await FinalizeAsync(fx, seeded.OrderCodes[0]);
        Db.ChangeTracker.Clear();

        var entry = await Db.QueueEntries.AsNoTracking()
            .SingleAsync(q => q.VisitId == seeded.VisitId && q.QueueType == "RETURN_CONSULTATION");
        var token = GenerateToken(fx.ReceptionUserId, fx.ReceptionEmail, RoleNames.Reception);

        var rejected = await Client.SendAsync(Authed(
            HttpMethod.Post,
            $"/api/v1/reception/queue-entries/{entry.Id}/call",
            token,
            new CallQueueEntryRequest()));
        Assert.Equal(HttpStatusCode.Conflict, rejected.StatusCode);

        var presence = await Client.SendAsync(Authed(
            HttpMethod.Post,
            $"/api/v1/reception/visits/{seeded.VisitId}/presence",
            token,
            new { method = "NURSE" }));
        Assert.Equal(HttpStatusCode.OK, presence.StatusCode);

        var called = await Client.SendAsync(Authed(
            HttpMethod.Post,
            $"/api/v1/reception/queue-entries/{entry.Id}/call",
            token,
            new CallQueueEntryRequest()));
        Assert.Equal(HttpStatusCode.OK, called.StatusCode);
        var dto = (await called.Content.ReadFromJsonAsync<CallQueueEntryResponseDto>())!;
        Assert.Equal("CALLED", dto.Status);
        Assert.StartsWith("R", dto.TicketNo);
    }

    [Fact]
    public async Task Sweeper_CreatesForLegacyAwaitingResultsVisit_AndRerunIsIdempotent()
    {
        var fx = await CreateFixtureAsync();
        var legacy = await SeedVisitAsync(fx, orderCount: 1, legacyFinalizedResult: true);
        Db.ChangeTracker.Clear();
        Assert.Equal("AWAITING_RESULTS", (await Db.Visits.AsNoTracking().SingleAsync(v => v.Id == legacy.VisitId)).Status);

        var token = GenerateToken(fx.HospitalAdminUserId, fx.HospitalAdminEmail, RoleNames.HospitalAdmin);
        var first = await Client.SendAsync(Authed(
            HttpMethod.Post,
            "/api/v1/admin/queue-entries/sweep-return",
            token));
        Assert.Equal(HttpStatusCode.OK, first.StatusCode);
        var firstResult = (await first.Content.ReadFromJsonAsync<ReturnQueueSweepResultDto>())!;
        Assert.True(firstResult.Scanned >= 1);
        Assert.True(firstResult.Created >= 1);

        Db.ChangeTracker.Clear();
        Assert.Equal(1, await Db.QueueEntries.AsNoTracking()
            .CountAsync(q => q.VisitId == legacy.VisitId && q.QueueType == "RETURN_CONSULTATION"));

        var second = await Client.SendAsync(Authed(
            HttpMethod.Post,
            "/api/v1/admin/queue-entries/sweep-return",
            token));
        Assert.Equal(HttpStatusCode.OK, second.StatusCode);
        var secondResult = (await second.Content.ReadFromJsonAsync<ReturnQueueSweepResultDto>())!;
        Assert.Equal(0, secondResult.Created);

        Db.ChangeTracker.Clear();
        Assert.Equal(1, await Db.QueueEntries.AsNoTracking()
            .CountAsync(q => q.VisitId == legacy.VisitId && q.QueueType == "RETURN_CONSULTATION"));
    }

    [Fact]
    public async Task SingleApproval_EntererFinalizeTriggersAutoReturn()
    {
        var fx = await CreateFixtureAsync(twoPersonService: true);
        var seeded = await SeedVisitAsync(fx, orderCount: 1);

        await using var scope = Factory.Services.CreateAsyncScope();
        var svc = scope.ServiceProvider.GetRequiredService<IDiagnosticResultEntryService>();
        await svc.EnterDiagnosticResultAsync(
            fx.DiagStaffUserId,
            seeded.OrderCodes[0],
            new EnterDiagnosticResultRequest(
                ResultText: "Kết quả kiểm thử hai người duyệt",
                Conclusion: "Chưa kết luận cuối",
                Status: "DRAFT"));

        // Một chữ ký: người nhập tự chốt là đủ để kích hoạt auto-return.
        await svc.ApproveDiagnosticResultAsync(
            fx.DiagStaffUserId,
            seeded.OrderCodes[0],
            new ApproveDiagnosticResultRequest("FINALIZE", "Người nhập tự chốt"));

        Db.ChangeTracker.Clear();
        var entry = await Db.QueueEntries.AsNoTracking()
            .SingleAsync(q => q.VisitId == seeded.VisitId && q.QueueType == "RETURN_CONSULTATION");
        Assert.Equal("AUTO_RETURN", entry.Source);
        Assert.Null(entry.PresenceConfirmedAt);
    }

    [Fact]
    public async Task Migration061_AppliesTwiceIdempotently()
    {
        if (!await Db.Database.CanConnectAsync())
        {
            return;
        }

        var repoRoot = ResolveRepoRoot();
        var sql = await File.ReadAllTextAsync(
            Path.Combine(repoRoot, "database", "migrations", "061_return_auto_presence.sql"));
        await Db.Database.ExecuteSqlRawAsync(sql);
        await Db.Database.ExecuteSqlRawAsync(sql);

        var columns = await ReadQueueEntryColumnsAsync();
        Assert.Contains("source", columns);
        Assert.Contains("presence_confirmed_at", columns);
        Assert.Contains(
            "ix_queue_entries_type_status_presence_confirmed",
            await ReadQueueEntryIndexesAsync());
    }

    [Fact]
    public async Task CancellingLastOptionalOrder_AfterMandatoryFinalized_CreatesAutoReturnEntry()
    {
        var fx = await CreateFixtureAsync();
        var seeded = await SeedVisitAsync(fx, orderCount: 2, presenceState: VisitPresenceStates.Present);

        // Keep order 2 IN_PROGRESS & optional so finalizing order 1 waits for order 2 to conclude or cancel
        var order2 = await Db.DiagnosticOrders.SingleAsync(o => o.OrderCode == seeded.OrderCodes[1]);
        order2.RequiredForConclusion = false;
        await Db.SaveChangesAsync();
        Db.ChangeTracker.Clear();

        await FinalizeAsync(fx, seeded.OrderCodes[0]);
        Db.ChangeTracker.Clear();
        Assert.False(await Db.QueueEntries.AsNoTracking()
            .AnyAsync(q => q.VisitId == seeded.VisitId && q.QueueType == "RETURN_CONSULTATION"));

        await using var scope = Factory.Services.CreateAsyncScope();
        var reviewSvc = scope.ServiceProvider.GetRequiredService<IDiagnosticOrderReviewService>();
        var cancelResp = await reviewSvc.CancelDiagnosticOrderAsync(
            fx.DiagStaffUserId,
            seeded.OrderCodes[1],
            new CancelDiagnosticOrderRequest(
                Reason: "Hủy kỹ thuật chỉ định tùy chọn do lỗi mẫu",
                TechnicalAbort: true));

        Assert.True(cancelResp.TransitionedToReturnConsultation);
        Db.ChangeTracker.Clear();
        var autoReturn = await Db.QueueEntries.AsNoTracking()
            .SingleAsync(q => q.VisitId == seeded.VisitId && q.QueueType == "RETURN_CONSULTATION");
        Assert.Equal("AUTO_RETURN", autoReturn.Source);
        var visit = await Db.Visits.AsNoTracking().SingleAsync(v => v.Id == seeded.VisitId);
        Assert.Equal("RETURN_CONSULTATION", visit.Status);
    }

    [Fact]
    public async Task ReturnScheduleAndReassign_EnforceCompletedOrderClosedVisitAndExpiredOrderGuards()
    {
        var fx = await CreateFixtureAsync();
        var seeded = await SeedVisitAsync(fx, orderCount: 2, presenceState: VisitPresenceStates.Present);

        await FinalizeAsync(fx, seeded.OrderCodes[0]);
        Db.ChangeTracker.Clear();

        var completedOrder = await Db.DiagnosticOrders.AsNoTracking().SingleAsync(o => o.OrderCode == seeded.OrderCodes[0]);
        var secondOrder = await Db.DiagnosticOrders.SingleAsync(o => o.OrderCode == seeded.OrderCodes[1]);
        var secondQueue = await Db.QueueEntries.SingleAsync(q => q.Id == secondOrder.QueueEntryId);

        // 1) VisitReturnScheduleService.CreateAsync rejects already COMPLETED/FINALIZED order (#1062)
        await using (var scope = Factory.Services.CreateAsyncScope())
        {
            var scheduleSvc = scope.ServiceProvider.GetRequiredService<IVisitReturnScheduleService>();
            var now = HospitalClock.GetNow(TimeProvider.System);
            await Assert.ThrowsAsync<ConflictException>(() =>
                scheduleSvc.CreateAsync(
                    fx.DiagStaffUserId,
                    new CreateVisitReturnScheduleRequest(
                        VisitId: seeded.VisitId.ToString(),
                        DiagnosticOrderId: completedOrder.Id.ToString(),
                        ExpectedResultAt: now.AddHours(2),
                        ScheduledReturnAt: now.AddHours(3))));
        }

        // Seed an alternate service point so ReassignAsync validates visit & expiry rules (#1063)
        var altSp = new QueueServicePoint
        {
            HospitalId = fx.HospitalId,
            RoomId = fx.DiagnosticRoomId,
            ServiceId = fx.DiagnosticServiceId,
            Name = "Điểm CLS dự phòng",
            PointType = "DIAGNOSTIC",
            IsActive = true,
        };
        Db.QueueServicePoints.Add(altSp);
        await Db.SaveChangesAsync();

        secondOrder.Status = "CONFIRMED";
        secondOrder.OrderedAt = HospitalClock.GetNow(TimeProvider.System).AddDays(-15);
        secondQueue.Status = "WAITING";
        secondQueue.StartedAt = null;
        await Db.SaveChangesAsync();

        await using (var scope = Factory.Services.CreateAsyncScope())
        {
            var routingSvc = scope.ServiceProvider.GetRequiredService<IDiagnosticOrderRoutingService>();
            // 2) Expired cross-day order blocked on ReassignAsync
            await Assert.ThrowsAsync<ConflictException>(() =>
                routingSvc.ReassignAsync(
                    fx.DiagStaffUserId,
                    secondOrder.OrderCode!,
                    new ReassignDiagnosticOrderRequest(
                        TargetServicePointId: altSp.Id,
                        Reason: "Điều phối sang phòng dự phòng")));
        }

        // 3) Terminal visit blocked on ReassignAsync
        secondOrder.OrderedAt = HospitalClock.GetNow(TimeProvider.System);
        var visit = await Db.Visits.SingleAsync(v => v.Id == seeded.VisitId);
        visit.Status = "COMPLETED";
        await Db.SaveChangesAsync();

        await using (var scope = Factory.Services.CreateAsyncScope())
        {
            var routingSvc = scope.ServiceProvider.GetRequiredService<IDiagnosticOrderRoutingService>();
            await Assert.ThrowsAsync<ConflictException>(() =>
                routingSvc.ReassignAsync(
                    fx.DiagStaffUserId,
                    secondOrder.OrderCode!,
                    new ReassignDiagnosticOrderRequest(
                        TargetServicePointId: altSp.Id,
                        Reason: "Điều phối khi lượt khám đã kết thúc")));
        }
    }

    private async Task<VisitJourneyDto?> BuildJourneyAsync(long visitId)
    {
        await using var scope = Factory.Services.CreateAsyncScope();
        var svc = scope.ServiceProvider.GetRequiredService<IVisitJourneyService>();
        var db = scope.ServiceProvider.GetRequiredService<MedFlow.Infrastructure.Persistence.MedFlowDbContext>();
        var visit = await db.Visits.AsNoTracking().SingleAsync(v => v.Id == visitId);
        return await svc.GetJourneyAsync(visit);
    }

    private async Task FinalizeAsync(Fixture fx, string orderCode)
    {
        await using var scope = Factory.Services.CreateAsyncScope();
        var svc = scope.ServiceProvider.GetRequiredService<IDiagnosticResultEntryService>();
        await svc.EnterDiagnosticResultAsync(
            fx.DiagStaffUserId,
            orderCode,
            new EnterDiagnosticResultRequest(
                ResultText: "Kết quả cận lâm sàng kiểm thử",
                Conclusion: "Đã đủ điều kiện kết luận",
                Status: "FINALIZED",
                IsFinalized: true,
                IsVerified: true));
    }

    private string GenerateToken(long userId, string email, params string[] roles)
    {
        using var scope = Factory.Services.CreateScope();
        var jwtService = scope.ServiceProvider.GetRequiredService<IJwtTokenService>();
        return jwtService.GenerateAccessToken(new User { Id = userId, Email = email }, roles).AccessToken;
    }

    private static HttpRequestMessage Authed(HttpMethod method, string url, string token, object? body = null)
    {
        var request = new HttpRequestMessage(method, url);
        if (body is not null)
        {
            request.Content = JsonContent.Create(body);
        }

        request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", token);
        return request;
    }

    private async Task<Fixture> CreateFixtureAsync(bool twoPersonService = false)
    {
        var suffix = Guid.NewGuid().ToString("N")[..8].ToUpperInvariant();
        var now = HospitalClock.GetNow(TimeProvider.System);
        var today = DateOnly.FromDateTime(now);

        var hospital = new Hospital
        {
            HospitalCode = $"RA{suffix}",
            Name = $"Bệnh viện Auto Return {suffix}",
            IsActive = true,
        };
        Db.Hospitals.Add(hospital);
        await Db.SaveChangesAsync();

        var dept = new Department
        {
            HospitalId = hospital.Id,
            DepartmentCode = $"RD{suffix}",
            Name = $"Khoa Auto Return {suffix}",
            IsActive = true,
        };
        Db.Departments.Add(dept);
        await Db.SaveChangesAsync();

        var diagnosticService = new Service
        {
            HospitalId = hospital.Id,
            DepartmentId = dept.Id,
            ServiceCode = $"XAR{suffix}",
            Name = $"Xét nghiệm Auto Return {suffix}",
            ServiceType = "DIAGNOSTIC",
            RequiresResultVerification = false,
            RequiresTwoPersonApproval = twoPersonService,
            IsActive = true,
        };
        var examinationService = new Service
        {
            HospitalId = hospital.Id,
            DepartmentId = dept.Id,
            ServiceCode = $"EAR{suffix}",
            Name = $"Khám Auto Return {suffix}",
            ServiceType = "EXAMINATION",
            IsActive = true,
        };
        Db.Services.AddRange(diagnosticService, examinationService);
        await Db.SaveChangesAsync();

        var diagnosticRoom = new HospitalRoom
        {
            HospitalId = hospital.Id,
            DepartmentId = dept.Id,
            RoomCode = $"DAR{suffix}",
            Name = $"Phòng CLS Auto Return {suffix}",
            RoomType = "DIAGNOSTIC",
            Capacity = 2,
            Status = "ACTIVE",
        };
        var examRoom = new HospitalRoom
        {
            HospitalId = hospital.Id,
            DepartmentId = dept.Id,
            RoomCode = $"EAR{suffix}",
            Name = $"Phòng khám Auto Return {suffix}",
            RoomType = "EXAMINATION",
            Location = "Tầng 2",
            Capacity = 2,
            Status = "ACTIVE",
        };
        Db.HospitalRooms.AddRange(diagnosticRoom, examRoom);
        await Db.SaveChangesAsync();

        var diagnosticPoint = new QueueServicePoint
        {
            HospitalId = hospital.Id,
            RoomId = diagnosticRoom.Id,
            ServiceId = diagnosticService.Id,
            PointType = "DIAGNOSTIC",
            Name = $"Điểm CLS Auto Return {suffix}",
            IsActive = true,
        };
        Db.QueueServicePoints.Add(diagnosticPoint);
        await Db.SaveChangesAsync();

        var doctorStaff = await AddStaffAsync(
            $"doc-{suffix}",
            $"DR{suffix}",
            dept.Id,
            hospital.Id,
            RoleNames.Doctor);
        var doctor = new Doctor
        {
            StaffId = doctorStaff.StaffId,
            HospitalId = hospital.Id,
            DoctorCode = $"DOCAR{suffix}",
            IsActive = true,
        };
        Db.Doctors.Add(doctor);
        await Db.SaveChangesAsync();

        var examPoint = new QueueServicePoint
        {
            HospitalId = hospital.Id,
            RoomId = examRoom.Id,
            DoctorId = doctor.Id,
            PointType = "DOCTOR",
            Name = $"Điểm khám Auto Return {suffix}",
            IsActive = true,
        };
        Db.QueueServicePoints.Add(examPoint);
        await Db.SaveChangesAsync();

        var patientUser = new User
        {
            Email = $"par-{suffix}@medflow.test",
            AccountStatus = AccountStatus.ACTIVE,
        };
        Db.Users.Add(patientUser);
        await Db.SaveChangesAsync();
        var patient = new Patient
        {
            UserId = patientUser.Id,
            PatientCode = $"PAR{suffix}",
            FullName = $"Bệnh nhân Auto Return {suffix}",
            Gender = "FEMALE",
            Status = "ACTIVE",
        };
        Db.Patients.Add(patient);
        await Db.SaveChangesAsync();

        var reception = await AddStaffWithRoleAsync(
            $"rec-{suffix}",
            $"RAR{suffix}",
            dept.Id,
            hospital.Id,
            RoleNames.Reception,
            PermissionCodes.QueueManage,
            PermissionCodes.VisitAssign,
            PermissionCodes.QueueEnroll,
            PermissionCodes.PatientCheckin);

        var hospitalAdmin = await AddStaffWithRoleAsync(
            $"adm-{suffix}",
            $"AAR{suffix}",
            dept.Id,
            hospital.Id,
            RoleNames.HospitalAdmin,
            PermissionCodes.QueueManage,
            PermissionCodes.VisitAssign);

        var diag1 = await AddStaffWithRoleAsync(
            $"dg1-{suffix}",
            $"DGAR1{suffix}",
            dept.Id,
            hospital.Id,
            RoleNames.DiagnosticStaff,
            PermissionCodes.DiagnosticResultWrite,
            PermissionCodes.DiagnosticOrder,
            PermissionCodes.QueueManage);
        var diag2 = await AddStaffWithRoleAsync(
            $"dg2-{suffix}",
            $"DGAR2{suffix}",
            dept.Id,
            hospital.Id,
            RoleNames.DiagnosticStaff,
            PermissionCodes.DiagnosticResultWrite,
            PermissionCodes.DiagnosticOrder,
            PermissionCodes.QueueManage);
        var diag3 = await AddStaffWithRoleAsync(
            $"dg3-{suffix}",
            $"DGAR3{suffix}",
            dept.Id,
            hospital.Id,
            RoleNames.DiagnosticStaff,
            PermissionCodes.DiagnosticResultWrite,
            PermissionCodes.DiagnosticOrder,
            PermissionCodes.QueueManage);

        foreach (var diagStaffId in new[] { diag1.StaffId, diag2.StaffId, diag3.StaffId })
        {
            Db.DiagnosticStaffAssignments.Add(new DiagnosticStaffAssignment
            {
                StaffId = diagStaffId,
                ServicePointId = diagnosticPoint.Id,
                HospitalId = hospital.Id,
                EffectiveFrom = today,
                IsActive = true,
                CreatedAt = now,
            });
        }

        await Db.SaveChangesAsync();

        return new Fixture(
            HospitalId: hospital.Id,
            DepartmentId: dept.Id,
            PatientId: patient.Id,
            DoctorId: doctor.Id,
            ExamRoomId: examRoom.Id,
            ExamServicePointId: examPoint.Id,
            DiagnosticServiceId: diagnosticService.Id,
            ExaminationServiceId: examinationService.Id,
            DiagnosticRoomId: diagnosticRoom.Id,
            DiagnosticServicePointId: diagnosticPoint.Id,
            ReceptionUserId: reception.UserId,
            ReceptionEmail: reception.Email,
            HospitalAdminUserId: hospitalAdmin.UserId,
            HospitalAdminEmail: hospitalAdmin.Email,
            DiagStaffUserId: diag1.UserId,
            DiagStaffUserId2: diag2.UserId,
            DiagStaffUserId3: diag3.UserId);
    }

    private async Task<SeededVisit> SeedVisitAsync(
        Fixture fx,
        int orderCount,
        string presenceState = VisitPresenceStates.Present,
        bool missingContext = false,
        bool legacyFinalizedResult = false)
    {
        var suffix = Guid.NewGuid().ToString("N")[..8].ToUpperInvariant();
        var now = HospitalClock.GetNow(TimeProvider.System);
        var today = DateOnly.FromDateTime(now);

        var visit = new Visit
        {
            VisitCode = $"VIS-AR-{suffix}",
            PatientId = fx.PatientId,
            AssignedDoctorId = missingContext ? null : fx.DoctorId,
            ExaminationRoomId = missingContext ? null : fx.ExamRoomId,
            CheckedInAt = now.AddMinutes(-30),
            CheckedInByStaffId = null,
            Status = legacyFinalizedResult ? "AWAITING_RESULTS" : "AWAITING_DIAGNOSTIC",
            LastPresentDate = today,
            LastResumedAt = now.AddMinutes(-30),
            PresenceState = presenceState,
            PresenceSessionNo = 1,
        };
        Db.Visits.Add(visit);
        await Db.SaveChangesAsync();

        Db.VisitCharges.Add(VisitCharge.CreateExamination(
            visit.Id,
            fx.ExaminationServiceId,
            unitPrice: 0m,
            createdAtLocal: now,
            waived: true));
        await Db.SaveChangesAsync();

        var orderCodes = new List<string>();
        for (var index = 0; index < orderCount; index++)
        {
            var queueEntry = new QueueEntry
            {
                VisitId = visit.Id,
                ServicePointId = fx.DiagnosticServicePointId,
                CurrentServicePointId = fx.DiagnosticServicePointId,
                QueueDate = today,
                QueueNumber = 500 + index,
                QueueType = "DIAGNOSTIC",
                Status = "IN_PROGRESS",
                PresenceStatus = "PRESENT",
                ArrivalClass = "WALK_IN",
                ManualPriority = "NORMAL",
                ArrivedAt = now.AddMinutes(-20),
                ReadyAt = now.AddMinutes(-20),
                CalledAt = now.AddMinutes(-15),
                StartedAt = now.AddMinutes(-10),
                StateVersion = 1,
            };
            Db.QueueEntries.Add(queueEntry);
            await Db.SaveChangesAsync();

            var order = new DiagnosticOrder
            {
                OrderCode = $"DIA-AR-{suffix}-{index + 1}",
                VisitId = visit.Id,
                ServiceId = fx.DiagnosticServiceId,
                QueueEntryId = queueEntry.Id,
                Status = legacyFinalizedResult ? "COMPLETED" : "IN_PROGRESS",
                SelectionStatus = DiagnosticSelectionStatuses.Accepted,
                AssignedServicePointId = fx.DiagnosticServicePointId,
                OrderedAt = now.AddMinutes(-25),
                RequiredForConclusion = true,
                Priority = "NORMAL",
                SequenceNo = index + 1,
            };
            Db.DiagnosticOrders.Add(order);
            await Db.SaveChangesAsync();

            queueEntry.DiagnosticOrderId = order.Id;
            await Db.SaveChangesAsync();

            Db.VisitCharges.Add(VisitCharge.CreateDiagnostic(
                visit.Id,
                order.Id,
                fx.DiagnosticServiceId,
                unitPrice: 0m,
                createdAtLocal: now,
                waived: true));
            await Db.SaveChangesAsync();

            if (legacyFinalizedResult)
            {
                var result = new DiagnosticResult
                {
                    DiagnosticOrderId = order.Id,
                    Status = "FINALIZED",
                    FinalizedAt = now.AddMinutes(-5),
                };
                Db.DiagnosticResults.Add(result);
                await Db.SaveChangesAsync();
                Db.DiagnosticResultVersions.Add(new DiagnosticResultVersion
                {
                    DiagnosticResultId = result.Id,
                    VersionNo = 1,
                    ResultText = "Kết quả legacy đã kết luận",
                    Conclusion = "Bình thường",
                    EnteredByStaffId = null,
                    EnteredAt = now.AddMinutes(-6),
                    IsFinalized = true,
                    VerifiedByStaffId = null,
                    VerifiedAt = now.AddMinutes(-5),
                });
                await Db.SaveChangesAsync();
            }

            orderCodes.Add(order.OrderCode!);
        }

        return new SeededVisit(visit.Id, orderCodes);
    }

    private async Task<StaffIdentity> AddStaffWithRoleAsync(
        string emailPrefix,
        string staffCode,
        long departmentId,
        long hospitalId,
        string roleCode,
        params string[] permissionCodes)
    {
        var role = await Db.Roles.AsNoTracking().FirstAsync(r => r.Code == roleCode);
        foreach (var code in permissionCodes)
        {
            var exists = await (
                    from rolePermission in Db.RolePermissions.AsNoTracking()
                    join permission in Db.Permissions.AsNoTracking() on rolePermission.PermissionId equals permission.Id
                    where rolePermission.RoleId == role.Id && permission.Code == code
                    select rolePermission.RoleId)
                .AnyAsync();
            if (!exists)
            {
                var permission = await Db.Permissions.AsNoTracking().FirstAsync(p => p.Code == code);
                Db.RolePermissions.Add(new RolePermission { RoleId = role.Id, PermissionId = permission.Id });
                await Db.SaveChangesAsync();
            }
        }

        var identity = await AddStaffAsync(emailPrefix, staffCode, departmentId, hospitalId, roleCode);
        return new StaffIdentity(identity.UserId, identity.StaffId, $"{emailPrefix}@medflow.test");
    }

    private async Task<(long UserId, long StaffId)> AddStaffAsync(
        string emailPrefix,
        string staffCode,
        long departmentId,
        long hospitalId,
        string roleCode)
    {
        var role = await Db.Roles.AsNoTracking().FirstAsync(r => r.Code == roleCode);
        var user = new User
        {
            Email = $"{emailPrefix}@medflow.test",
            AccountStatus = AccountStatus.ACTIVE,
        };
        Db.Users.Add(user);
        await Db.SaveChangesAsync();
        Db.UserRoles.Add(new UserRole { UserId = user.Id, RoleId = role.Id });
        var staff = new Staff
        {
            UserId = user.Id,
            HospitalId = hospitalId,
            DepartmentId = departmentId,
            StaffCode = staffCode,
            FullName = $"Nhân sự {staffCode}",
            Status = "ACTIVE",
        };
        Db.Staff.Add(staff);
        await Db.SaveChangesAsync();
        return (user.Id, staff.Id);
    }

    private async Task<HashSet<string>> ReadQueueEntryColumnsAsync()
    {
        var names = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        var connection = Db.Database.GetDbConnection();
        if (connection.State != ConnectionState.Open)
        {
            await connection.OpenAsync();
        }

        await using var command = connection.CreateCommand();
        command.CommandText =
            "SELECT column_name FROM information_schema.columns WHERE table_name = 'queue_entries'";
        await using var reader = await command.ExecuteReaderAsync();
        while (await reader.ReadAsync())
        {
            names.Add(reader.GetString(0));
        }

        return names;
    }

    private async Task<HashSet<string>> ReadQueueEntryIndexesAsync()
    {
        var names = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        var connection = Db.Database.GetDbConnection();
        if (connection.State != ConnectionState.Open)
        {
            await connection.OpenAsync();
        }

        await using var command = connection.CreateCommand();
        command.CommandText = "SELECT indexname FROM pg_indexes WHERE tablename = 'queue_entries'";
        await using var reader = await command.ExecuteReaderAsync();
        while (await reader.ReadAsync())
        {
            names.Add(reader.GetString(0));
        }

        return names;
    }

    private static string ResolveRepoRoot()
    {
        var directory = new DirectoryInfo(AppContext.BaseDirectory);
        while (directory is not null)
        {
            if (Directory.Exists(Path.Combine(directory.FullName, "database", "migrations")))
            {
                return directory.FullName;
            }

            directory = directory.Parent;
        }

        throw new InvalidOperationException("Cannot locate repository root.");
    }

    private sealed record Fixture(
        long HospitalId,
        long DepartmentId,
        long PatientId,
        long DoctorId,
        long ExamRoomId,
        long ExamServicePointId,
        long DiagnosticServiceId,
        long ExaminationServiceId,
        long DiagnosticRoomId,
        long DiagnosticServicePointId,
        long ReceptionUserId,
        string ReceptionEmail,
        long HospitalAdminUserId,
        string HospitalAdminEmail,
        long DiagStaffUserId,
        long DiagStaffUserId2,
        long DiagStaffUserId3);

    private sealed record SeededVisit(long VisitId, IReadOnlyList<string> OrderCodes);

    private sealed record StaffIdentity(long UserId, long StaffId, string Email);
}
