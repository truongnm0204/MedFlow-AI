using System.Net;
using MedFlow.Application.Common.Time;
using MedFlow.Application.DTOs.Visits;
using MedFlow.Application.Interfaces.Services;
using MedFlow.Application.Services.SystemAdmin;
using MedFlow.Application.Services.Visits;
using MedFlow.Domain.Constants;
using MedFlow.Domain.Entities;
using MedFlow.Domain.Enums;
using MedFlow.Domain.Exceptions;
using MedFlow.Infrastructure.Persistence;
using Microsoft.EntityFrameworkCore;
using Npgsql;
using Xunit;

namespace MedFlow.IntegrationTests.Visits;

/// <summary>
/// G5 #873/#874 real-PostgreSQL verification. One fresh database per test class created by applying
/// every migration file (002..034 + 042) from scratch; tests then use unique hospitals/visits.
/// </summary>
public sealed class VisitReturnScheduleAndQueueDayClosePostgresTests
    : IClassFixture<G5FreshDatabaseFixture>
{
    private static readonly DateTime BaseLocalTime =
        new(2026, 11, 10, 9, 0, 0, DateTimeKind.Unspecified);

    private readonly G5FreshDatabaseFixture _fixture;

    public VisitReturnScheduleAndQueueDayClosePostgresTests(G5FreshDatabaseFixture fixture)
    {
        _fixture = fixture;
    }

    // =========================================================================
    // Migration 042 + RBAC catalog
    // =========================================================================

    [Fact]
    public async Task Migration042_FreshApplyIsIdempotent_GrantsPermission_AndCatalogMapsMetadata()
    {
        var migrationSql = await File.ReadAllTextAsync(
            Path.Combine(ResolveRepoRoot(), "database", "migrations",
                "042_visit_return_schedules_and_queue_day_close.sql"));

        await ExecuteSqlAsync(_fixture.ConnectionString, migrationSql);
        await ExecuteSqlAsync(_fixture.ConnectionString, migrationSql);

        await using var db = CreateDbContext();
        var seed = await SeedAsync(db, BaseLocalTime);

        var visitColumns = await db.Database
            .SqlQuery<string>($"""
                SELECT column_name AS "Value"
                FROM information_schema.columns
                WHERE table_schema = 'public'
                  AND table_name = 'visits'
                  AND column_name IN ('return_incomplete_at', 'return_incomplete_reason')
                """)
            .ToListAsync();
        Assert.Contains("return_incomplete_at", visitColumns);
        Assert.Contains("return_incomplete_reason", visitColumns);

        var permissionId = await db.Permissions
            .AsNoTracking()
            .Where(p => p.Code == PermissionCodes.VisitReturnSchedule)
            .Select(p => p.Id)
            .SingleAsync();

        var grantedRoleCodes = await (
            from rp in db.RolePermissions.AsNoTracking()
            join r in db.Roles.AsNoTracking() on rp.RoleId equals r.Id
            where rp.PermissionId == permissionId
            select r.Code)
            .ToListAsync();
        Assert.Contains(RoleNames.DiagnosticStaff, grantedRoleCodes);
        Assert.Contains(RoleNames.Reception, grantedRoleCodes);

        await Assert.ThrowsAsync<PostgresException>(() => ExecuteSqlAsync(
            _fixture.ConnectionString,
            $"""
            INSERT INTO "visit_return_schedules"
              ("hospital_id", "visit_id", "schedule_code", "expected_result_at", "scheduled_return_at", "status", "created_at")
            VALUES
              ({seed.HospitalId}, {seed.VisitId}, 'BAD-{Guid.NewGuid():N}', now(), now() + interval '1 day', 'BOGUS', now());
            """));

        await Assert.ThrowsAsync<PostgresException>(() => ExecuteSqlAsync(
            _fixture.ConnectionString,
            $"""
            INSERT INTO "visit_return_schedules"
              ("hospital_id", "visit_id", "schedule_code", "expected_result_at", "scheduled_return_at", "status", "created_at")
            VALUES
              ({seed.HospitalId}, {seed.VisitId}, 'DUP-A-{Guid.NewGuid():N}', now(), now() + interval '1 day', 'SCHEDULED', now()),
              ({seed.HospitalId}, {seed.VisitId}, 'DUP-B-{Guid.NewGuid():N}', now(), now() + interval '1 day', 'SCHEDULED', now());
            """));

        var systemAdminUserId = await CreateUserWithRoleAsync(
            db,
            $"g5-admin-{Guid.NewGuid():N}@medflow.test",
            RoleNames.SystemAdmin,
            hospitalId: null);

        var catalogService = new RoleCatalogService(db, new MutableTimeProvider(BaseLocalTime));
        var catalog = await catalogService.GetRolePermissionsCatalogAsync(systemAdminUserId);
        var permission = Assert.Single(
            catalog.Permissions,
            p => p.Code == PermissionCodes.VisitReturnSchedule);
        Assert.Equal("Lập phiếu hẹn trả kết quả CLS", permission.Name);
        Assert.Equal("Cận lâm sàng", permission.Module);
    }

    // =========================================================================
    // #873 state machine + ticket
    // =========================================================================

    [Fact]
    public async Task ScheduleRescheduleArriveNoShow_EnforcesStateMachine_AndAudit()
    {
        await using var db = CreateDbContext();
        var seed = await SeedAsync(db, BaseLocalTime);
        var clock = new MutableTimeProvider(BaseLocalTime);
        var service = new VisitReturnScheduleService(db, clock);
        var doctorUserId = seed.DoctorUserId;

        var expectedResultAt = BaseLocalTime.AddDays(2).AddHours(8);
        var scheduledReturnAt = BaseLocalTime.AddDays(3).AddHours(8);

        var created = await service.CreateAsync(
            seed.DiagnosticStaffUserId,
            new CreateVisitReturnScheduleRequest(
                seed.VisitId.ToString(),
                seed.OrderId.ToString(),
                expectedResultAt,
                scheduledReturnAt,
                "Nhịn ăn sáng trước khi lấy máu.",
                "Hẹn trả kết quả buổi sáng."));

        Assert.Equal(VisitReturnScheduleStatuses.Scheduled, created.Status);
        Assert.StartsWith("RTS-", created.ScheduleCode);
        Assert.Equal(expectedResultAt, created.ExpectedResultAt);
        Assert.Equal(scheduledReturnAt, created.ScheduledReturnAt);
        Assert.Equal(seed.DiagnosticStaffUserId, created.CreatedByUserId);
        Assert.Equal(scheduledReturnAt.AddDays(7), created.IncompleteDeadline);
        Assert.False(created.IsIncompleteDue);

        var auditCount = await db.AuditLogs.AsNoTracking()
            .CountAsync(a => a.Action == VisitReturnScheduleService.CreatedAction && a.EntityId == null);
        Assert.True(auditCount >= 1);

        await Assert.ThrowsAsync<ConflictException>(() => service.CreateAsync(
            seed.DiagnosticStaffUserId,
            new CreateVisitReturnScheduleRequest(
                seed.VisitId.ToString(),
                seed.OrderId.ToString(),
                expectedResultAt,
                scheduledReturnAt)));

        var rescheduledAt = BaseLocalTime.AddDays(5).AddHours(8);
        var rescheduled = await service.RescheduleAsync(
            seed.ReceptionUserId,
            created.ScheduleCode,
            new RescheduleVisitReturnScheduleRequest(
                rescheduledAt,
                ExpectedResultAt: BaseLocalTime.AddDays(4).AddHours(8),
                Reason: "Bác sĩ hội chẩn chuyển lịch."));

        Assert.Equal(VisitReturnScheduleStatuses.Rescheduled, rescheduled.Status);
        Assert.Equal(1, rescheduled.RescheduleCount);
        Assert.Equal(rescheduledAt, rescheduled.ScheduledReturnAt);

        var arrived = await service.ArriveAsync(
            seed.ReceptionUserId,
            created.ScheduleCode,
            new ArriveVisitReturnScheduleRequest("Bệnh nhân có mặt."));
        Assert.Equal(VisitReturnScheduleStatuses.Arrived, arrived.Status);
        Assert.NotNull(arrived.ArrivedAt);

        var visitAfterArrive = await db.Visits.AsNoTracking().SingleAsync(v => v.Id == seed.VisitId);
        Assert.Equal(VisitPresenceStates.Present, visitAfterArrive.PresenceState);
        Assert.Equal(DateOnly.FromDateTime(BaseLocalTime), visitAfterArrive.LastPresentDate);

        await Assert.ThrowsAsync<ConflictException>(() => service.ArriveAsync(
            seed.ReceptionUserId,
            created.ScheduleCode));

        var second = await service.CreateAsync(
            seed.DiagnosticStaffUserId,
            new CreateVisitReturnScheduleRequest(
                seed.VisitId.ToString(),
                seed.OrderId.ToString(),
                BaseLocalTime.AddDays(1),
                BaseLocalTime.AddDays(2)));

        await Assert.ThrowsAsync<ConflictException>(() => service.MarkNoShowAsync(
            seed.ReceptionUserId,
            second.ScheduleCode));

        clock.SetLocal(BaseLocalTime.AddDays(2).AddHours(1));
        var noShow = await service.MarkNoShowAsync(
            seed.ReceptionUserId,
            second.ScheduleCode,
            new MarkVisitReturnScheduleNoShowRequest("Bệnh nhân không đến."));
        Assert.Equal(VisitReturnScheduleStatuses.NoShow, noShow.Status);
        Assert.NotNull(noShow.NoShowAt);

        await Assert.ThrowsAsync<ForbiddenException>(() => service.GetAsync(
            doctorUserId,
            second.ScheduleCode));
    }

    // =========================================================================
    // #1007 huỷ phiếu hẹn trả kết quả
    // =========================================================================

    [Fact]
    public async Task Cancel_ScheduledAndRescheduled_Succeeds_WithCancelledFieldsAndAudit()
    {
        await using var db = CreateDbContext();
        var seed = await SeedAsync(db, BaseLocalTime);
        var service = new VisitReturnScheduleService(db, new MutableTimeProvider(BaseLocalTime));

        // Ca 1: huỷ phiếu SCHEDULED.
        var scheduled = await service.CreateAsync(
            seed.DiagnosticStaffUserId,
            new CreateVisitReturnScheduleRequest(
                seed.VisitId.ToString(),
                seed.OrderId.ToString(),
                BaseLocalTime.AddDays(1),
                BaseLocalTime.AddDays(2)));

        var cancelled = await service.CancelAsync(
            seed.ReceptionUserId,
            scheduled.ScheduleCode,
            new CancelVisitReturnScheduleRequest("Bệnh nhân xin huỷ hẹn vì chuyển tỉnh.", "Đã gọi xác nhận"),
            ipAddress: "127.0.0.1");

        Assert.Equal(VisitReturnScheduleStatuses.Cancelled, cancelled.Status);
        Assert.NotNull(cancelled.CancelledAt);
        Assert.Equal(BaseLocalTime, cancelled.CancelledAt!.Value);
        Assert.Equal("Bệnh nhân xin huỷ hẹn vì chuyển tỉnh.", cancelled.CancellationReason);

        var dbRow = await db.VisitReturnSchedules.AsNoTracking().SingleAsync(s => s.Id == scheduled.Id);
        Assert.Equal(VisitReturnScheduleStatuses.Cancelled, dbRow.Status);
        Assert.Equal(seed.ReceptionUserId, dbRow.CancelledByUserId);
        Assert.Equal(BaseLocalTime, dbRow.CancelledAt);
        Assert.Equal(2, dbRow.Version);

        var audit = await db.AuditLogs.AsNoTracking()
            .Where(a => a.Action == VisitReturnScheduleService.CancelledAction &&
                        a.EntityId == scheduled.Id.ToString(System.Globalization.CultureInfo.InvariantCulture))
            .SingleAsync();
        Assert.Equal(seed.ReceptionUserId, audit.ActorUserId);
        Assert.Equal(seed.HospitalId, audit.HospitalId);
        Assert.Contains("\"previousStatus\": \"SCHEDULED\"", audit.ChangeData!, StringComparison.Ordinal);
        Assert.Contains("Bệnh nhân xin huỷ hẹn", audit.ChangeData!, StringComparison.Ordinal);

        // Ca 2: huỷ phiếu RESCHEDULED — cũng được phép.
        var second = await service.CreateAsync(
            seed.DiagnosticStaffUserId,
            new CreateVisitReturnScheduleRequest(
                seed.VisitId.ToString(),
                seed.OrderId.ToString(),
                BaseLocalTime.AddDays(1),
                BaseLocalTime.AddDays(2)));
        var rescheduled = await service.RescheduleAsync(
            seed.ReceptionUserId,
            second.ScheduleCode,
            new RescheduleVisitReturnScheduleRequest(BaseLocalTime.AddDays(4)));
        Assert.Equal(VisitReturnScheduleStatuses.Rescheduled, rescheduled.Status);

        var cancelledRescheduled = await service.CancelAsync(
            seed.ReceptionUserId,
            second.Id.ToString(),
            new CancelVisitReturnScheduleRequest("Bác sĩ đổi phác đồ, không cần trả kết quả."));
        Assert.Equal(VisitReturnScheduleStatuses.Cancelled, cancelledRescheduled.Status);
        Assert.NotNull(cancelledRescheduled.CancelledAt);

        var secondAudit = await db.AuditLogs.AsNoTracking()
            .Where(a => a.Action == VisitReturnScheduleService.CancelledAction &&
                        a.EntityId == second.Id.ToString(System.Globalization.CultureInfo.InvariantCulture))
            .SingleAsync();
        Assert.Contains("\"previousStatus\": \"RESCHEDULED\"", secondAudit.ChangeData!, StringComparison.Ordinal);

        // Lập phiếu mới sau khi huỷ: unique index active không còn chặn.
        var recreated = await service.CreateAsync(
            seed.DiagnosticStaffUserId,
            new CreateVisitReturnScheduleRequest(
                seed.VisitId.ToString(),
                seed.OrderId.ToString(),
                BaseLocalTime.AddDays(1),
                BaseLocalTime.AddDays(2)));
        Assert.Equal(VisitReturnScheduleStatuses.Scheduled, recreated.Status);
    }

    [Fact]
    public async Task Cancel_TerminalStates_ThrowsConflictInvalidState()
    {
        await using var db = CreateDbContext();
        var seed = await SeedAsync(db, BaseLocalTime);
        var clock = new MutableTimeProvider(BaseLocalTime);
        var service = new VisitReturnScheduleService(db, clock);

        // ARRIVED: tạo + arrive rồi huỷ -> 409 [INVALID_STATE].
        var arrivedSchedule = await service.CreateAsync(
            seed.DiagnosticStaffUserId,
            new CreateVisitReturnScheduleRequest(
                seed.VisitId.ToString(),
                seed.OrderId.ToString(),
                BaseLocalTime.AddDays(1),
                BaseLocalTime.AddDays(2)));
        await service.ArriveAsync(seed.ReceptionUserId, arrivedSchedule.ScheduleCode);

        var ex = await Assert.ThrowsAsync<ConflictException>(() => service.CancelAsync(
            seed.ReceptionUserId,
            arrivedSchedule.ScheduleCode,
            new CancelVisitReturnScheduleRequest("Thử huỷ phiếu đã arrive.")));
        Assert.Contains("[INVALID_STATE]", ex.Message, StringComparison.Ordinal);

        var unchanged = await db.VisitReturnSchedules.AsNoTracking().SingleAsync(s => s.Id == arrivedSchedule.Id);
        Assert.Equal(VisitReturnScheduleStatuses.Arrived, unchanged.Status);
        Assert.Null(unchanged.CancelledAt);

        // CANCELLED: huỷ lần 2 -> 409 (không idempotent-200 vì huỷ là hành động có lý do bắt buộc).
        var seed2 = await SeedAsync(db, BaseLocalTime);
        var toCancel = await service.CreateAsync(
            seed2.DiagnosticStaffUserId,
            new CreateVisitReturnScheduleRequest(
                seed2.VisitId.ToString(),
                seed2.OrderId.ToString(),
                BaseLocalTime.AddDays(1),
                BaseLocalTime.AddDays(2)));
        await service.CancelAsync(
            seed2.ReceptionUserId,
            toCancel.ScheduleCode,
            new CancelVisitReturnScheduleRequest("Huỷ hợp lệ lần đầu."));

        var exTwice = await Assert.ThrowsAsync<ConflictException>(() => service.CancelAsync(
            seed2.ReceptionUserId,
            toCancel.ScheduleCode,
            new CancelVisitReturnScheduleRequest("Huỷ lần hai phải bị chặn.")));
        Assert.Contains("[INVALID_STATE]", exTwice.Message, StringComparison.Ordinal);

        // INCOMPLETE: phiếu đã quá hạn bị sweep đánh dấu -> không huỷ được.
        var seed3 = await SeedAsync(db, BaseLocalTime);
        var incompleteSeed = await InsertScheduleAsync(
            db,
            seed3,
            BaseLocalTime.AddDays(-8),
            expectedResultAt: BaseLocalTime.AddDays(-9),
            status: VisitReturnScheduleStatuses.Scheduled);
        await service.ProcessDueSchedulesAsync(BaseLocalTime);
        var incompleteRow = await db.VisitReturnSchedules.AsNoTracking().SingleAsync(s => s.Id == incompleteSeed.Id);
        Assert.Equal(VisitReturnScheduleStatuses.Incomplete, incompleteRow.Status);

        var exIncomplete = await Assert.ThrowsAsync<ConflictException>(() => service.CancelAsync(
            seed3.ReceptionUserId,
            incompleteSeed.ScheduleCode,
            new CancelVisitReturnScheduleRequest("Phiếu incomplete không huỷ được.")));
        Assert.Contains("[INVALID_STATE]", exIncomplete.Message, StringComparison.Ordinal);

        // Không thay đổi gì sau các lần huỷ thất bại.
        var finalRow = await db.VisitReturnSchedules.AsNoTracking().SingleAsync(s => s.Id == incompleteSeed.Id);
        Assert.Equal(VisitReturnScheduleStatuses.Incomplete, finalRow.Status);
        Assert.Null(finalRow.CancelledAt);
    }

    [Fact]
    public async Task Cancel_MissingReason_ThrowsValidation_AndWrongRoleForbidden()
    {
        await using var db = CreateDbContext();
        var seed = await SeedAsync(db, BaseLocalTime);
        var service = new VisitReturnScheduleService(db, new MutableTimeProvider(BaseLocalTime));

        var created = await service.CreateAsync(
            seed.DiagnosticStaffUserId,
            new CreateVisitReturnScheduleRequest(
                seed.VisitId.ToString(),
                seed.OrderId.ToString(),
                BaseLocalTime.AddDays(1),
                BaseLocalTime.AddDays(2)));

        // Thiếu/trống reason -> ValidationException (400).
        await Assert.ThrowsAsync<ValidationException>(() => service.CancelAsync(
            seed.ReceptionUserId,
            created.ScheduleCode,
            new CancelVisitReturnScheduleRequest(null)));
        await Assert.ThrowsAsync<ValidationException>(() => service.CancelAsync(
            seed.ReceptionUserId,
            created.ScheduleCode,
            new CancelVisitReturnScheduleRequest("   ")));

        // Sai quyền (bác sĩ) -> ForbiddenException (403), phiếu không đổi.
        await Assert.ThrowsAsync<ForbiddenException>(() => service.CancelAsync(
            seed.DoctorUserId,
            created.ScheduleCode,
            new CancelVisitReturnScheduleRequest("Bác sĩ không được huỷ.")));

        var unchanged = await db.VisitReturnSchedules.AsNoTracking().SingleAsync(s => s.Id == created.Id);
        Assert.Equal(VisitReturnScheduleStatuses.Scheduled, unchanged.Status);
        Assert.Null(unchanged.CancelledAt);

        var noCancelAudit = await db.AuditLogs.AsNoTracking()
            .CountAsync(a =>
                a.Action == VisitReturnScheduleService.CancelledAction &&
                a.EntityId == created.Id.ToString(System.Globalization.CultureInfo.InvariantCulture));
        Assert.Equal(0, noCancelAudit);
    }

    [Fact]
    public async Task Sweep_ClosesActiveSchedulesOfTerminalVisits_KeepsArrived_AndIsIdempotent()
    {
        await using var db = CreateDbContext();
        var nowLocal = BaseLocalTime;
        var service = new VisitReturnScheduleService(db, new MutableTimeProvider(nowLocal));

        // Visit COMPLETED + phiếu SCHEDULED -> sweep phải đóng phiếu (CANCELLED, actor hệ thống).
        var completedSeed = await SeedAsync(db, nowLocal);
        var completedVisit = await db.Visits.SingleAsync(v => v.Id == completedSeed.VisitId);
        completedVisit.Status = "COMPLETED";
        completedVisit.CompletedAt = nowLocal.AddHours(-1);
        await db.SaveChangesAsync();
        var activeOfCompleted = await InsertScheduleAsync(
            db,
            completedSeed,
            nowLocal.AddDays(2),
            expectedResultAt: nowLocal.AddDays(1),
            status: VisitReturnScheduleStatuses.Scheduled);

        // Visit COMPLETED + phiếu RESCHEDULED -> cũng đóng.
        var rescheduledSeed = await SeedAsync(db, nowLocal);
        var rescheduledVisit = await db.Visits.SingleAsync(v => v.Id == rescheduledSeed.VisitId);
        rescheduledVisit.Status = "COMPLETED";
        rescheduledVisit.CompletedAt = nowLocal.AddHours(-1);
        await db.SaveChangesAsync();
        var rescheduledOfCompleted = await InsertScheduleAsync(
            db,
            rescheduledSeed,
            nowLocal.AddDays(3),
            expectedResultAt: nowLocal.AddDays(2),
            status: VisitReturnScheduleStatuses.Rescheduled);

        // Visit COMPLETED + phiếu ARRIVED -> giữ nguyên (sự kiện quay lại đã xảy ra).
        var arrivedSeed = await SeedAsync(db, nowLocal);
        var arrivedVisit = await db.Visits.SingleAsync(v => v.Id == arrivedSeed.VisitId);
        arrivedVisit.Status = "COMPLETED";
        arrivedVisit.CompletedAt = nowLocal.AddHours(-1);
        await db.SaveChangesAsync();
        var arrivedOfCompleted = await InsertScheduleAsync(
            db,
            arrivedSeed,
            nowLocal.AddDays(2),
            expectedResultAt: nowLocal.AddDays(1),
            status: VisitReturnScheduleStatuses.Arrived);

        await service.ProcessDueSchedulesAsync(nowLocal);

        var closedScheduled = await db.VisitReturnSchedules.AsNoTracking().SingleAsync(s => s.Id == activeOfCompleted.Id);
        Assert.Equal(VisitReturnScheduleStatuses.Cancelled, closedScheduled.Status);
        Assert.NotNull(closedScheduled.CancelledAt);
        Assert.Null(closedScheduled.CancelledByUserId);
        Assert.Contains("lượt khám đã kết thúc", closedScheduled.CancellationReason!, StringComparison.Ordinal);

        var closedRescheduled = await db.VisitReturnSchedules.AsNoTracking().SingleAsync(s => s.Id == rescheduledOfCompleted.Id);
        Assert.Equal(VisitReturnScheduleStatuses.Cancelled, closedRescheduled.Status);

        var keptArrived = await db.VisitReturnSchedules.AsNoTracking().SingleAsync(s => s.Id == arrivedOfCompleted.Id);
        Assert.Equal(VisitReturnScheduleStatuses.Arrived, keptArrived.Status);
        Assert.Null(keptArrived.CancelledAt);

        // Audit đầy đủ cho cả hai phiếu bị đóng (previousStatus + trigger).
        var closeAudits = await db.AuditLogs.AsNoTracking()
            .Where(a => a.Action == VisitReturnScheduleService.CancelledAction)
            .ToListAsync();
        Assert.True(closeAudits.Count >= 2);
        var auditForScheduled = closeAudits.Single(a =>
            a.EntityId == activeOfCompleted.Id.ToString(System.Globalization.CultureInfo.InvariantCulture));
        Assert.Null(auditForScheduled.ActorUserId);
        Assert.Contains("\"previousStatus\": \"SCHEDULED\"", auditForScheduled.ChangeData!, StringComparison.Ordinal);
        Assert.Contains("SWEEP_TERMINAL_VISIT", auditForScheduled.ChangeData!, StringComparison.Ordinal);

        // Idempotent: sweep lần 2 không đổi thêm, không audit thêm.
        var auditCountBefore = closeAudits.Count;
        await service.ProcessDueSchedulesAsync(nowLocal);
        Assert.Equal(auditCountBefore, await db.AuditLogs.AsNoTracking()
            .CountAsync(a => a.Action == VisitReturnScheduleService.CancelledAction));
        var stillCancelled = await db.VisitReturnSchedules.AsNoTracking().SingleAsync(s => s.Id == activeOfCompleted.Id);
        Assert.Equal(2, stillCancelled.Version);
    }

    [Fact]
    public async Task Sweep_ProcessedNoShowSchedules_DoNotClogBatch()
    {
        await using var db = CreateDbContext();
        var nowLocal = BaseLocalTime;
        var service = new VisitReturnScheduleService(db, new MutableTimeProvider(nowLocal));

        // Phiếu NO_SHOW của visit ĐÃ được đánh dấu chưa hoàn tất: không còn việc,
        // phải bị loại khỏi batch ngay trong query trước Take — nếu không nó chiếm chỗ mãi mãi.
        var processedSeed = await SeedAsync(db, nowLocal);
        var processedVisit = await db.Visits.SingleAsync(v => v.Id == processedSeed.VisitId);
        processedVisit.ReturnIncompleteAt = nowLocal.AddDays(-1);
        processedVisit.ReturnIncompleteReason = "Đã đánh dấu trước đó.";
        await db.SaveChangesAsync();
        await InsertScheduleAsync(
            db,
            processedSeed,
            nowLocal.AddDays(-8),
            expectedResultAt: nowLocal.AddDays(-9),
            status: VisitReturnScheduleStatuses.NoShow);

        // Phiếu SCHEDULED quá hạn của visit còn mở: vẫn phải được xử lý dù phiếu NO_SHOW kia
        // có scheduled_return_at cũ hơn (chứng minh lọc xảy ra trong query, không phải sau Take).
        var activeSeed = await SeedAsync(db, nowLocal);
        var overdue = await InsertScheduleAsync(
            db,
            activeSeed,
            nowLocal.AddDays(-8).AddHours(1),
            expectedResultAt: nowLocal.AddDays(-9),
            status: VisitReturnScheduleStatuses.Scheduled);

        var summary = await service.ProcessDueSchedulesAsync(nowLocal);
        Assert.True(summary.IncompleteMarkedCount >= 1);

        var overdueDb = await db.VisitReturnSchedules.AsNoTracking().SingleAsync(s => s.Id == overdue.Id);
        Assert.Equal(VisitReturnScheduleStatuses.Incomplete, overdueDb.Status);

        // Phiếu NO_SHOW đã xử lý giữ nguyên, không bị đụng vào.
        var processedVisitAfter = await db.Visits.AsNoTracking().SingleAsync(v => v.Id == processedSeed.VisitId);
        Assert.Equal(nowLocal.AddDays(-1), processedVisitAfter.ReturnIncompleteAt);
    }

    [Fact]
    public async Task Ticket_ContainsBaselineFields_AndPrintWritesAudit()
    {
        await using var db = CreateDbContext();
        var seed = await SeedAsync(db, BaseLocalTime);
        var service = new VisitReturnScheduleService(db, new MutableTimeProvider(BaseLocalTime));

        var expectedResultAt = BaseLocalTime.AddDays(1).AddHours(6);
        var scheduledReturnAt = BaseLocalTime.AddDays(2).AddHours(7);
        var created = await service.CreateAsync(
            seed.DiagnosticStaffUserId,
            new CreateVisitReturnScheduleRequest(
                seed.VisitId.ToString(),
                seed.OrderId.ToString(),
                expectedResultAt,
                scheduledReturnAt,
                "Mang theo CCCD và kết quả cũ."));

        var ticket = await service.GetTicketAsync(seed.ReceptionUserId, created.ScheduleCode);

        Assert.Equal("PHIẾU HẸN TRẢ KẾT QUẢ CẬN LÂM SÀNG", ticket.TicketTitle);
        Assert.Equal(seed.PatientCode, ticket.PatientCode);
        Assert.Equal(seed.PatientName, ticket.PatientFullName);
        Assert.Equal(seed.HospitalName, ticket.HospitalName);
        Assert.Equal(seed.DepartmentName, ticket.DepartmentName);
        Assert.Equal(seed.DoctorName, ticket.DoctorName);
        Assert.Contains(seed.OrderCode, ticket.OrderCodes);
        Assert.Contains(seed.ServiceName, ticket.ServiceNames);
        Assert.Equal(expectedResultAt, ticket.ExpectedResultAt);
        Assert.Equal(scheduledReturnAt, ticket.ScheduledReturnAt);
        Assert.Equal(scheduledReturnAt.AddDays(7), ticket.IncompleteDeadline);
        Assert.Equal("Quầy Tiếp Đón", ticket.ReturnLocation);
        Assert.Equal("Mang theo CCCD và kết quả cũ.", ticket.Instructions);

        var printed = await service.PrintTicketAsync(
            seed.ReceptionUserId,
            created.ScheduleCode,
            new PrintVisitReturnScheduleTicketRequest(2, "In cho bệnh nhân"));

        Assert.Equal(2, printed.Copies);
        var audit = await db.AuditLogs.AsNoTracking()
            .Where(a => a.Action == VisitReturnScheduleService.PrintTicketAction)
            .OrderByDescending(a => a.Id)
            .FirstAsync();
        Assert.Contains("\"copies\": 2", audit.ChangeData!, StringComparison.Ordinal);
        Assert.Equal(seed.ReceptionUserId, audit.ActorUserId);
    }

    // =========================================================================
    // #873 Incomplete Visit (7 days from scheduled_return_at, no clinical writes)
    // =========================================================================

    [Fact]
    public async Task IncompleteVisit_MarksOnlyWhenStrictlyOverSevenDays_AndDoesNotTouchClinicalData()
    {
        await using var db = CreateDbContext();
        var nowLocal = BaseLocalTime;
        var seed = await SeedAsync(db, nowLocal);
        var clock = new MutableTimeProvider(nowLocal);
        var service = new VisitReturnScheduleService(db, clock);

        var diagnosis = new VisitDiagnosis
        {
            VisitId = seed.VisitId,
            ClinicalDiagnosis = "Viêm dạ dày - bác sĩ đã ghi nhận",
            Status = "CONFIRMED",
            ConfirmedAt = nowLocal.AddHours(-1),
        };
        db.VisitDiagnoses.Add(diagnosis);
        var medicalRecord = new MedicalRecord
        {
            VisitId = seed.VisitId,
            Status = "FINALIZED",
            FinalizedAt = nowLocal.AddHours(-1),
        };
        db.MedicalRecords.Add(medicalRecord);
        var result = new DiagnosticResult
        {
            DiagnosticOrderId = seed.OrderId,
            Status = "FINALIZED",
            FinalizedAt = nowLocal.AddHours(-2),
        };
        db.DiagnosticResults.Add(result);
        await db.SaveChangesAsync();

        var overdue = await InsertScheduleAsync(
            db,
            seed,
            nowLocal.AddDays(-8),
            expectedResultAt: nowLocal.AddDays(-9),
            status: VisitReturnScheduleStatuses.Scheduled);
        var atBoundary = await InsertScheduleAsync(
            db,
            await SeedAsync(db, nowLocal),
            nowLocal.AddDays(-7),
            expectedResultAt: nowLocal.AddDays(-8),
            status: VisitReturnScheduleStatuses.Scheduled);
        var noShowSeed = await SeedAsync(db, nowLocal);
        var noShow = await InsertScheduleAsync(
            db,
            noShowSeed,
            nowLocal.AddDays(-8),
            expectedResultAt: nowLocal.AddDays(-9),
            status: VisitReturnScheduleStatuses.NoShow);

        var summary = await service.ProcessDueSchedulesAsync(nowLocal);
        Assert.True(summary.IncompleteMarkedCount >= 1);

        var overdueDb = await db.VisitReturnSchedules.AsNoTracking().SingleAsync(s => s.Id == overdue.Id);
        Assert.Equal(VisitReturnScheduleStatuses.Incomplete, overdueDb.Status);
        Assert.NotNull(overdueDb.IncompleteAt);

        var visit = await db.Visits.AsNoTracking().SingleAsync(v => v.Id == seed.VisitId);
        Assert.NotNull(visit.ReturnIncompleteAt);
        Assert.Contains("7 ngày", visit.ReturnIncompleteReason!, StringComparison.Ordinal);

        // Owner constraints: no auto-complete, no diagnosis rewrite, no CLS result deletion.
        Assert.Equal("AWAITING_RESULTS", visit.Status);
        Assert.Null(visit.CompletedAt);
        var diagnosisDb = await db.VisitDiagnoses.AsNoTracking().SingleAsync(d => d.Id == diagnosis.Id);
        Assert.Equal("Viêm dạ dày - bác sĩ đã ghi nhận", diagnosisDb.ClinicalDiagnosis);
        var medicalRecordDb = await db.MedicalRecords.AsNoTracking().SingleAsync(m => m.Id == medicalRecord.Id);
        Assert.Equal("FINALIZED", medicalRecordDb.Status);
        var resultDb = await db.DiagnosticResults.AsNoTracking().SingleAsync(r => r.Id == result.Id);
        Assert.Equal("FINALIZED", resultDb.Status);
        Assert.NotNull(resultDb.FinalizedAt);

        var boundaryDb = await db.VisitReturnSchedules.AsNoTracking().SingleAsync(s => s.Id == atBoundary.Id);
        Assert.Equal(VisitReturnScheduleStatuses.Scheduled, boundaryDb.Status);
        Assert.Null(boundaryDb.IncompleteAt);

        // No-show trước 7 ngày vẫn không tự hoàn tất hồ sơ; sau 7 ngày Visit được đánh dấu
        // chưa hoàn tất, nhưng trạng thái phiếu NO_SHOW (và NoShowAt) được giữ nguyên.
        var noShowDb = await db.VisitReturnSchedules.AsNoTracking().SingleAsync(s => s.Id == noShow.Id);
        Assert.Equal(VisitReturnScheduleStatuses.NoShow, noShowDb.Status);
        var noShowVisit = await db.Visits.AsNoTracking().SingleAsync(v => v.Id == noShowSeed.VisitId);
        Assert.NotNull(noShowVisit.ReturnIncompleteAt);
        Assert.Equal("AWAITING_RESULTS", noShowVisit.Status);

        var auditCount = await db.AuditLogs.AsNoTracking()
            .CountAsync(a => a.Action == VisitReturnScheduleService.IncompleteAction && a.EntityId == seed.VisitId.ToString());
        Assert.Equal(1, auditCount);

        var secondSweep = await service.ProcessDueSchedulesAsync(nowLocal);
        Assert.Equal(0, secondSweep.IncompleteMarkedCount);

        var auditCountAfter = await db.AuditLogs.AsNoTracking()
            .CountAsync(a => a.Action == VisitReturnScheduleService.IncompleteAction && a.EntityId == seed.VisitId.ToString());
        Assert.Equal(1, auditCountAfter);
    }

    // =========================================================================
    // #873 result early/delayed notifications
    // =========================================================================

    [Fact]
    public async Task Sweep_EmitsEarlyAndDelayedNotifications_Idempotently()
    {
        await using var db = CreateDbContext();
        var nowLocal = BaseLocalTime;
        var clock = new MutableTimeProvider(nowLocal);
        var service = new VisitReturnScheduleService(db, clock);

        var earlySeed = await SeedAsync(db, nowLocal);
        var earlyExpected = nowLocal.AddDays(2);
        var earlySchedule = await service.CreateAsync(
            earlySeed.DiagnosticStaffUserId,
            new CreateVisitReturnScheduleRequest(
                earlySeed.VisitId.ToString(),
                earlySeed.OrderId.ToString(),
                earlyExpected,
                nowLocal.AddDays(3)));
        db.DiagnosticResults.Add(new DiagnosticResult
        {
            DiagnosticOrderId = earlySeed.OrderId,
            Status = "FINALIZED",
            FinalizedAt = nowLocal.AddHours(-1),
        });
        await db.SaveChangesAsync();

        var delayedSeed = await SeedAsync(db, nowLocal);
        var delayedExpected = nowLocal.AddHours(-2);
        var delayedSchedule = await service.CreateAsync(
            delayedSeed.DiagnosticStaffUserId,
            new CreateVisitReturnScheduleRequest(
                delayedSeed.VisitId.ToString(),
                delayedSeed.OrderId.ToString(),
                delayedExpected,
                nowLocal.AddDays(2)));

        await service.ProcessDueSchedulesAsync(nowLocal);

        var early = await db.Notifications.AsNoTracking()
            .Where(n => n.VisitId == earlySeed.VisitId &&
                        n.NotificationType == Notification.TypeVisitResultEarly)
            .ToListAsync();
        Assert.Single(early);
        Assert.Contains("sớm hơn dự kiến", early[0].Subject, StringComparison.Ordinal);
        Assert.Equal(Notification.StatusPending, early[0].Status);

        var delayed = await db.Notifications.AsNoTracking()
            .Where(n => n.VisitId == delayedSeed.VisitId &&
                        n.NotificationType == Notification.TypeVisitResultDelayed)
            .ToListAsync();
        Assert.Single(delayed);
        Assert.Contains("chậm hơn dự kiến", delayed[0].Subject, StringComparison.Ordinal);

        await service.ProcessDueSchedulesAsync(nowLocal);

        Assert.Equal(1, await db.Notifications.AsNoTracking()
            .CountAsync(n => n.VisitId == earlySeed.VisitId && n.NotificationType == Notification.TypeVisitResultEarly));
        Assert.Equal(1, await db.Notifications.AsNoTracking()
            .CountAsync(n => n.VisitId == delayedSeed.VisitId && n.NotificationType == Notification.TypeVisitResultDelayed));

        Assert.Equal(VisitReturnScheduleStatuses.Scheduled,
            (await db.VisitReturnSchedules.AsNoTracking().SingleAsync(s => s.Id == earlySchedule.Id)).Status);
        Assert.Equal(VisitReturnScheduleStatuses.Scheduled,
            (await db.VisitReturnSchedules.AsNoTracking().SingleAsync(s => s.Id == delayedSchedule.Id)).Status);
    }

    // =========================================================================
    // #874 end-of-day queue close
    // =========================================================================

    [Fact]
    public async Task QueueDayClose_ClosesOnlyUnstartedEntries_WithAudit_AndPreservesInProgress()
    {
        await using var db = CreateDbContext();
        var nowLocal = BaseLocalTime;
        var seed = await SeedAsync(db, nowLocal);
        var service = new QueueDayCloseService(db, new MutableTimeProvider(nowLocal));

        var servicePoint = new QueueServicePoint
        {
            HospitalId = seed.HospitalId,
            Name = "Quầy xét nghiệm G5",
            PointType = "DIAGNOSTIC",
            IsActive = true,
        };
        db.QueueServicePoints.Add(servicePoint);
        await db.SaveChangesAsync();

        var yesterday = DateOnly.FromDateTime(nowLocal.AddDays(-1));
        var today = DateOnly.FromDateTime(nowLocal);

        // PreservedInProgressCount là số đếm toàn DB theo phạm vi ngày của từng lần close —
        // test khác trong cùng class (vd. race test để lại vé IN_PROGRESS hôm nay) có thể nằm
        // ngoài phạm vi đếm của lần close đang kiểm chứng; đo baseline theo đúng phạm vi đó.
        var baselinePriorDayOnly = await db.QueueEntries.AsNoTracking()
            .CountAsync(q =>
                q.QueueDate.HasValue &&
                q.QueueDate < today &&
                q.CompletedAt == null &&
                q.Status != null &&
                (q.Status == "IN_PROGRESS" || q.Status == "IN_CONSULTATION" || q.Status == "SERVING"));
        var baselineThroughToday = await db.QueueEntries.AsNoTracking()
            .CountAsync(q =>
                q.QueueDate.HasValue &&
                q.QueueDate <= today &&
                q.CompletedAt == null &&
                q.Status != null &&
                (q.Status == "IN_PROGRESS" || q.Status == "IN_CONSULTATION" || q.Status == "SERVING"));

        var priorWaiting = await AddQueueAsync(db, servicePoint.Id, yesterday, "WAITING", "EXAMINATION");
        var priorReady = await AddQueueAsync(db, servicePoint.Id, yesterday, "READY", "DIAGNOSTIC");
        // #1003: CALLED/SKIPPED chưa StartedAt cũng phải bị đóng thành DEFERRED.
        var priorCalledUnstarted = await AddQueueAsync(db, servicePoint.Id, yesterday, "CALLED", "EXAMINATION");
        var priorSkipped = await AddQueueAsync(db, servicePoint.Id, yesterday, "SKIPPED", "PHARMACY");
        var priorInProgress = await AddQueueAsync(db, servicePoint.Id, yesterday, "IN_PROGRESS", "EXAMINATION");
        var priorCompleted = await AddQueueAsync(db, servicePoint.Id, yesterday, "COMPLETED", "EXAMINATION", completedAt: nowLocal.AddHours(-2));
        // Vé CALLED nhưng ĐÃ StartedAt (đang phục vụ) -> giữ nguyên, không đóng.
        var priorCalledStarted = await AddQueueAsync(
            db,
            servicePoint.Id,
            yesterday,
            "CALLED",
            "DIAGNOSTIC",
            startedAt: nowLocal.AddDays(-1).AddHours(15));
        var todayWaiting = await AddQueueAsync(db, servicePoint.Id, today, "WAITING", "EXAMINATION");
        var todayCalled = await AddQueueAsync(db, servicePoint.Id, today, "CALLED", "EXAMINATION");
        var todayInProgress = await AddQueueAsync(db, servicePoint.Id, today, "IN_PROGRESS", "DIAGNOSTIC");
        var tomorrowWaiting = await AddQueueAsync(
            db,
            servicePoint.Id,
            today.AddDays(1),
            "WAITING",
            "EXAMINATION");

        var beforeClose = await service.CloseEndOfDayQueueEntriesAsync(
            today,
            includeToday: false,
            nowLocal);
        Assert.Equal(4, beforeClose.ClosedCount);
        Assert.Equal(4, beforeClose.PriorDayClosedCount);
        Assert.Equal(0, beforeClose.SameDayClosedCount);
        Assert.Equal(baselinePriorDayOnly + 1, beforeClose.PreservedInProgressCount);

        Assert.Equal("WAITING", (await db.QueueEntries.AsNoTracking().SingleAsync(q => q.Id == todayWaiting.Id)).Status);

        var afterClose = await service.CloseEndOfDayQueueEntriesAsync(
            today,
            includeToday: true,
            nowLocal.AddHours(14).AddMinutes(56));
        Assert.Equal(2, afterClose.ClosedCount);
        Assert.Equal(0, afterClose.PriorDayClosedCount);
        Assert.Equal(2, afterClose.SameDayClosedCount);
        Assert.Equal(baselineThroughToday + 2, afterClose.PreservedInProgressCount);

        foreach (var closed in new[] { priorWaiting, priorReady, priorCalledUnstarted, priorSkipped })
        {
            var row = await db.QueueEntries.AsNoTracking().SingleAsync(q => q.Id == closed.Id);
            Assert.Equal("DEFERRED", row.Status);
            Assert.Equal("LEFT", row.PresenceStatus);
            Assert.Equal(nowLocal, row.CompletedAt!.Value);
            Assert.Contains("BR-BF02-15", row.BlockedReason!, StringComparison.Ordinal);
            Assert.Equal(2, row.StateVersion);
        }

        var sameDayRow = await db.QueueEntries.AsNoTracking().SingleAsync(q => q.Id == todayWaiting.Id);
        Assert.Equal("DEFERRED", sameDayRow.Status);
        Assert.Equal(nowLocal.AddHours(14).AddMinutes(56), sameDayRow.CompletedAt!.Value);
        Assert.Contains("BR-BF02-15", sameDayRow.BlockedReason!, StringComparison.Ordinal);
        Assert.Equal(2, sameDayRow.StateVersion);

        // CALLED hôm nay (chưa start) cũng bị đóng ở lượt includeToday.
        var todayCalledRow = await db.QueueEntries.AsNoTracking().SingleAsync(q => q.Id == todayCalled.Id);
        Assert.Equal("DEFERRED", todayCalledRow.Status);

        Assert.Equal("IN_PROGRESS", (await db.QueueEntries.AsNoTracking().SingleAsync(q => q.Id == priorInProgress.Id)).Status);
        Assert.Equal("COMPLETED", (await db.QueueEntries.AsNoTracking().SingleAsync(q => q.Id == priorCompleted.Id)).Status);
        // Vé CALLED đã StartedAt giữ nguyên trạng thái và mốc bắt đầu.
        var startedRow = await db.QueueEntries.AsNoTracking().SingleAsync(q => q.Id == priorCalledStarted.Id);
        Assert.Equal("CALLED", startedRow.Status);
        Assert.NotNull(startedRow.StartedAt);
        Assert.Null(startedRow.CompletedAt);
        Assert.Equal("IN_PROGRESS", (await db.QueueEntries.AsNoTracking().SingleAsync(q => q.Id == todayInProgress.Id)).Status);
        Assert.Equal("WAITING", (await db.QueueEntries.AsNoTracking().SingleAsync(q => q.Id == tomorrowWaiting.Id)).Status);

        var audits = await db.AuditLogs.AsNoTracking()
            .Where(a => a.Action == QueueDayCloseService.CloseAction)
            .ToListAsync();
        Assert.Equal(6, audits.Count);
        Assert.All(audits, a =>
        {
            Assert.Equal(QueueDayCloseService.QueueEntryEntityType, a.EntityType);
            Assert.Equal(seed.HospitalId, a.HospitalId);
        });

        // Audit ghi nhận previousStatus đúng từng vé (bao gồm CALLED/SKIPPED).
        var skippedAudit = audits.Single(a => a.EntityId == priorSkipped.Id.ToString(System.Globalization.CultureInfo.InvariantCulture));
        Assert.Contains("SKIPPED", skippedAudit.ChangeData!, StringComparison.Ordinal);
        var calledAudit = audits.Single(a => a.EntityId == priorCalledUnstarted.Id.ToString(System.Globalization.CultureInfo.InvariantCulture));
        Assert.Contains("CALLED", calledAudit.ChangeData!, StringComparison.Ordinal);

        // (a) chạy lần 2 không đổi thêm — idempotent.
        var idempotent = await service.CloseEndOfDayQueueEntriesAsync(today, includeToday: true, nowLocal);
        Assert.Equal(0, idempotent.ClosedCount);
        Assert.Equal(6, await db.AuditLogs.AsNoTracking().CountAsync(a => a.Action == QueueDayCloseService.CloseAction));
    }

    // =========================================================================
    // #1003 ca (b): bắt đầu khám đúng lúc job chạy — vé không bị đóng nhầm.
    // Mô phỏng race xác định: một giao dịch khác giữ khoá FOR UPDATE trên hàng vé
    // (đúng như đường bắt đầu phục vụ QueueStatusService làm), job chạy đồng thời phải
    // bỏ qua hoặc đọc lại thấy StartedAt rồi bỏ qua — cuối cùng vé giữ nguyên.
    // =========================================================================

    [Fact]
    public async Task QueueDayClose_ConcurrentStartServing_NeverClosesTheTicket()
    {
        await using var db = CreateDbContext();
        var nowLocal = BaseLocalTime;
        var seed = await SeedAsync(db, nowLocal);
        var service = new QueueDayCloseService(db, new MutableTimeProvider(nowLocal));

        var servicePoint = new QueueServicePoint
        {
            HospitalId = seed.HospitalId,
            Name = "Quầy xét nghiệm Race",
            PointType = "DIAGNOSTIC",
            IsActive = true,
        };
        db.QueueServicePoints.Add(servicePoint);
        await db.SaveChangesAsync();

        var today = DateOnly.FromDateTime(nowLocal);
        var calledEntry = await AddQueueAsync(db, servicePoint.Id, today, "CALLED", "EXAMINATION");

        // Giao dịch "bắt đầu phục vụ": khoá hàng vé (FOR UPDATE) trên kết nối riêng.
        await using var servingConn = new NpgsqlConnection(_fixture.ConnectionString);
        await servingConn.OpenAsync();
        await using var servingTx = await servingConn.BeginTransactionAsync();
        await using (var lockCmd = new NpgsqlCommand(
            $"SELECT id FROM queue_entries WHERE id = {calledEntry.Id} FOR UPDATE",
            servingConn,
            servingTx))
        {
            _ = await lockCmd.ExecuteScalarAsync();
        }

        // Job đóng ngày chạy đồng thời trên kết nối khác — sẽ block trên khoá hàng vé.
        await using var closeDb = CreateDbContext();
        var closeService = new QueueDayCloseService(closeDb, new MutableTimeProvider(nowLocal));
        var closeTask = closeService.CloseEndOfDayQueueEntriesAsync(today, includeToday: true, nowLocal);

        // Cho job chạm tới điểm chờ khoá, sau đó giao dịch phục vụ hoàn tất: set IN_PROGRESS + StartedAt.
        await Task.Delay(1500);
        await using (var updateCmd = new NpgsqlCommand(
            $"UPDATE queue_entries SET status = 'IN_PROGRESS', started_at = now(), state_version = state_version + 1 WHERE id = {calledEntry.Id}",
            servingConn,
            servingTx))
        {
            await updateCmd.ExecuteNonQueryAsync();
        }

        await servingTx.CommitAsync();
        var summary = await closeTask;

        // Vé đang phục vụ không bị đóng — job hoặc bỏ qua do đọc lại thấy IN_PROGRESS/StartedAt.
        Assert.Equal(0, summary.ClosedCount);
        var row = await db.QueueEntries.AsNoTracking().SingleAsync(q => q.Id == calledEntry.Id);
        Assert.Equal("IN_PROGRESS", row.Status);
        Assert.NotNull(row.StartedAt);
        Assert.Null(row.CompletedAt);
        Assert.Equal(0, await db.AuditLogs.AsNoTracking()
            .CountAsync(a => a.Action == QueueDayCloseService.CloseAction &&
                             a.EntityId == calledEntry.Id.ToString(System.Globalization.CultureInfo.InvariantCulture)));
    }

    // =========================================================================
    // Helpers
    // =========================================================================

    private MedFlowDbContext CreateDbContext()
    {
        var options = new DbContextOptionsBuilder<MedFlowDbContext>()
            .UseNpgsql(_fixture.ConnectionString)
            .Options;
        return new MedFlowDbContext(options);
    }

    private static async Task<VisitReturnSchedule> InsertScheduleAsync(
        MedFlowDbContext db,
        SeedData seed,
        DateTime scheduledReturnAt,
        DateTime expectedResultAt,
        string status)
    {
        var schedule = new VisitReturnSchedule
        {
            HospitalId = seed.HospitalId,
            VisitId = seed.VisitId,
            DiagnosticOrderId = seed.OrderId,
            ScheduleCode = ($"RTS-{Guid.NewGuid():N}")[..27].ToUpperInvariant(),
            ExpectedResultAt = expectedResultAt,
            ScheduledReturnAt = scheduledReturnAt,
            Status = status,
            CreatedAt = BaseLocalTime,
            CreatedByUserId = seed.DiagnosticStaffUserId,
            LastStatusChangedAt = BaseLocalTime,
            Version = 1,
        };
        db.VisitReturnSchedules.Add(schedule);
        await db.SaveChangesAsync();
        return schedule;
    }

    private static async Task<QueueEntry> AddQueueAsync(
        MedFlowDbContext db,
        long servicePointId,
        DateOnly queueDate,
        string status,
        string queueType,
        DateTime? completedAt = null,
        DateTime? startedAt = null)
    {
        // Số thứ tự tuần tự theo (service point, ngày): unique index
        // uq_queue_entries_service_point_id_queue_date_queue_number cấm random trùng.
        var nextQueueNumber = (await db.QueueEntries
            .Where(q => q.ServicePointId == servicePointId && q.QueueDate == queueDate)
            .MaxAsync(q => q.QueueNumber) ?? 0) + 1;

        var entry = new QueueEntry
        {
            ServicePointId = servicePointId,
            CurrentServicePointId = servicePointId,
            QueueDate = queueDate,
            QueueNumber = nextQueueNumber,
            QueueType = queueType,
            Status = status,
            PresenceStatus = status is "IN_PROGRESS" or "CALLED" ? "PRESENT" : "NOT_ARRIVED",
            StateVersion = 1,
            CompletedAt = completedAt,
            StartedAt = startedAt,
        };
        db.QueueEntries.Add(entry);
        await db.SaveChangesAsync();
        return entry;
    }

    private static async Task<long> CreateUserWithRoleAsync(
        MedFlowDbContext db,
        string email,
        string roleCode,
        long? hospitalId,
        string? fullName = null)
    {
        var roleId = await db.Roles.AsNoTracking()
            .Where(r => r.Code == roleCode)
            .Select(r => r.Id)
            .SingleAsync();

        var user = new User
        {
            Email = email,
            PasswordHash = "test-only",
            AccountStatus = AccountStatus.ACTIVE,
        };
        db.Users.Add(user);
        await db.SaveChangesAsync();

        db.UserRoles.Add(new UserRole { UserId = user.Id, RoleId = roleId });

        if (hospitalId.HasValue)
        {
            db.Staff.Add(new Staff
            {
                UserId = user.Id,
                HospitalId = hospitalId,
                StaffCode = ($"G5-{Guid.NewGuid():N}")[..20],
                FullName = fullName ?? email,
                Status = "ACTIVE",
            });
        }

        await db.SaveChangesAsync();
        return user.Id;
    }

    private static async Task<SeedData> SeedAsync(MedFlowDbContext db, DateTime nowLocal)
    {
        var suffix = Guid.NewGuid().ToString("N")[..6].ToUpperInvariant();

        var hospital = new Hospital
        {
            HospitalCode = $"G5H{suffix}",
            Name = $"Bệnh viện G5 {suffix}",
            Address = "123 Đường Kiểm Thử, Hà Nội",
            IsActive = true,
        };
        db.Hospitals.Add(hospital);
        await db.SaveChangesAsync();

        var department = new Department
        {
            HospitalId = hospital.Id,
            DepartmentCode = $"G5D{suffix}",
            Name = $"Khoa Cận lâm sàng {suffix}",
            IsActive = true,
        };
        db.Departments.Add(department);
        await db.SaveChangesAsync();

        var room = new HospitalRoom
        {
            HospitalId = hospital.Id,
            DepartmentId = department.Id,
            RoomCode = $"G5R{suffix}",
            Name = $"Buồng CLS {suffix}",
            RoomType = "EXAMINATION",
            Status = "ACTIVE",
        };
        db.HospitalRooms.Add(room);

        var service = new Service
        {
            HospitalId = hospital.Id,
            DepartmentId = department.Id,
            ServiceCode = $"G5S{suffix}",
            Name = $"Xét nghiệm máu {suffix}",
            ServiceType = "DIAGNOSTIC",
            IsActive = true,
        };
        db.Services.Add(service);
        await db.SaveChangesAsync();

        var patient = new Patient
        {
            PatientCode = $"G5P{suffix}",
            FullName = $"Bệnh nhân G5 {suffix}",
            Gender = "FEMALE",
            Phone = "0900000000",
            Status = "ACTIVE",
        };
        db.Patients.Add(patient);
        await db.SaveChangesAsync();

        var doctorUser = new User
        {
            Email = $"g5-doctor-{suffix}@medflow.test",
            PasswordHash = "test-only",
            AccountStatus = AccountStatus.ACTIVE,
        };
        var diagUser = new User
        {
            Email = $"g5-diag-{suffix}@medflow.test",
            PasswordHash = "test-only",
            AccountStatus = AccountStatus.ACTIVE,
        };
        var receptionUser = new User
        {
            Email = $"g5-reception-{suffix}@medflow.test",
            PasswordHash = "test-only",
            AccountStatus = AccountStatus.ACTIVE,
        };
        db.Users.AddRange(doctorUser, diagUser, receptionUser);
        await db.SaveChangesAsync();

        var roles = await db.Roles.AsNoTracking().ToDictionaryAsync(r => r.Code, r => r.Id);
        db.UserRoles.AddRange(
            new UserRole { UserId = doctorUser.Id, RoleId = roles[RoleNames.Doctor] },
            new UserRole { UserId = diagUser.Id, RoleId = roles[RoleNames.DiagnosticStaff] },
            new UserRole { UserId = receptionUser.Id, RoleId = roles[RoleNames.Reception] });

        var doctorStaff = new Staff
        {
            UserId = doctorUser.Id,
            HospitalId = hospital.Id,
            DepartmentId = department.Id,
            StaffCode = $"G5DR{suffix}",
            FullName = $"Bác sĩ G5 {suffix}",
            Status = "ACTIVE",
        };
        var diagStaff = new Staff
        {
            UserId = diagUser.Id,
            HospitalId = hospital.Id,
            DepartmentId = department.Id,
            StaffCode = $"G5DS{suffix}",
            FullName = $"Nhân viên CLS G5 {suffix}",
            Status = "ACTIVE",
        };
        var receptionStaff = new Staff
        {
            UserId = receptionUser.Id,
            HospitalId = hospital.Id,
            StaffCode = $"G5RS{suffix}",
            FullName = $"Tiếp đón G5 {suffix}",
            Status = "ACTIVE",
        };
        db.Staff.AddRange(doctorStaff, diagStaff, receptionStaff);
        await db.SaveChangesAsync();

        var doctor = new Doctor
        {
            StaffId = doctorStaff.Id,
            HospitalId = hospital.Id,
            DoctorCode = $"G5DOC{suffix}",
            ProfessionalTitle = "Bác sĩ chuyên khoa I",
            IsActive = true,
        };
        db.Doctors.Add(doctor);
        await db.SaveChangesAsync();

        var visit = new Visit
        {
            VisitCode = $"VIS{suffix}",
            PatientId = patient.Id,
            AssignedDoctorId = doctor.Id,
            ExaminationRoomId = room.Id,
            CheckedInAt = nowLocal.AddHours(-2),
            Status = "AWAITING_RESULTS",
            PresenceState = VisitPresenceStates.Present,
            LastPresentDate = DateOnly.FromDateTime(nowLocal),
            PresenceSessionNo = 1,
        };
        db.Visits.Add(visit);
        await db.SaveChangesAsync();

        var order = new DiagnosticOrder
        {
            OrderCode = $"ORD{suffix}",
            VisitId = visit.Id,
            OrderingDoctorId = doctor.Id,
            ServiceId = service.Id,
            Status = "COMPLETED",
            SelectionStatus = DiagnosticSelectionStatuses.Accepted,
            OrderedAt = nowLocal.AddHours(-3),
        };
        db.DiagnosticOrders.Add(order);
        await db.SaveChangesAsync();

        return new SeedData(
            HospitalId: hospital.Id,
            HospitalName: hospital.Name,
            DepartmentName: department.Name,
            PatientId: patient.Id,
            PatientCode: patient.PatientCode,
            PatientName: patient.FullName,
            VisitId: visit.Id,
            OrderId: order.Id,
            OrderCode: order.OrderCode!,
            ServiceId: service.Id,
            ServiceName: service.Name,
            DoctorUserId: doctorUser.Id,
            DoctorName: doctorStaff.FullName,
            DiagnosticStaffUserId: diagUser.Id,
            ReceptionUserId: receptionUser.Id);
    }

    private static async Task ExecuteSqlAsync(string connectionString, string sql)
    {
        await using var connection = new NpgsqlConnection(connectionString);
        await connection.OpenAsync();
        await using var command = new NpgsqlCommand(sql, connection) { CommandTimeout = 120 };
        await command.ExecuteNonQueryAsync();
    }

    private static string ResolveRepoRoot()
    {
        var dir = new DirectoryInfo(AppContext.BaseDirectory);
        while (dir is not null && !Directory.Exists(Path.Combine(dir.FullName, "database", "migrations")))
        {
            dir = dir.Parent;
        }

        return dir?.FullName
            ?? throw new DirectoryNotFoundException("Could not locate repository root containing database/migrations.");
    }

    private sealed record SeedData(
        long HospitalId,
        string HospitalName,
        string DepartmentName,
        long PatientId,
        string PatientCode,
        string PatientName,
        long VisitId,
        long OrderId,
        string OrderCode,
        long ServiceId,
        string ServiceName,
        long DoctorUserId,
        string DoctorName,
        long DiagnosticStaffUserId,
        long ReceptionUserId);

    private sealed class MutableTimeProvider : TimeProvider
    {
        private DateTimeOffset _utcNow;

        public MutableTimeProvider(DateTime hospitalLocal)
        {
            SetLocal(hospitalLocal);
        }

        public override DateTimeOffset GetUtcNow() => _utcNow;

        public void SetLocal(DateTime hospitalLocal)
        {
            _utcNow = new DateTimeOffset(
                HospitalClock.ConvertHospitalLocalToUtc(hospitalLocal),
                TimeSpan.Zero);
        }
    }
}

public sealed class G5FreshDatabaseFixture : IAsyncLifetime
{
    private readonly string _adminConnectionString;
    public string DatabaseName { get; private set; } = string.Empty;
    public string ConnectionString { get; private set; } = string.Empty;

    public G5FreshDatabaseFixture()
    {
        var baseConnection = Environment.GetEnvironmentVariable("MEDFLOW_TEST_DB")
            ?? Environment.GetEnvironmentVariable("ConnectionStrings__DefaultConnection")
            ?? "Host=localhost;Port=5433;Database=medflow_test;Username=postgres;Password=medflow_dev";

        _adminConnectionString = new NpgsqlConnectionStringBuilder(baseConnection)
        {
            Database = "postgres",
        }.ConnectionString;
    }

    public async Task InitializeAsync()
    {
        DatabaseName = $"medflow_g5_{Guid.NewGuid():N}"[..28];

        await using (var admin = new NpgsqlConnection(_adminConnectionString))
        {
            await admin.OpenAsync();
            await using var create = new NpgsqlCommand($"CREATE DATABASE \"{DatabaseName}\"", admin);
            await create.ExecuteNonQueryAsync();
        }

        ConnectionString = new NpgsqlConnectionStringBuilder(_adminConnectionString)
        {
            Database = DatabaseName,
            Pooling = true,
        }.ConnectionString;

        var repoRoot = ResolveRepoRoot();
        var migrationsDir = Path.Combine(repoRoot, "database", "migrations");
        var files = Directory.GetFiles(migrationsDir, "*.sql")
            .OrderBy(Path.GetFileName, StringComparer.Ordinal)
            .Where(path => !Path.GetFileName(path).StartsWith("001_", StringComparison.Ordinal))
            .ToList();

        foreach (var file in files)
        {
            var sql = await File.ReadAllTextAsync(file);
            await using var connection = new NpgsqlConnection(ConnectionString);
            await connection.OpenAsync();
            await using var command = new NpgsqlCommand(sql, connection) { CommandTimeout = 180 };
            await command.ExecuteNonQueryAsync();
        }
    }

    public async Task DisposeAsync()
    {
        NpgsqlConnection.ClearAllPools();
        await using var admin = new NpgsqlConnection(_adminConnectionString);
        await admin.OpenAsync();
        await using (var terminate = new NpgsqlCommand(
            $"SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = '{DatabaseName}' AND pid <> pg_backend_pid();",
            admin))
        {
            await terminate.ExecuteNonQueryAsync();
        }

        await using var drop = new NpgsqlCommand($"DROP DATABASE IF EXISTS \"{DatabaseName}\"", admin);
        await drop.ExecuteNonQueryAsync();
    }

    private static string ResolveRepoRoot()
    {
        var dir = new DirectoryInfo(AppContext.BaseDirectory);
        while (dir is not null && !Directory.Exists(Path.Combine(dir.FullName, "database", "migrations")))
        {
            dir = dir.Parent;
        }

        return dir?.FullName
            ?? throw new DirectoryNotFoundException("Could not locate repository root containing database/migrations.");
    }
}
