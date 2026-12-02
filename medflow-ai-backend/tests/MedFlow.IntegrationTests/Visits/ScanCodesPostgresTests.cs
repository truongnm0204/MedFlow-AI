using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using MedFlow.Application.DTOs.Scan;
using MedFlow.Application.Interfaces.Services;
using MedFlow.Application.Options;
using MedFlow.Application.Services.Scan;
using MedFlow.Application.Services.Diagnostic;
using MedFlow.Application.Services.Policies;
using MedFlow.Application.Services.Visits;
using MedFlow.Domain.Constants;
using MedFlow.Domain.Entities;
using MedFlow.Domain.Enums;
using MedFlow.Domain.Exceptions;
using MedFlow.Infrastructure.Persistence;
using MedFlow.IntegrationTests.Auth;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Options;
using Npgsql;
using Xunit;

namespace MedFlow.IntegrationTests.Visits;

/// <summary>
/// PR-1 scan_codes (migration 046): migration idempotency + unique constraints, resolve authz/state
/// matrix, audit, ticket get-or-create (idempotent, parallel, retry on duplicate code).
/// Fresh database per test class; every migration 002..046 applied from scratch by the fixture.
/// </summary>
public sealed class ScanCodesPostgresTests : IClassFixture<ScanCodesFreshDatabaseFixture>
{
    private static readonly DateTime BaseLocalTime = new(2026, 11, 30, 9, 0, 0, DateTimeKind.Unspecified);

    private readonly ScanCodesFreshDatabaseFixture _fixture;

    public ScanCodesPostgresTests(ScanCodesFreshDatabaseFixture fixture)
    {
        _fixture = fixture;
    }

    // =========================================================================
    // Migration 046
    // =========================================================================

    [Fact]
    public async Task Migration046_IsIdempotent_AndEnforcesUniqueCodeAndActiveTarget()
    {
        var migrationSql = await File.ReadAllTextAsync(
            Path.Combine(ResolveRepoRoot(), "database", "migrations", "046_scan_codes.sql"));

        await ExecuteSqlAsync(_fixture.ConnectionString, migrationSql);
        await ExecuteSqlAsync(_fixture.ConnectionString, migrationSql);

        await using var db = CreateDbContext();
        var seed = await SeedAsync(db, BaseLocalTime);
        var targetA = 900_000_000L + Random.Shared.Next(1, 100_000);
        var targetB = targetA + 1;

        await ExecuteSqlAsync(_fixture.ConnectionString, $"""
            INSERT INTO "scan_codes"
              ("code", "target_type", "target_id", "hospital_id", "created_at")
            VALUES
              ('RS-2222222222', 'RETURN_SCHEDULE', {targetA}, {seed.HospitalId}, now());
            """);

        await Assert.ThrowsAsync<PostgresException>(() => ExecuteSqlAsync(
            _fixture.ConnectionString,
            $"""
            INSERT INTO "scan_codes"
              ("code", "target_type", "target_id", "hospital_id", "created_at")
            VALUES
              ('RS-2222222222', 'RETURN_SCHEDULE', {targetB}, {seed.HospitalId}, now());
            """));

        await ExecuteSqlAsync(_fixture.ConnectionString, $"""
            INSERT INTO "scan_codes"
              ("code", "target_type", "target_id", "hospital_id", "created_at")
            VALUES
              ('RS-3333333333', 'RETURN_SCHEDULE', {targetB}, {seed.HospitalId}, now());
            """);

        await Assert.ThrowsAsync<PostgresException>(() => ExecuteSqlAsync(
            _fixture.ConnectionString,
            $"""
            INSERT INTO "scan_codes"
              ("code", "target_type", "target_id", "hospital_id", "created_at")
            VALUES
              ('RS-4444444444', 'RETURN_SCHEDULE', {targetB}, {seed.HospitalId}, now());
            """));

        // revoked row không tham gia partial unique index → được phép cùng target.
        await ExecuteSqlAsync(_fixture.ConnectionString, $"""
            INSERT INTO "scan_codes"
              ("code", "target_type", "target_id", "hospital_id", "created_at", "revoked_at")
            VALUES
              ('RS-5555555555', 'RETURN_SCHEDULE', {targetB}, {seed.HospitalId}, now(), now());
            """);

        Assert.Equal(3, await db.ScanCodes.AsNoTracking().CountAsync(s => s.TargetId == targetB || s.TargetId == targetA));

        await Assert.ThrowsAsync<PostgresException>(() => ExecuteSqlAsync(
            _fixture.ConnectionString,
            $"""
            INSERT INTO "scan_codes"
              ("code", "target_type", "target_id", "hospital_id", "created_at")
            VALUES
              ('RS-6666666666', 'BOGUS', {targetA + 2}, {seed.HospitalId}, now());
            """));
    }

    // =========================================================================
    // Resolve — happy path + audit
    // =========================================================================

    [Fact]
    public async Task Resolve_ReceptionAndDiagnosticStaff_ReturnsActiveTargetAndWritesOneAuditPerScan()
    {
        await using var db = CreateDbContext();
        var seed = await SeedAsync(db, BaseLocalTime);
        var scanCode = await AddScanCodeAsync(db, seed, code: "RS-7K2MPQ9XTB");
        var service = new ScanResolveService(db, new MutableTimeProvider(BaseLocalTime));
        var auditsBefore = await CountScanAuditsAsync(db);

        var response = await service.ResolveAsync(seed.ReceptionUserId, "  rs-7k2mpq9xtb ", "127.0.0.1");

        Assert.Equal(ScanCodeTargetTypes.ReturnSchedule, response.Type);
        Assert.Equal("RS-7K2MPQ9XTB", response.Code);
        Assert.Equal(ScanResolveStates.Active, response.State);
        Assert.Null(response.StateMessage);
        Assert.NotNull(response.Target);
        Assert.Equal(seed.ScheduleCode, response.Target.ScheduleCode);
        Assert.Equal(seed.VisitCode, response.Target.VisitCode);
        Assert.Equal(seed.PatientCode, response.Target.PatientCode);
        Assert.Equal(seed.PatientName, response.Target.PatientName);
        Assert.Equal(VisitReturnScheduleStatuses.Scheduled, response.Target.Status);
        Assert.Equal("Đã lập phiếu hẹn", response.Target.StatusLabel);
        Assert.Empty(response.AllowedActions.Except(new[] { ScanResolveActions.Arrive, ScanResolveActions.View }));
        Assert.Equal(2, response.AllowedActions.Count);

        var diagnostics = await service.ResolveAsync(seed.DiagnosticStaffUserId, scanCode.Code);
        Assert.Equal(ScanResolveStates.Active, diagnostics.State);
        Assert.Equal(seed.ScheduleCode, diagnostics.Target!.ScheduleCode);

        Assert.Equal(auditsBefore + 2, await CountScanAuditsAsync(db));
    }

    // =========================================================================
    // Resolve — authorization
    // =========================================================================

    [Fact]
    public async Task Resolve_WrongRole_OrMissingPermission_OrOtherHospital_IsForbiddenOrNotFound_AndAudited()
    {
        await using var db = CreateDbContext();
        var seed = await SeedAsync(db, BaseLocalTime);
        var scanCode = await AddScanCodeAsync(db, seed);
        var service = new ScanResolveService(db, new MutableTimeProvider(BaseLocalTime));
        var auditsBefore = await CountScanAuditsAsync(db);

        await Assert.ThrowsAsync<ForbiddenException>(
            () => service.ResolveAsync(seed.DoctorUserId, scanCode.Code));

        Assert.Equal(auditsBefore + 1, await CountScanAuditsAsync(db));

        var receptionRoleId = await db.Roles.AsNoTracking()
            .Where(r => r.Code == RoleNames.Reception)
            .Select(r => r.Id)
            .SingleAsync();
        var permissionId = await db.Permissions.AsNoTracking()
            .Where(p => p.Code == PermissionCodes.VisitReturnSchedule)
            .Select(p => p.Id)
            .SingleAsync();

        await db.Database.ExecuteSqlInterpolatedAsync(
            $"DELETE FROM \"role_permissions\" WHERE \"role_id\" = {receptionRoleId} AND \"permission_id\" = {permissionId}");
        try
        {
            await Assert.ThrowsAsync<ForbiddenException>(
                () => service.ResolveAsync(seed.ReceptionUserId, scanCode.Code));
        }
        finally
        {
            await db.Database.ExecuteSqlInterpolatedAsync(
                $"INSERT INTO \"role_permissions\" (\"role_id\", \"permission_id\") VALUES ({receptionRoleId}, {permissionId}) ON CONFLICT DO NOTHING");
        }

        Assert.Equal(auditsBefore + 2, await CountScanAuditsAsync(db));

        var otherHospitalUserId = await AddStaffUserAsync(
            db, RoleNames.Reception, $"other-{Guid.NewGuid():N}"[..12]);
        var otherHospitalException = await Assert.ThrowsAsync<NotFoundException>(
            () => service.ResolveAsync(otherHospitalUserId, scanCode.Code));
        Assert.Equal(ScanResolveService.NotFoundMessage, otherHospitalException.Message);

        var missingException = await Assert.ThrowsAsync<NotFoundException>(
            () => service.ResolveAsync(seed.ReceptionUserId, "RS-ZZZZZZZZZZ"));
        Assert.Equal(ScanResolveService.NotFoundMessage, missingException.Message);

        Assert.Equal(auditsBefore + 4, await CountScanAuditsAsync(db));
    }

    // =========================================================================
    // Resolve — 400 / 404 / audit masking
    // =========================================================================

    [Fact]
    public async Task Resolve_InvalidFormatOrPrefix_IsValidationError_AndNotAudited()
    {
        await using var db = CreateDbContext();
        var seed = await SeedAsync(db, BaseLocalTime);
        var service = new ScanResolveService(db, new MutableTimeProvider(BaseLocalTime));
        var auditsBefore = await CountScanAuditsAsync(db);

        await Assert.ThrowsAsync<ValidationException>(() => service.ResolveAsync(seed.ReceptionUserId, null));
        await Assert.ThrowsAsync<ValidationException>(() => service.ResolveAsync(seed.ReceptionUserId, "RS-ABC"));
        await Assert.ThrowsAsync<ValidationException>(() => service.ResolveAsync(seed.ReceptionUserId, "ZZ-23456789BC"));
        await Assert.ThrowsAsync<ValidationException>(
            () => service.ResolveAsync(seed.ReceptionUserId, "https://medflow.test/s/RS-7K2MPQ9XTB"));
        await Assert.ThrowsAsync<ValidationException>(() => service.ResolveAsync(seed.ReceptionUserId, "RS-7K2MPQ9XT0"));
        await Assert.ThrowsAsync<ValidationException>(() => service.ResolveAsync(seed.ReceptionUserId, "AP-23456789"));

        Assert.Equal(auditsBefore, await CountScanAuditsAsync(db));
    }

    [Fact]
    public async Task Resolve_UnknownCode_IsNotFound_AndAuditStoresOnlyPrefixAndLastFour()
    {
        await using var db = CreateDbContext();
        var seed = await SeedAsync(db, BaseLocalTime);
        var service = new ScanResolveService(db, new MutableTimeProvider(BaseLocalTime));
        var auditsBefore = await CountScanAuditsAsync(db);

        var exception = await Assert.ThrowsAsync<NotFoundException>(
            () => service.ResolveAsync(seed.ReceptionUserId, "RS-7777777777"));
        Assert.Equal(ScanResolveService.NotFoundMessage, exception.Message);

        Assert.Equal(auditsBefore + 1, await CountScanAuditsAsync(db));

        var audit = await db.AuditLogs.AsNoTracking()
            .Where(a => a.Action == ScanResolveService.ResolvedAction)
            .OrderByDescending(a => a.Id)
            .FirstAsync();
        Assert.Equal(seed.HospitalId, audit.HospitalId);
        Assert.Equal(seed.ReceptionUserId, audit.ActorUserId);
        Assert.Contains("NOT_FOUND", audit.ChangeData, StringComparison.Ordinal);
        Assert.Contains("RS-******7777", audit.ChangeData, StringComparison.Ordinal);
        Assert.DoesNotContain("RS-7777777777", audit.ChangeData, StringComparison.Ordinal);
    }

    // =========================================================================
    // Resolve — state matrix
    // =========================================================================

    [Fact]
    public async Task Resolve_ProcessedExpiredRevoked_FollowSourceState()
    {
        await using var db = CreateDbContext();
        var seed = await SeedAsync(db, BaseLocalTime);
        var clock = new MutableTimeProvider(BaseLocalTime);
        var service = new ScanResolveService(db, clock);

        // ARRIVED → PROCESSED, vẫn trả target + VIEW.
        var arrivedSchedule = await AddScheduleAsync(db, seed, VisitReturnScheduleStatuses.Arrived);
        var arrivedCode = await AddScanCodeAsync(db, seed, arrivedSchedule.Id, code: "RS-23456789BC");
        var arrived = await service.ResolveAsync(seed.ReceptionUserId, arrivedCode.Code);
        Assert.Equal(ScanResolveStates.Processed, arrived.State);
        Assert.Equal(ScanResolveService.ProcessedMessage, arrived.StateMessage);
        Assert.NotNull(arrived.Target);
        Assert.Equal(new[] { ScanResolveActions.View }, arrived.AllowedActions);

        // SCHEDULED nhưng visit kết thúc → PROCESSED.
        var terminalVisitId = await AddVisitAsync(db, seed, "COMPLETED");
        var terminalSchedule = await AddScheduleAsync(db, seed, VisitReturnScheduleStatuses.Scheduled, terminalVisitId);
        var terminalCode = await AddScanCodeAsync(db, seed, terminalSchedule.Id, code: "RS-23456789CF");
        var terminal = await service.ResolveAsync(seed.ReceptionUserId, terminalCode.Code);
        Assert.Equal(ScanResolveStates.Processed, terminal.State);

        // INCOMPLETE → EXPIRED.
        var expiredSchedule = await AddScheduleAsync(db, seed, VisitReturnScheduleStatuses.Incomplete);
        var expiredCode = await AddScanCodeAsync(db, seed, expiredSchedule.Id, code: "RS-23456789CG");
        var expired = await service.ResolveAsync(seed.ReceptionUserId, expiredCode.Code);
        Assert.Equal(ScanResolveStates.Expired, expired.State);
        Assert.Equal(ScanResolveService.ExpiredMessage, expired.StateMessage);
        Assert.NotNull(expired.Target);

        // Revoked → không trả target, không có action.
        var revokedCode = await AddScanCodeAsync(db, seed, revokedAt: BaseLocalTime, code: "RS-23456789CH");
        var revoked = await service.ResolveAsync(seed.ReceptionUserId, revokedCode.Code);
        Assert.Equal(ScanResolveStates.Revoked, revoked.State);
        Assert.Equal(ScanResolveService.RevokedMessage, revoked.StateMessage);
        Assert.Null(revoked.Target);
        Assert.Empty(revoked.AllowedActions);
    }

    // =========================================================================
    // Resolve — APPOINTMENT
    // =========================================================================

    [Fact]
    public async Task Resolve_Appointment_ReceptionWithCheckinPermission_ReturnsActiveTargetAndAuditsOnce()
    {
        await using var db = CreateDbContext();
        var seed = await SeedAsync(db, BaseLocalTime);
        var appointmentId = await AddAppointmentAsync(db, seed, "BOOKED");
        var scanCode = await AddScanCodeAsync(
            db,
            seed,
            targetType: ScanCodeTargetTypes.Appointment,
            targetId: appointmentId,
            code: "AP-23456789BC");
        var service = new ScanResolveService(db, new MutableTimeProvider(BaseLocalTime));
        var auditsBefore = await CountScanAuditsAsync(db);

        var response = await service.ResolveAsync(seed.ReceptionUserId, scanCode.Code, "127.0.0.1");

        Assert.Equal(ScanCodeTargetTypes.Appointment, response.Type);
        Assert.Equal("AP-23456789BC", response.Code);
        Assert.Equal(ScanResolveStates.Active, response.State);
        Assert.Null(response.StateMessage);
        Assert.Equal(
            new[] { ScanResolveActions.Checkin, ScanResolveActions.View },
            response.AllowedActions);

        Assert.NotNull(response.Target);
        Assert.Equal(appointmentId, response.Target!.AppointmentId);
        Assert.StartsWith("APT-", response.Target.AppointmentCode, StringComparison.Ordinal);
        Assert.Equal(seed.PatientCode, response.Target.PatientCode);
        Assert.Equal(seed.PatientName, response.Target.PatientName);
        Assert.Equal("BOOKED", response.Target.Status);
        Assert.Equal("ĐÃ ĐẶT LỊCH - CHỜ ĐẾN GIỜ KHÁM", response.Target.StatusLabel);
        Assert.NotNull(response.Target.ScheduledAt);
        Assert.NotNull(response.Target.ScheduledTimeRange);
        Assert.NotNull(response.Target.ServiceName);
        Assert.NotNull(response.Target.RoomName);
        Assert.Null(response.Target.ScheduleCode);
        Assert.Equal(auditsBefore + 1, await CountScanAuditsAsync(db));

        // DOCTOR không thuộc danh sách role của AP — lớp 2 chặn dù lớp 1 cho qua để quét VS.
        await Assert.ThrowsAsync<ForbiddenException>(
            () => service.ResolveAsync(seed.DoctorUserId, scanCode.Code));
        Assert.Equal(auditsBefore + 2, await CountScanAuditsAsync(db));
    }

    [Fact]
    public async Task Resolve_Appointment_PopulatesLateAfterFromEffectiveQueueGraceAndSlotEndsAt()
    {
        await using var db = CreateDbContext();
        var seed = await SeedAsync(db, BaseLocalTime);
        var appointmentId = await AddAppointmentAsync(db, seed, "BOOKED");
        await AddQueueGracePolicyAsync(db, seed.HospitalId, minutes: 7);
        await AddCheckinEarlyPolicyAsync(db, seed.HospitalId, minutes: 45);
        var scanCode = await AddScanCodeAsync(
            db, seed, targetType: ScanCodeTargetTypes.Appointment, targetId: appointmentId);
        var service = new ScanResolveService(db, new MutableTimeProvider(BaseLocalTime));

        var response = await service.ResolveAsync(seed.ReceptionUserId, scanCode.Code);

        var appointment = await db.Appointments.AsNoTracking()
            .Include(a => a.Slot)
            .SingleAsync(a => a.Id == appointmentId);
        var startsAt = appointment.Slot!.StartsAt!.Value;

        Assert.Equal(ScanCodeTargetTypes.Appointment, response.Type);
        Assert.NotNull(response.Target);
        Assert.Equal(startsAt.AddMinutes(7), response.Target!.LateAfter);
        Assert.Equal(appointment.Slot.EndsAt, response.Target.SlotEndsAt);
        Assert.Equal(startsAt.AddMinutes(-45), response.Target.CheckInOpensAt);

        // Đổi grace + check-in early policy → các mốc đổi theo; chứng minh không hard-code.
        await AddQueueGracePolicyAsync(db, seed.HospitalId, minutes: 27);
        await AddCheckinEarlyPolicyAsync(db, seed.HospitalId, minutes: 15);

        var changed = await service.ResolveAsync(seed.ReceptionUserId, scanCode.Code);
        Assert.Equal(startsAt.AddMinutes(27), changed.Target!.LateAfter);
        Assert.Equal(appointment.Slot.EndsAt, changed.Target.SlotEndsAt);
        Assert.Equal(startsAt.AddMinutes(-15), changed.Target.CheckInOpensAt);
        Assert.NotEqual(response.Target.LateAfter, changed.Target.LateAfter);
        Assert.NotEqual(response.Target.CheckInOpensAt, changed.Target.CheckInOpensAt);
    }

    [Fact]
    public async Task Resolve_NonAppointmentTypes_LeaveLateAfterAndSlotEndsAtNull()
    {
        await using var db = CreateDbContext();
        var seed = await SeedAsync(db, BaseLocalTime);
        var (visitId, _) = await AddVisitWithHospitalAsync(db, seed, "AWAITING_RESULTS");
        var orderId = await AddDiagnosticOrderAsync(db, visitId, "ORDERED", $"CLS{Guid.NewGuid():N}"[..10]);
        var scanCode = await AddScanCodeAsync(
            db, seed, targetType: ScanCodeTargetTypes.DiagnosticOrder, targetId: orderId);
        var service = new ScanResolveService(db, new MutableTimeProvider(BaseLocalTime));

        var diagnostic = await service.ResolveAsync(seed.ReceptionUserId, scanCode.Code);

        Assert.Equal(ScanCodeTargetTypes.DiagnosticOrder, diagnostic.Type);
        Assert.NotNull(diagnostic.Target);
        Assert.Null(diagnostic.Target!.LateAfter);
        Assert.Null(diagnostic.Target.SlotEndsAt);
        Assert.Null(diagnostic.Target.CheckInOpensAt);

        var visitCode = await AddScanCodeAsync(
            db, seed, targetType: ScanCodeTargetTypes.Visit, targetId: visitId);
        var visit = await service.ResolveAsync(seed.ReceptionUserId, visitCode.Code);

        Assert.NotNull(visit.Target);
        Assert.Null(visit.Target!.LateAfter);
        Assert.Null(visit.Target.SlotEndsAt);
        Assert.Null(visit.Target.CheckInOpensAt);
    }

    [Fact]
    public async Task Resolve_Appointment_MissingPatientCheckinPermission_IsForbiddenAndAudited()
    {
        await using var db = CreateDbContext();
        var seed = await SeedAsync(db, BaseLocalTime);
        var appointmentId = await AddAppointmentAsync(db, seed, "BOOKED");
        var scanCode = await AddScanCodeAsync(
            db, seed, targetType: ScanCodeTargetTypes.Appointment, targetId: appointmentId);
        var service = new ScanResolveService(db, new MutableTimeProvider(BaseLocalTime));
        var auditsBefore = await CountScanAuditsAsync(db);

        var receptionRoleId = await db.Roles.AsNoTracking()
            .Where(r => r.Code == RoleNames.Reception)
            .Select(r => r.Id)
            .SingleAsync();
        var permissionId = await db.Permissions.AsNoTracking()
            .Where(p => p.Code == PermissionCodes.PatientCheckin)
            .Select(p => p.Id)
            .SingleAsync();

        await db.Database.ExecuteSqlInterpolatedAsync(
            $"DELETE FROM \"role_permissions\" WHERE \"role_id\" = {receptionRoleId} AND \"permission_id\" = {permissionId}");
        try
        {
            var missingPermission = await Assert.ThrowsAsync<ForbiddenException>(
                () => service.ResolveAsync(seed.ReceptionUserId, scanCode.Code));
            Assert.Contains("PATIENT_CHECKIN_REQUIRED", missingPermission.Message, StringComparison.Ordinal);
        }
        finally
        {
            await db.Database.ExecuteSqlInterpolatedAsync(
                $"INSERT INTO \"role_permissions\" (\"role_id\", \"permission_id\") VALUES ({receptionRoleId}, {permissionId}) ON CONFLICT DO NOTHING");
        }

        Assert.Equal(auditsBefore + 1, await CountScanAuditsAsync(db));
    }

    [Fact]
    public async Task Resolve_Appointment_CheckedInOrOtherHospital_FollowsStateAndHospitalScope()
    {
        await using var db = CreateDbContext();
        var seed = await SeedAsync(db, BaseLocalTime);
        var appointmentId = await AddAppointmentAsync(db, seed, "BOOKED");
        var (_, visitCode) = await AddVisitWithHospitalAsync(
            db, seed, "CHECKED_IN", appointmentId: appointmentId);
        var scanCode = await AddScanCodeAsync(
            db, seed, targetType: ScanCodeTargetTypes.Appointment, targetId: appointmentId);
        var service = new ScanResolveService(db, new MutableTimeProvider(BaseLocalTime));

        var checkedIn = await service.ResolveAsync(seed.ReceptionUserId, scanCode.Code);

        Assert.Equal(ScanResolveStates.Processed, checkedIn.State);
        Assert.Equal(ScanResolveService.AppointmentProcessedMessage, checkedIn.StateMessage);
        Assert.Equal(new[] { ScanResolveActions.View }, checkedIn.AllowedActions);
        Assert.Equal(visitCode, checkedIn.Target!.VisitCode);

        var otherHospitalUserId = await AddStaffUserAsync(db, RoleNames.Reception, $"AP{Guid.NewGuid():N}"[..10]);
        var otherHospital = await Assert.ThrowsAsync<NotFoundException>(
            () => service.ResolveAsync(otherHospitalUserId, scanCode.Code));
        Assert.Equal(ScanResolveService.NotFoundMessage, otherHospital.Message);
    }

    // =========================================================================
    // Resolve — VISIT
    // =========================================================================

    [Fact]
    public async Task Resolve_Visit_ReceptionDoctorDiagnosticAllowed_AdminAndOtherHospitalDenied()
    {
        await using var db = CreateDbContext();
        var seed = await SeedAsync(db, BaseLocalTime);
        var (visitId, visitCode) = await AddVisitWithHospitalAsync(db, seed, "AWAITING_RESULTS");
        var scanCode = await AddScanCodeAsync(
            db, seed, targetType: ScanCodeTargetTypes.Visit, targetId: visitId, code: "VS-ZXCVBNMQRS");
        var service = new ScanResolveService(db, new MutableTimeProvider(BaseLocalTime));
        var auditsBefore = await CountScanAuditsAsync(db);

        var reception = await service.ResolveAsync(seed.ReceptionUserId, scanCode.Code);

        Assert.Equal(ScanCodeTargetTypes.Visit, reception.Type);
        Assert.Equal(ScanResolveStates.Active, reception.State);
        Assert.Equal(new[] { ScanResolveActions.View }, reception.AllowedActions);
        Assert.NotNull(reception.Target);
        Assert.Equal(visitCode, reception.Target!.VisitCode);
        Assert.Equal(seed.PatientCode, reception.Target.PatientCode);
        Assert.Equal(seed.PatientName, reception.Target.PatientName);
        Assert.Equal("AWAITING_RESULTS", reception.Target.Status);
        Assert.Equal(VisitPresenceStates.Present, reception.Target.PresenceState);
        Assert.Null(reception.Target.ScheduleCode);

        var doctorUserId = await AddStaffUserToHospitalAsync(
            db, seed.HospitalId, RoleNames.Doctor, $"VD{Guid.NewGuid():N}"[..10]);
        var doctor = await service.ResolveAsync(doctorUserId, scanCode.Code);
        Assert.Equal(ScanResolveStates.Active, doctor.State);

        var diagnostic = await service.ResolveAsync(seed.DiagnosticStaffUserId, scanCode.Code);
        Assert.Equal(ScanResolveStates.Active, diagnostic.State);

        var adminUserId = await AddStaffUserToHospitalAsync(
            db, seed.HospitalId, RoleNames.HospitalAdmin, $"VA{Guid.NewGuid():N}"[..10]);
        await Assert.ThrowsAsync<ForbiddenException>(
            () => service.ResolveAsync(adminUserId, scanCode.Code));

        var otherHospitalUserId = await AddStaffUserAsync(db, RoleNames.Reception, $"VH{Guid.NewGuid():N}"[..10]);
        var otherHospital = await Assert.ThrowsAsync<NotFoundException>(
            () => service.ResolveAsync(otherHospitalUserId, scanCode.Code));
        Assert.Equal(ScanResolveService.NotFoundMessage, otherHospital.Message);

        // 3 lần OK + 1 forbidden + 1 not found.
        Assert.Equal(auditsBefore + 5, await CountScanAuditsAsync(db));
    }

    [Fact]
    public async Task Resolve_Visit_CompletedCancelledOrPatientLeft_ReturnsProcessedWithViewOnly()
    {
        await using var db = CreateDbContext();
        var seed = await SeedAsync(db, BaseLocalTime);
        var service = new ScanResolveService(db, new MutableTimeProvider(BaseLocalTime));

        var completed = await AddVisitWithHospitalAsync(db, seed, "COMPLETED");
        var completedCode = await AddScanCodeAsync(
            db, seed, targetType: ScanCodeTargetTypes.Visit, targetId: completed.VisitId);
        var completedResponse = await service.ResolveAsync(seed.ReceptionUserId, completedCode.Code);
        Assert.Equal(ScanResolveStates.Processed, completedResponse.State);
        Assert.Equal(ScanResolveService.VisitProcessedMessage, completedResponse.StateMessage);
        Assert.Equal(new[] { ScanResolveActions.View }, completedResponse.AllowedActions);

        var cancelled = await AddVisitWithHospitalAsync(db, seed, "CANCELLED");
        var cancelledCode = await AddScanCodeAsync(
            db, seed, targetType: ScanCodeTargetTypes.Visit, targetId: cancelled.VisitId);
        Assert.Equal(
            ScanResolveStates.Processed,
            (await service.ResolveAsync(seed.ReceptionUserId, cancelledCode.Code)).State);

        var left = await AddVisitWithHospitalAsync(
            db, seed, "CHECKED_IN", presenceState: VisitPresenceStates.Left);
        var leftCode = await AddScanCodeAsync(
            db, seed, targetType: ScanCodeTargetTypes.Visit, targetId: left.VisitId);
        Assert.Equal(
            ScanResolveStates.Processed,
            (await service.ResolveAsync(seed.ReceptionUserId, leftCode.Code)).State);

        var revokedCode = await AddScanCodeAsync(
            db, seed, targetType: ScanCodeTargetTypes.Visit, targetId: completed.VisitId, revokedAt: BaseLocalTime);
        var revoked = await service.ResolveAsync(seed.ReceptionUserId, revokedCode.Code);
        Assert.Equal(ScanResolveStates.Revoked, revoked.State);
        Assert.Null(revoked.Target);
        Assert.Empty(revoked.AllowedActions);
    }

    // =========================================================================
    // Resolve — DIAGNOSTIC_ORDER
    // =========================================================================

    [Fact]
    public async Task Resolve_DiagnosticOrder_ReceptionAndDiagnosticAllowed_DoctorAndOtherHospitalDenied()
    {
        await using var db = CreateDbContext();
        var seed = await SeedAsync(db, BaseLocalTime);
        var (visitId, visitCode) = await AddVisitWithHospitalAsync(db, seed, "AWAITING_RESULTS");
        var orderId = await AddDiagnosticOrderAsync(db, visitId, "ORDERED", $"CLS{Guid.NewGuid():N}"[..10]);
        var scanCode = await AddScanCodeAsync(
            db, seed, targetType: ScanCodeTargetTypes.DiagnosticOrder, targetId: orderId, code: "DO-9999999999");
        var service = new ScanResolveService(db, new MutableTimeProvider(BaseLocalTime));
        var auditsBefore = await CountScanAuditsAsync(db);

        var reception = await service.ResolveAsync(seed.ReceptionUserId, scanCode.Code);

        Assert.Equal(ScanCodeTargetTypes.DiagnosticOrder, reception.Type);
        Assert.Equal(ScanResolveStates.Active, reception.State);
        Assert.Equal(new[] { ScanResolveActions.View }, reception.AllowedActions);
        Assert.NotNull(reception.Target);
        Assert.Equal(orderId, reception.Target!.DiagnosticOrderId);
        Assert.StartsWith("CLS", reception.Target.OrderCode, StringComparison.Ordinal);
        Assert.Equal(visitCode, reception.Target.VisitCode);
        Assert.Equal(seed.PatientCode, reception.Target.PatientCode);
        Assert.Equal("ORDERED", reception.Target.Status);
        Assert.Equal("Chờ xác nhận", reception.Target.StatusLabel);

        var diagnostic = await service.ResolveAsync(seed.DiagnosticStaffUserId, scanCode.Code);
        Assert.Equal(ScanResolveStates.Active, diagnostic.State);

        await Assert.ThrowsAsync<ForbiddenException>(
            () => service.ResolveAsync(seed.DoctorUserId, scanCode.Code));

        var otherHospitalUserId = await AddStaffUserAsync(db, RoleNames.Reception, $"DH{Guid.NewGuid():N}"[..10]);
        var otherHospital = await Assert.ThrowsAsync<NotFoundException>(
            () => service.ResolveAsync(otherHospitalUserId, scanCode.Code));
        Assert.Equal(ScanResolveService.NotFoundMessage, otherHospital.Message);

        Assert.Equal(auditsBefore + 4, await CountScanAuditsAsync(db));

        var completedOrderId = await AddDiagnosticOrderAsync(db, visitId, "COMPLETED", $"CLS{Guid.NewGuid():N}"[..10]);
        var completedCode = await AddScanCodeAsync(
            db, seed, targetType: ScanCodeTargetTypes.DiagnosticOrder, targetId: completedOrderId);
        var completed = await service.ResolveAsync(seed.ReceptionUserId, completedCode.Code);
        Assert.Equal(ScanResolveStates.Processed, completed.State);
        Assert.Equal(ScanResolveService.DiagnosticOrderProcessedMessage, completed.StateMessage);
        Assert.Equal(new[] { ScanResolveActions.View }, completed.AllowedActions);

        var terminalVisit = await AddVisitWithHospitalAsync(db, seed, "COMPLETED");
        var orderOnTerminalVisitId = await AddDiagnosticOrderAsync(
            db, terminalVisit.VisitId, "ORDERED", $"CLS{Guid.NewGuid():N}"[..10]);
        var orderOnTerminalVisit = await AddScanCodeAsync(
            db, seed, targetType: ScanCodeTargetTypes.DiagnosticOrder, targetId: orderOnTerminalVisitId);
        Assert.Equal(
            ScanResolveStates.Processed,
            (await service.ResolveAsync(seed.ReceptionUserId, orderOnTerminalVisit.Code)).State);
    }

    [Fact]
    public async Task Resolve_CodePrefixDoesNotMatchStoredTargetType_IsNotFoundAndAudited()
    {
        await using var db = CreateDbContext();
        var seed = await SeedAsync(db, BaseLocalTime);
        var (visitId, _) = await AddVisitWithHospitalAsync(db, seed, "AWAITING_RESULTS");
        await AddScanCodeAsync(
            db, seed, targetType: ScanCodeTargetTypes.Visit, targetId: visitId, code: "AP-ZXCVBNMQRS");
        var service = new ScanResolveService(db, new MutableTimeProvider(BaseLocalTime));
        var auditsBefore = await CountScanAuditsAsync(db);

        var exception = await Assert.ThrowsAsync<NotFoundException>(
            () => service.ResolveAsync(seed.ReceptionUserId, "AP-ZXCVBNMQRS"));

        Assert.Equal(ScanResolveService.NotFoundMessage, exception.Message);
        Assert.Equal(auditsBefore + 1, await CountScanAuditsAsync(db));
    }

    // =========================================================================
    // Get-or-create — mọi loại phiếu
    // =========================================================================

    [Fact]
    public async Task ScanCodeIssuer_ConcurrentGetOrCreate_StoresOneCodePerTargetType()
    {
        using var seedDb = CreateDbContext();
        var seed = await SeedAsync(seedDb, BaseLocalTime);
        var targets = new[]
        {
            (ScanCodeTargetTypes.ReturnSchedule, 930_000_001L),
            (ScanCodeTargetTypes.Appointment, 930_000_002L),
            (ScanCodeTargetTypes.Visit, 930_000_003L),
            (ScanCodeTargetTypes.DiagnosticOrder, 930_000_004L),
        };

        foreach (var (targetType, targetId) in targets)
        {
            await using var db1 = CreateDbContext();
            await using var db2 = CreateDbContext();

            var results = await Task.WhenAll(
                ScanCodeIssuer.GetOrCreateAsync(
                    db1,
                    new ScanCodeValueGenerator(),
                    targetType,
                    targetId,
                    seed.HospitalId,
                    seed.ReceptionUserId,
                    BaseLocalTime),
                ScanCodeIssuer.GetOrCreateAsync(
                    db2,
                    new ScanCodeValueGenerator(),
                    targetType,
                    targetId,
                    seed.HospitalId,
                    seed.ReceptionUserId,
                    BaseLocalTime));

            Assert.Equal(results[0].Code, results[1].Code);
            Assert.True(ScanCodeFormat.TryParse(results[0].Code, out var prefix, out _));
            Assert.Equal(ScanCodeTargetTypes.PrefixOf(targetType), prefix);

            await using var verifyDb = CreateDbContext();
            Assert.Equal(1, await verifyDb.ScanCodes.AsNoTracking().CountAsync(s =>
                s.TargetType == targetType && s.TargetId == targetId && s.RevokedAt == null));
        }
    }

    [Fact]
    public async Task JourneySlip_IssuesVisitScanCode_Idempotently()
    {
        await using var db = CreateDbContext();
        var seed = await SeedAsync(db, BaseLocalTime);
        var (_, visitCode) = await AddVisitWithHospitalAsync(db, seed, "AWAITING_RESULTS");
        var options = Options.Create(new ScanOptions { PublicBaseUrl = "https://scan.medflow.test/" });
        var service = new JourneySlipService(db, new MutableTimeProvider(BaseLocalTime), options);

        var first = await service.GetJourneySlipAsync(seed.ReceptionUserId, visitCode);
        var second = await service.GetJourneySlipAsync(seed.ReceptionUserId, visitCode);

        Assert.Equal(first.ScanCode, second.ScanCode);
        Assert.True(ScanCodeFormat.TryParse(first.ScanCode, out var prefix, out _));
        Assert.Equal(ScanCodePrefixes.Visit, prefix);
        Assert.Equal($"https://scan.medflow.test/s/{first.ScanCode}", first.ScanUrl);
        Assert.Equal($"MEDFLOW-VISIT:{visitCode}", first.InternalLookupQr);

        await using var verifyDb = CreateDbContext();
        Assert.Equal(1, await verifyDb.ScanCodes.AsNoTracking().CountAsync(s =>
            s.TargetType == ScanCodeTargetTypes.Visit && s.TargetId == first.VisitId));
    }

    [Fact]
    public async Task DiagnosticAssignmentSlip_IssuesOneVisitScanCode_ForAllOrders()
    {
        await using var db = CreateDbContext();
        var seed = await SeedAsync(db, BaseLocalTime);
        var (visitId, visitCode) = await AddVisitWithHospitalAsync(db, seed, "AWAITING_RESULTS");
        await AddDiagnosticOrderAsync(db, visitId, "ORDERED", $"CLS{Guid.NewGuid():N}"[..10]);
        await AddDiagnosticOrderAsync(db, visitId, "CONFIRMED", $"CLS{Guid.NewGuid():N}"[..10]);
        var options = Options.Create(new ScanOptions { PublicBaseUrl = "https://scan.medflow.test" });
        var service = new DiagnosticOrderRoutingService(
            db, new MutableTimeProvider(BaseLocalTime), scanOptions: options);

        var first = await service.GetVisitAssignmentsAsync(seed.ReceptionUserId, visitCode);
        var second = await service.GetVisitAssignmentsAsync(seed.ReceptionUserId, visitCode);

        Assert.Equal(2, first.Orders.Count);
        Assert.Equal(first.ScanCode, second.ScanCode);
        Assert.True(ScanCodeFormat.TryParse(first.ScanCode, out var prefix, out _));
        Assert.Equal(ScanCodePrefixes.Visit, prefix);
        Assert.Equal($"https://scan.medflow.test/s/{first.ScanCode}", first.ScanUrl);

        await using var verifyDb = CreateDbContext();
        Assert.Equal(1, await verifyDb.ScanCodes.AsNoTracking().CountAsync(s =>
            s.TargetType == ScanCodeTargetTypes.Visit && s.TargetId == visitId));
    }

    // =========================================================================
    // Ticket — get-or-create
    // =========================================================================

    [Fact]
    public async Task Ticket_Twice_ReturnsSameScanCode_StoresOneRow_AndBuildsScanUrl()
    {
        await using var db = CreateDbContext();
        var seed = await SeedAsync(db, BaseLocalTime);
        var options = Options.Create(new ScanOptions { PublicBaseUrl = "https://scan.medflow.test/" });
        var service = new VisitReturnScheduleService(db, new MutableTimeProvider(BaseLocalTime), options);

        var first = await service.GetTicketAsync(seed.ReceptionUserId, seed.ScheduleCode);
        var second = await service.GetTicketAsync(seed.ReceptionUserId, seed.ScheduleCode);

        Assert.Equal(first.ScanCode, second.ScanCode);
        Assert.True(ScanCodeFormat.TryParse(first.ScanCode, out var prefix, out _));
        Assert.Equal(ScanCodePrefixes.ReturnSchedule, prefix);
        Assert.Equal($"https://scan.medflow.test/s/{first.ScanCode}", first.ScanUrl);

        Assert.Equal(1, await db.ScanCodes.AsNoTracking().CountAsync(s =>
            s.TargetType == ScanCodeTargetTypes.ReturnSchedule && s.TargetId == seed.ScheduleId));
        Assert.Equal(seed.HospitalId, await db.ScanCodes.AsNoTracking()
            .Where(s => s.TargetId == seed.ScheduleId)
            .Select(s => s.HospitalId)
            .SingleAsync());
        Assert.Equal(seed.ReceptionUserId, await db.ScanCodes.AsNoTracking()
            .Where(s => s.TargetId == seed.ScheduleId)
            .Select(s => s.CreatedByUserId!.Value)
            .SingleAsync());
    }

    [Fact]
    public async Task Ticket_ConcurrentRequests_DoNotFail_AndShareOneScanCode()
    {
        await using var seedDb = CreateDbContext();
        var seed = await SeedAsync(seedDb, BaseLocalTime);
        var options = Options.Create(new ScanOptions { PublicBaseUrl = "https://scan.medflow.test" });

        await using var db1 = CreateDbContext();
        await using var db2 = CreateDbContext();
        var service1 = new VisitReturnScheduleService(db1, new MutableTimeProvider(BaseLocalTime), options);
        var service2 = new VisitReturnScheduleService(db2, new MutableTimeProvider(BaseLocalTime), options);

        var tickets = await Task.WhenAll(
            service1.GetTicketAsync(seed.ReceptionUserId, seed.ScheduleCode),
            service2.GetTicketAsync(seed.ReceptionUserId, seed.ScheduleCode));

        Assert.Equal(tickets[0].ScanCode, tickets[1].ScanCode);

        await using var verifyDb = CreateDbContext();
        Assert.Equal(1, await verifyDb.ScanCodes.AsNoTracking().CountAsync(s =>
            s.TargetType == ScanCodeTargetTypes.ReturnSchedule && s.TargetId == seed.ScheduleId));
    }

    [Fact]
    public async Task Ticket_RetriesWithFreshCode_WhenGeneratedCodeCollides()
    {
        await using var db = CreateDbContext();
        var seed = await SeedAsync(db, BaseLocalTime);
        var takenCode = ScanCodeFormat.Generate(ScanCodePrefixes.ReturnSchedule);
        var freshCode = ScanCodeFormat.Generate(ScanCodePrefixes.ReturnSchedule);

        db.ScanCodes.Add(new ScanCode
        {
            Code = takenCode,
            TargetType = ScanCodeTargetTypes.ReturnSchedule,
            TargetId = 800_000_001L,
            HospitalId = seed.HospitalId,
            CreatedAt = BaseLocalTime,
            CreatedByUserId = seed.ReceptionUserId,
        });
        await db.SaveChangesAsync();

        var options = Options.Create(new ScanOptions { PublicBaseUrl = "https://scan.medflow.test" });
        var generator = new SequenceScanCodeGenerator(takenCode, freshCode);
        var service = new VisitReturnScheduleService(
            db,
            new MutableTimeProvider(BaseLocalTime),
            options,
            generator);

        var ticket = await service.GetTicketAsync(seed.ReceptionUserId, seed.ScheduleCode);

        Assert.Equal(freshCode, ticket.ScanCode);
        Assert.NotEqual(takenCode, freshCode);
        Assert.Equal(2, generator.GeneratedCount);
        Assert.Equal(1, await db.ScanCodes.AsNoTracking().CountAsync(s => s.Code == freshCode));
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

    private static Task<int> CountScanAuditsAsync(MedFlowDbContext db)
        => db.AuditLogs.AsNoTracking()
            .CountAsync(a => a.Action == ScanResolveService.ResolvedAction);

    private static async Task<ScanCode> AddScanCodeAsync(
        MedFlowDbContext db,
        SeedData seed,
        long? scheduleId = null,
        DateTime? revokedAt = null,
        string? code = null,
        string? targetType = null,
        long? targetId = null)
    {
        var entity = new ScanCode
        {
            Code = code ?? ScanCodeFormat.Generate(ScanCodeTargetTypes.PrefixOf(
                targetType ?? ScanCodeTargetTypes.ReturnSchedule)),
            TargetType = targetType ?? ScanCodeTargetTypes.ReturnSchedule,
            TargetId = targetId ?? scheduleId ?? seed.ScheduleId,
            HospitalId = seed.HospitalId,
            CreatedAt = BaseLocalTime,
            CreatedByUserId = seed.ReceptionUserId,
            RevokedAt = revokedAt,
            RevokedByUserId = revokedAt.HasValue ? seed.DiagnosticStaffUserId : null,
        };
        db.ScanCodes.Add(entity);
        await db.SaveChangesAsync();
        return entity;
    }

    private static async Task<VisitReturnSchedule> AddScheduleAsync(
        MedFlowDbContext db,
        SeedData seed,
        string status,
        long? visitId = null)
    {
        var schedule = new VisitReturnSchedule
        {
            HospitalId = seed.HospitalId,
            VisitId = visitId ?? seed.VisitId,
            ScheduleCode = ($"RTS-{Guid.NewGuid():N}")[..27].ToUpperInvariant(),
            ExpectedResultAt = BaseLocalTime.AddHours(-2),
            ScheduledReturnAt = BaseLocalTime.AddHours(2),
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

    private static async Task AddQueueGracePolicyAsync(MedFlowDbContext db, long hospitalId, int minutes)
    {
        var nextVersion = (await db.HospitalPolicies.AsNoTracking()
            .Where(p => p.HospitalId == hospitalId && p.PolicyKey == QueuePolicyKeys.GraceMinutes)
            .MaxAsync(p => (int?)p.PolicyVersion) ?? 0) + 1;

        db.HospitalPolicies.Add(new HospitalPolicy
        {
            HospitalId = hospitalId,
            PolicyType = QueuePolicyKeys.PolicyType,
            PolicyKey = QueuePolicyKeys.GraceMinutes,
            PolicyValue = $"{{\"minutes\":{minutes}}}",
            PolicyVersion = nextVersion,
        });
        await db.SaveChangesAsync();
    }

    private static async Task AddCheckinEarlyPolicyAsync(MedFlowDbContext db, long hospitalId, int minutes)
    {
        var nextVersion = (await db.HospitalPolicies.AsNoTracking()
            .Where(p => p.HospitalId == hospitalId && p.PolicyKey == "checkin_early_minutes")
            .MaxAsync(p => (int?)p.PolicyVersion) ?? 0) + 1;

        db.HospitalPolicies.Add(new HospitalPolicy
        {
            HospitalId = hospitalId,
            PolicyType = "APPOINTMENT",
            PolicyKey = "checkin_early_minutes",
            PolicyValue = $"{{\"minutes\":{minutes}}}",
            PolicyVersion = nextVersion,
        });
        await db.SaveChangesAsync();
    }

    private static async Task<long> AddAppointmentAsync(
        MedFlowDbContext db,
        SeedData seed,
        string status)
    {
        var suffix = Guid.NewGuid().ToString("N")[..8].ToUpperInvariant();
        var service = new Service
        {
            HospitalId = seed.HospitalId,
            ServiceCode = $"SVC{suffix}",
            Name = $"Khám nội tổng quát {suffix}",
            ServiceType = "EXAMINATION",
            IsActive = true,
        };
        var room = new HospitalRoom
        {
            HospitalId = seed.HospitalId,
            RoomCode = $"RM{suffix}",
            Name = $"Phòng khám {suffix}",
            RoomType = "EXAMINATION",
            Status = "ACTIVE",
        };
        db.Services.Add(service);
        db.HospitalRooms.Add(room);
        await db.SaveChangesAsync();

        var startsAt = BaseLocalTime.AddDays(1);
        var slot = new ExaminationSlot
        {
            ServiceId = service.Id,
            RoomId = room.Id,
            StartsAt = startsAt,
            EndsAt = startsAt.AddMinutes(30),
            Capacity = 10,
            Status = "OPEN",
        };
        db.ExaminationSlots.Add(slot);
        await db.SaveChangesAsync();

        var appointment = new Appointment
        {
            AppointmentCode = $"APT-{suffix}",
            PatientId = seed.PatientId,
            SlotId = slot.Id,
            Status = status,
            BookedAt = BaseLocalTime,
        };
        db.Appointments.Add(appointment);
        await db.SaveChangesAsync();
        return appointment.Id;
    }

    private static async Task<(long VisitId, string VisitCode)> AddVisitWithHospitalAsync(
        MedFlowDbContext db,
        SeedData seed,
        string status,
        string presenceState = VisitPresenceStates.Present,
        long? appointmentId = null)
    {
        var receptionStaffId = await db.Staff.AsNoTracking()
            .Where(s => s.UserId == seed.ReceptionUserId)
            .Select(s => s.Id)
            .SingleAsync();

        var visit = new Visit
        {
            VisitCode = $"SCV{Guid.NewGuid():N}"[..12].ToUpperInvariant(),
            PatientId = seed.PatientId,
            AppointmentId = appointmentId,
            CheckedInAt = BaseLocalTime.AddHours(-1),
            CheckedInByStaffId = receptionStaffId,
            Status = status,
            PresenceState = presenceState,
            LastPresentDate = DateOnly.FromDateTime(BaseLocalTime),
            PresenceSessionNo = 1,
        };
        db.Visits.Add(visit);
        await db.SaveChangesAsync();
        return (visit.Id, visit.VisitCode!);
    }

    private static async Task<long> AddDiagnosticOrderAsync(
        MedFlowDbContext db,
        long visitId,
        string status,
        string orderCode)
    {
        var order = new DiagnosticOrder
        {
            OrderCode = orderCode,
            VisitId = visitId,
            Status = status,
            OrderedAt = BaseLocalTime,
        };
        db.DiagnosticOrders.Add(order);
        await db.SaveChangesAsync();
        return order.Id;
    }

    private static async Task<long> AddVisitAsync(MedFlowDbContext db, SeedData seed, string status)
    {
        var visit = new Visit
        {
            VisitCode = $"SCV{Guid.NewGuid():N}"[..12].ToUpperInvariant(),
            PatientId = seed.PatientId,
            CheckedInAt = BaseLocalTime.AddHours(-1),
            Status = status,
            PresenceState = VisitPresenceStates.Present,
            LastPresentDate = DateOnly.FromDateTime(BaseLocalTime),
            PresenceSessionNo = 1,
        };
        db.Visits.Add(visit);
        await db.SaveChangesAsync();
        return visit.Id;
    }

    private static async Task<long> AddStaffUserAsync(MedFlowDbContext db, string roleCode, string suffix)
    {
        var hospital = new Hospital
        {
            HospitalCode = $"SCH{suffix}",
            Name = $"Bệnh viện {suffix}",
            Address = "123 Đường Kiểm Thử, Hà Nội",
            IsActive = true,
        };
        db.Hospitals.Add(hospital);
        await db.SaveChangesAsync();

        return await AddStaffUserToHospitalAsync(db, hospital.Id, roleCode, suffix);
    }

    private static async Task<long> AddStaffUserToHospitalAsync(
        MedFlowDbContext db,
        long hospitalId,
        string roleCode,
        string suffix)
    {
        var roleId = await db.Roles.AsNoTracking()
            .Where(r => r.Code == roleCode)
            .Select(r => r.Id)
            .SingleAsync();

        var user = new User
        {
            Email = $"scan-{suffix}-{Guid.NewGuid():N}@medflow.test",
            PasswordHash = "test-only",
            AccountStatus = AccountStatus.ACTIVE,
        };
        db.Users.Add(user);
        await db.SaveChangesAsync();

        db.UserRoles.Add(new UserRole { UserId = user.Id, RoleId = roleId });
        db.Staff.Add(new Staff
        {
            UserId = user.Id,
            HospitalId = hospitalId,
            StaffCode = $"SCS{Guid.NewGuid():N}"[..12].ToUpperInvariant(),
            FullName = $"Nhân sự {suffix}",
            Status = "ACTIVE",
        });
        await db.SaveChangesAsync();
        return user.Id;
    }

    private static async Task<SeedData> SeedAsync(MedFlowDbContext db, DateTime nowLocal)
    {
        var suffix = Guid.NewGuid().ToString("N")[..8].ToUpperInvariant();

        var hospital = new Hospital
        {
            HospitalCode = $"SCN{suffix}",
            Name = $"Bệnh viện Scan {suffix}",
            Address = "456 Đường Kiểm Thử, Hà Nội",
            IsActive = true,
        };
        db.Hospitals.Add(hospital);
        await db.SaveChangesAsync();

        var patient = new Patient
        {
            PatientCode = $"SCP{suffix}",
            FullName = $"Bệnh nhân Scan {suffix}",
            Gender = "FEMALE",
            Phone = "0900000000",
            Status = "ACTIVE",
        };
        db.Patients.Add(patient);
        await db.SaveChangesAsync();

        var visit = new Visit
        {
            VisitCode = $"SCV{suffix}",
            PatientId = patient.Id,
            CheckedInAt = nowLocal.AddHours(-2),
            Status = "AWAITING_RESULTS",
            PresenceState = VisitPresenceStates.Present,
            LastPresentDate = DateOnly.FromDateTime(nowLocal),
            PresenceSessionNo = 1,
        };
        db.Visits.Add(visit);
        await db.SaveChangesAsync();

        var schedule = new VisitReturnSchedule
        {
            HospitalId = hospital.Id,
            VisitId = visit.Id,
            ScheduleCode = ($"RTS-{suffix}-{Guid.NewGuid():N}")[..27].ToUpperInvariant(),
            ExpectedResultAt = nowLocal.AddHours(-1),
            ScheduledReturnAt = nowLocal.AddDays(1),
            Status = VisitReturnScheduleStatuses.Scheduled,
            CreatedAt = nowLocal,
            CreatedByUserId = null,
            LastStatusChangedAt = nowLocal,
            Version = 1,
        };
        db.VisitReturnSchedules.Add(schedule);
        await db.SaveChangesAsync();

        var receptionUserId = await AddStaffUserToHospitalAsync(db, hospital.Id, RoleNames.Reception, $"R{suffix}");
        var diagnosticStaffUserId = await AddStaffUserToHospitalAsync(db, hospital.Id, RoleNames.DiagnosticStaff, $"D{suffix}");

        var doctorRoleId = await db.Roles.AsNoTracking()
            .Where(r => r.Code == RoleNames.Doctor)
            .Select(r => r.Id)
            .SingleAsync();
        var doctorUser = new User
        {
            Email = $"scan-doctor-{suffix}@medflow.test",
            PasswordHash = "test-only",
            AccountStatus = AccountStatus.ACTIVE,
        };
        db.Users.Add(doctorUser);
        await db.SaveChangesAsync();
        db.UserRoles.Add(new UserRole { UserId = doctorUser.Id, RoleId = doctorRoleId });
        await db.SaveChangesAsync();

        return new SeedData(
            HospitalId: hospital.Id,
            PatientId: patient.Id,
            PatientCode: patient.PatientCode,
            PatientName: patient.FullName,
            VisitId: visit.Id,
            VisitCode: visit.VisitCode!,
            ScheduleId: schedule.Id,
            ScheduleCode: schedule.ScheduleCode,
            ReceptionUserId: receptionUserId,
            DiagnosticStaffUserId: diagnosticStaffUserId,
            DoctorUserId: doctorUser.Id);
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
        long PatientId,
        string PatientCode,
        string PatientName,
        long VisitId,
        string VisitCode,
        long ScheduleId,
        string ScheduleCode,
        long ReceptionUserId,
        long DiagnosticStaffUserId,
        long DoctorUserId);

    private sealed class SequenceScanCodeGenerator : IScanCodeValueGenerator
    {
        private readonly Queue<string> _codes;

        public SequenceScanCodeGenerator(params string[] codes)
        {
            _codes = new Queue<string>(codes);
        }

        public int GeneratedCount { get; private set; }

        public string Generate(string prefix)
        {
            GeneratedCount++;
            return _codes.Count > 0 ? _codes.Dequeue() : ScanCodeFormat.Generate(prefix);
        }
    }

    private sealed class MutableTimeProvider : TimeProvider
    {
        private DateTimeOffset _utcNow;

        public MutableTimeProvider(DateTime hospitalLocal)
        {
            _utcNow = new DateTimeOffset(
                MedFlow.Application.Common.Time.HospitalClock.ConvertHospitalLocalToUtc(hospitalLocal),
                TimeSpan.Zero);
        }

        public override DateTimeOffset GetUtcNow() => _utcNow;
    }
}

public sealed class ScanCodesFreshDatabaseFixture : IAsyncLifetime
{
    private readonly string _adminConnectionString;

    public string DatabaseName { get; private set; } = string.Empty;
    public string ConnectionString { get; private set; } = string.Empty;

    public ScanCodesFreshDatabaseFixture()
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
        DatabaseName = $"medflow_scan_{Guid.NewGuid():N}"[..28];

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

/// <summary>
/// HTTP-level contract: 401/403 từ authz; 400 trước khi chạm DB; 429 từ policy <c>scan-resolve</c>
/// (partition theo user, key <c>ScanResolvePermitLimit</c>).
/// </summary>
public sealed class ScanResolveEndpointAuthTests : IClassFixture<TestWebAppFactory>
{
    private const string Url = "/api/v1/scan/resolve";

    private readonly TestWebAppFactory _factory;

    public ScanResolveEndpointAuthTests(TestWebAppFactory factory)
    {
        _factory = factory;
    }

    private static string MintToken(IServiceProvider services, long userId, string role)
    {
        using var scope = services.CreateScope();
        var jwt = scope.ServiceProvider.GetRequiredService<IJwtTokenService>();
        return jwt.GenerateAccessToken(
            new User { Id = userId, Email = $"scan-{role.ToLowerInvariant()}{userId}@medflow.test" },
            [role]).AccessToken;
    }

    private static HttpRequestMessage AuthedGet(string url, string token)
    {
        var request = new HttpRequestMessage(HttpMethod.Get, url);
        request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", token);
        return request;
    }

    [Fact]
    public async Task Resolve_NoToken_Returns401()
    {
        using var client = _factory.CreateClient();

        var response = await client.GetAsync($"{Url}?code=RS-7K2MPQ9XTB");

        Assert.Equal(HttpStatusCode.Unauthorized, response.StatusCode);
    }

    [Theory]
    [InlineData(RoleNames.Patient)]
    [InlineData(RoleNames.HospitalAdmin)]
    [InlineData(RoleNames.SystemAdmin)]
    [InlineData(RoleNames.PharmacyStaff)]
    public async Task Resolve_DisallowedRole_Returns403(string role)
    {
        using var client = _factory.CreateClient();
        var token = MintToken(_factory.Services, 40_001, role);

        using var request = AuthedGet($"{Url}?code=RS-7K2MPQ9XTB", token);
        var response = await client.SendAsync(request);

        Assert.Equal(HttpStatusCode.Forbidden, response.StatusCode);
    }

    /// <summary>DOCTOR qua lớp 1 (cần cho mã VS) nhưng lớp 2 vẫn chặn mã RS của người khác loại phiếu.</summary>
    [Fact]
    public async Task Resolve_DoctorRole_OnReturnScheduleCode_Returns403FromLayer2()
    {
        using var client = _factory.CreateClient();
        var token = MintToken(_factory.Services, 3, RoleNames.Doctor);

        using var request = AuthedGet($"{Url}?code=RS-7K2MPQ9XTB", token);
        var response = await client.SendAsync(request);

        Assert.Equal(HttpStatusCode.Forbidden, response.StatusCode);
    }

    [Theory]
    [InlineData("")]
    [InlineData("?code=")]
    [InlineData("?code=RS-ABC")]
    [InlineData("?code=AP-23456789")]
    [InlineData("?code=ZZ-23456789BC")]

    public async Task Resolve_MalformedCode_Returns400(string query)
    {
        using var client = _factory.CreateClient();
        var token = MintToken(_factory.Services, 40_002, RoleNames.Reception);

        using var request = AuthedGet($"{Url}{query}", token);
        var response = await client.SendAsync(request);

        // Mọi query ở đây sai format/prefix nên service trả 400 trước khi chạm DB.
        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
    }

    [Fact]
    public async Task Resolve_RateLimit_Exceeded_Returns429WithRetryAfter()
    {
        using var factory = _factory.WithWebHostBuilder(builder =>
        {
            builder.ConfigureAppConfiguration((_, config) => config.AddInMemoryCollection(
                new Dictionary<string, string?>
                {
                    ["RateLimiting:EnabledInTest"] = "true",
                    ["RateLimiting:WindowSeconds"] = "60",
                    ["RateLimiting:ScanResolvePermitLimit"] = "2",
                }));
        });
        using var client = factory.CreateClient();
        var token = MintToken(factory.Services, 40_003, RoleNames.Reception);

        using (var first = AuthedGet($"{Url}?code=BAD", token))
        {
            Assert.Equal(HttpStatusCode.BadRequest, (await client.SendAsync(first)).StatusCode);
        }

        using (var second = AuthedGet($"{Url}?code=BAD", token))
        {
            Assert.Equal(HttpStatusCode.BadRequest, (await client.SendAsync(second)).StatusCode);
        }

        using var third = AuthedGet($"{Url}?code=BAD", token);
        var throttled = await client.SendAsync(third);

        Assert.Equal(HttpStatusCode.TooManyRequests, throttled.StatusCode);
        Assert.True(throttled.Headers.RetryAfter?.Delta > TimeSpan.Zero);
        var problem = await throttled.Content.ReadFromJsonAsync<ProblemDetails>();
        Assert.NotNull(problem);
        Assert.Equal(429, problem.Status);
    }
}
