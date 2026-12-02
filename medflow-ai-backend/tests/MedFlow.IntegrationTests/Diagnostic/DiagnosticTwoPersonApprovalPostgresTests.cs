using MedFlow.Application.Common.Time;
using MedFlow.Application.DTOs.Diagnostic;
using MedFlow.Application.Interfaces.Services;
using MedFlow.Application.Services.Diagnostic;
using MedFlow.Domain.Constants;
using MedFlow.Domain.Entities;
using MedFlow.Domain.Enums;
using MedFlow.Domain.Exceptions;
using MedFlow.IntegrationTests.Auth;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;

namespace MedFlow.IntegrationTests.Diagnostic;

[CollectionDefinition("DiagnosticTwoPersonApprovalSerial", DisableParallelization = true)]
public sealed class DiagnosticTwoPersonApprovalSerialCollection
{
}

/// <summary>
/// P2 mục E — luật duyệt 2 người theo dịch vụ (migration 059). Chạy SERIAL trên PostgreSQL test;
/// mỗi test dựng bệnh viện/khoa/dịch vụ riêng nên không phụ thuộc dữ liệu seed.
/// </summary>
[Collection("DiagnosticTwoPersonApprovalSerial")]
public sealed class DiagnosticTwoPersonApprovalPostgresTests : AuthTestBase
{
    public DiagnosticTwoPersonApprovalPostgresTests(TestWebAppFactory factory)
        : base(factory)
    {
    }

    [Fact]
    public async Task OnePersonService_ExistingVerifyFlowStillFinalizes_AndRecordsVerifyApproval()
    {
        var fx = await CreateFixtureAsync();
        var order = await SeedOrderAsync(fx, fx.OnePersonServiceId, fx.OnePersonServicePointId);
        await using var scope = Factory.Services.CreateAsyncScope();
        var svc = scope.ServiceProvider.GetRequiredService<IDiagnosticResultEntryService>();

        var entered = await svc.EnterDiagnosticResultAsync(
            fx.EntererUserId,
            order.OrderCode,
            new EnterDiagnosticResultRequest(
                ResultText: "Công thức máu trong giới hạn bình thường",
                Conclusion: "Không phát hiện bất thường",
                Status: "PENDING_VERIFY"));
        Assert.False(entered.IsFinalized);
        Assert.Equal("PENDING_VERIFY", entered.ResultStatus);

        var verified = await svc.VerifyDiagnosticResultAsync(
            fx.VerifierUserId,
            order.OrderCode,
            new VerifyDiagnosticResultRequest(
                ResultText: "Công thức máu trong giới hạn bình thường",
                Conclusion: "Không phát hiện bất thường",
                VerificationNote: "Đã thẩm định độc lập"));

        Assert.True(verified.IsFinalized);
        Assert.Equal("VERIFIED", verified.ResultStatus);

        Db.ChangeTracker.Clear();
        var row = await Db.DiagnosticResults.AsNoTracking()
            .SingleAsync(r => r.DiagnosticOrderId == order.OrderId);
        Assert.Equal("VERIFIED", row.Status);
        Assert.NotNull(row.FinalizedAt);

        var approvals = await Db.DiagnosticResultApprovals.AsNoTracking()
            .Where(a => a.DiagnosticResultId == row.Id)
            .ToListAsync();
        var verifyApproval = Assert.Single(approvals);
        Assert.Equal("VERIFY", verifyApproval.Role);
        Assert.Equal(fx.VerifierUserId, verifyApproval.ApproverUserId);

        var approvalsStatus = await svc.GetDiagnosticResultApprovalsAsync(fx.EntererUserId, order.OrderCode);
        Assert.Equal(1, approvalsStatus.RequiredApprovals);
        Assert.True(approvalsStatus.IsFinalized);
    }

    [Fact]
    public async Task TwoPersonService_FirstApprovalStaysPending_SecondApprovalFinalizesAndUnlocksReturnGate()
    {
        var fx = await CreateFixtureAsync();
        var order = await SeedOrderAsync(fx, fx.TwoPersonServiceId, fx.TwoPersonServicePointId);
        await using var scope = Factory.Services.CreateAsyncScope();
        var svc = scope.ServiceProvider.GetRequiredService<IDiagnosticResultEntryService>();

        var entered = await svc.EnterDiagnosticResultAsync(
            fx.EntererUserId,
            order.OrderCode,
            new EnterDiagnosticResultRequest(
                ResultText: "Siêu âm bụng không thấy bất thường",
                Conclusion: "Bình thường",
                Status: "DRAFT"));
        Assert.False(entered.IsFinalized);

        var first = await svc.ApproveDiagnosticResultAsync(
            fx.VerifierUserId,
            order.OrderCode,
            new ApproveDiagnosticResultRequest("VERIFY", "Người thứ nhất duyệt"));
        Assert.Equal("PENDING_SECOND", first.Status);
        Assert.False(first.IsFinalized);
        Assert.Equal(1, first.DoneApprovals);
        Assert.Equal(2, first.RequiredApprovals);
        Assert.True(first.CanFinalize);

        Db.ChangeTracker.Clear();
        var afterFirst = await Db.DiagnosticResults.AsNoTracking()
            .SingleAsync(r => r.DiagnosticOrderId == order.OrderId);
        Assert.Null(afterFirst.FinalizedAt);
        Assert.Equal("PENDING_SECOND", afterFirst.Status);

        var visitAfterFirst = await Db.Visits.AsNoTracking().SingleAsync(v => v.Id == order.VisitId);
        Assert.Null(visitAfterFirst.ReadyForReturnAt);
        var orderAfterFirst = await Db.DiagnosticOrders.AsNoTracking().SingleAsync(o => o.Id == order.OrderId);
        Assert.NotEqual("COMPLETED", orderAfterFirst.Status);

        var second = await svc.ApproveDiagnosticResultAsync(
            fx.FinalizerUserId,
            order.OrderCode,
            new ApproveDiagnosticResultRequest("FINALIZE", "Người thứ hai duyệt"));
        Assert.Equal("FINALIZED", second.Status);
        Assert.True(second.IsFinalized);
        Assert.Equal(2, second.DoneApprovals);
        Assert.False(second.CanFinalize);

        Db.ChangeTracker.Clear();
        var afterSecond = await Db.DiagnosticResults.AsNoTracking()
            .SingleAsync(r => r.DiagnosticOrderId == order.OrderId);
        Assert.Equal("FINALIZED", afterSecond.Status);
        Assert.NotNull(afterSecond.FinalizedAt);
        Assert.Equal(fx.FinalizerStaffId, afterSecond.FinalizedByStaffId);

        var readyAfterSecond = await Db.Visits.AsNoTracking().SingleAsync(v => v.Id == order.VisitId);
        Assert.NotNull(readyAfterSecond.ReadyForReturnAt);

        var completedOrder = await Db.DiagnosticOrders.AsNoTracking().SingleAsync(o => o.Id == order.OrderId);
        Assert.Equal("COMPLETED", completedOrder.Status);

        var approvals = await Db.DiagnosticResultApprovals.AsNoTracking()
            .Where(a => a.DiagnosticResultId == afterSecond.Id)
            .OrderBy(a => a.Id)
            .ToListAsync();
        Assert.Equal(2, approvals.Count);
        Assert.Equal(["VERIFY", "FINALIZE"], approvals.Select(a => a.Role).ToArray());
        Assert.NotEqual(approvals[0].ApproverUserId, approvals[1].ApproverUserId);

        var audits = await Db.AuditLogs.AsNoTracking()
            .CountAsync(log => log.Action == DiagnosticResultEntryService.DiagnosticResultApprovedAction &&
                               log.EntityType == DiagnosticResultEntryService.DiagnosticResultEntityType &&
                               log.EntityId == afterSecond.Id.ToString());
        Assert.Equal(2, audits);
    }

    [Fact]
    public async Task TwoPersonService_SameApproverCannotTakeBothRoles()
    {
        var fx = await CreateFixtureAsync();
        var order = await SeedOrderAsync(fx, fx.TwoPersonServiceId, fx.TwoPersonServicePointId);
        await using var scope = Factory.Services.CreateAsyncScope();
        var svc = scope.ServiceProvider.GetRequiredService<IDiagnosticResultEntryService>();

        await EnterDraftAsync(svc, fx.EntererUserId, order.OrderCode);
        await svc.ApproveDiagnosticResultAsync(
            fx.VerifierUserId,
            order.OrderCode,
            new ApproveDiagnosticResultRequest("VERIFY", null));

        var ex = await Assert.ThrowsAsync<ConflictException>(() =>
            svc.ApproveDiagnosticResultAsync(
                fx.VerifierUserId,
                order.OrderCode,
                new ApproveDiagnosticResultRequest("FINALIZE", null)));
        Assert.Contains("SAME_APPROVER", ex.Message);
    }

    [Fact]
    public async Task TwoPersonService_DuplicateRoleIsRejected()
    {
        var fx = await CreateFixtureAsync();
        var order = await SeedOrderAsync(fx, fx.TwoPersonServiceId, fx.TwoPersonServicePointId);
        await using var scope = Factory.Services.CreateAsyncScope();
        var svc = scope.ServiceProvider.GetRequiredService<IDiagnosticResultEntryService>();

        await EnterDraftAsync(svc, fx.EntererUserId, order.OrderCode);
        await svc.ApproveDiagnosticResultAsync(
            fx.VerifierUserId,
            order.OrderCode,
            new ApproveDiagnosticResultRequest("VERIFY", null));

        var ex = await Assert.ThrowsAsync<ConflictException>(() =>
            svc.ApproveDiagnosticResultAsync(
                fx.FinalizerUserId,
                order.OrderCode,
                new ApproveDiagnosticResultRequest("VERIFY", null)));
        Assert.Contains("ALREADY_APPROVED", ex.Message);
    }

    [Fact]
    public async Task TwoPersonService_EditingAfterApprovalResetsApprovalsAndStatus()
    {
        var fx = await CreateFixtureAsync();
        var order = await SeedOrderAsync(fx, fx.TwoPersonServiceId, fx.TwoPersonServicePointId);
        await using var scope = Factory.Services.CreateAsyncScope();
        var svc = scope.ServiceProvider.GetRequiredService<IDiagnosticResultEntryService>();

        await EnterDraftAsync(svc, fx.EntererUserId, order.OrderCode);
        await svc.ApproveDiagnosticResultAsync(
            fx.VerifierUserId,
            order.OrderCode,
            new ApproveDiagnosticResultRequest("VERIFY", "Duyệt lần đầu"));

        Db.ChangeTracker.Clear();
        var beforeEdit = await Db.DiagnosticResults.AsNoTracking()
            .SingleAsync(r => r.DiagnosticOrderId == order.OrderId);
        Assert.Equal(1, await Db.DiagnosticResultApprovals.CountAsync(a => a.DiagnosticResultId == beforeEdit.Id));

        var edited = await svc.EnterDiagnosticResultAsync(
            fx.EntererUserId,
            order.OrderCode,
            new EnterDiagnosticResultRequest(
                ResultText: "Siêu âm bụng có nang đơn thuần 12mm",
                Conclusion: "Theo dõi nang đơn thuần",
                Status: "DRAFT"));
        Assert.False(edited.IsFinalized);
        Assert.Equal("DRAFT", edited.ResultStatus);

        Db.ChangeTracker.Clear();
        var afterEdit = await Db.DiagnosticResults.AsNoTracking()
            .SingleAsync(r => r.DiagnosticOrderId == order.OrderId);
        Assert.Equal("DRAFT", afterEdit.Status);
        Assert.Null(afterEdit.FinalizedAt);
        Assert.Equal(0, await Db.DiagnosticResultApprovals.CountAsync(a => a.DiagnosticResultId == afterEdit.Id));

        var resetAudit = await Db.AuditLogs.AsNoTracking()
            .CountAsync(log => log.Action == DiagnosticResultEntryService.DiagnosticResultApprovalsResetAction &&
                               log.EntityId == afterEdit.Id.ToString());
        Assert.Equal(1, resetAudit);

        // Sau khi reset, phải duyệt lại từ VERIFY mới FINALIZE được.
        var reverify = await svc.ApproveDiagnosticResultAsync(
            fx.VerifierUserId,
            order.OrderCode,
            new ApproveDiagnosticResultRequest("VERIFY", "Duyệt lại"));
        Assert.Equal("PENDING_SECOND", reverify.Status);
    }

    [Fact]
    public async Task TwoPersonService_AmendAfterFinalizeResetsApprovalsAndClearsReturnReady()
    {
        var fx = await CreateFixtureAsync();
        var order = await SeedOrderAsync(fx, fx.TwoPersonServiceId, fx.TwoPersonServicePointId);
        await using var scope = Factory.Services.CreateAsyncScope();
        var svc = scope.ServiceProvider.GetRequiredService<IDiagnosticResultEntryService>();

        await EnterDraftAsync(svc, fx.EntererUserId, order.OrderCode);
        await svc.ApproveDiagnosticResultAsync(
            fx.VerifierUserId,
            order.OrderCode,
            new ApproveDiagnosticResultRequest("VERIFY", null));
        var finalized = await svc.ApproveDiagnosticResultAsync(
            fx.FinalizerUserId,
            order.OrderCode,
            new ApproveDiagnosticResultRequest("FINALIZE", null));
        Assert.True(finalized.IsFinalized);

        Db.ChangeTracker.Clear();
        var readyVisit = await Db.Visits.AsNoTracking().SingleAsync(v => v.Id == order.VisitId);
        Assert.NotNull(readyVisit.ReadyForReturnAt);

        var amended = await svc.UpdateDiagnosticResultAsync(
            fx.EntererUserId,
            order.OrderCode,
            new UpdateDiagnosticResultRequest(
                ResultText: "Kết quả chỉnh sửa sau khi đã chốt",
                Conclusion: "Cần duyệt lại",
                CorrectionReason: "Bổ sung thông tin sau kiểm tra"));
        Assert.False(amended.IsFinalized);
        Assert.Equal("DRAFT", amended.ResultStatus);

        Db.ChangeTracker.Clear();
        var result = await Db.DiagnosticResults.AsNoTracking()
            .SingleAsync(r => r.DiagnosticOrderId == order.OrderId);
        Assert.Equal("DRAFT", result.Status);
        Assert.Null(result.FinalizedAt);
        Assert.Equal(0, await Db.DiagnosticResultApprovals.CountAsync(a => a.DiagnosticResultId == result.Id));

        var visit = await Db.Visits.AsNoTracking().SingleAsync(v => v.Id == order.VisitId);
        Assert.Null(visit.ReadyForReturnAt);
    }

    [Fact]
    public async Task TwoPersonService_ApproverOutsideDepartmentIsForbidden()
    {
        var fx = await CreateFixtureAsync();
        var order = await SeedOrderAsync(fx, fx.TwoPersonServiceId, fx.TwoPersonServicePointId);
        await using var scope = Factory.Services.CreateAsyncScope();
        var svc = scope.ServiceProvider.GetRequiredService<IDiagnosticResultEntryService>();

        await EnterDraftAsync(svc, fx.EntererUserId, order.OrderCode);

        await Assert.ThrowsAsync<ForbiddenException>(() =>
            svc.ApproveDiagnosticResultAsync(
                fx.OutsiderUserId,
                order.OrderCode,
                new ApproveDiagnosticResultRequest("VERIFY", null)));

        await Assert.ThrowsAsync<ForbiddenException>(() =>
            svc.GetDiagnosticResultApprovalsAsync(fx.OutsiderUserId, order.OrderCode));
    }

    [Fact]
    public async Task EntererCannotSelfApprove()
    {
        var fx = await CreateFixtureAsync();
        var order = await SeedOrderAsync(fx, fx.TwoPersonServiceId, fx.TwoPersonServicePointId);
        await using var scope = Factory.Services.CreateAsyncScope();
        var svc = scope.ServiceProvider.GetRequiredService<IDiagnosticResultEntryService>();

        await EnterDraftAsync(svc, fx.EntererUserId, order.OrderCode);

        var ex = await Assert.ThrowsAsync<ConflictException>(() =>
            svc.ApproveDiagnosticResultAsync(
                fx.EntererUserId,
                order.OrderCode,
                new ApproveDiagnosticResultRequest("VERIFY", null)));
        Assert.Contains("SELF_APPROVAL", ex.Message);
    }

    private static async Task EnterDraftAsync(
        IDiagnosticResultEntryService svc,
        long entererUserId,
        string orderCode)
    {
        await svc.EnterDiagnosticResultAsync(
            entererUserId,
            orderCode,
            new EnterDiagnosticResultRequest(
                ResultText: "Kết quả cận lâm sàng kiểm thử",
                Conclusion: "Chưa kết luận cuối",
                Status: "DRAFT"));
    }

    private async Task<SeedOrder> SeedOrderAsync(Fixture fx, long serviceId, long servicePointId)
    {
        var suffix = Guid.NewGuid().ToString("N")[..8].ToUpperInvariant();
        var nowLocal = HospitalClock.GetNow(TimeProvider.System);

        var visit = new Visit
        {
            VisitCode = $"VIS-E-{suffix}",
            PatientId = fx.PatientId,
            Status = "AWAITING_DIAGNOSTIC",
            CheckedInAt = nowLocal,
        };
        Db.Visits.Add(visit);
        await Db.SaveChangesAsync();

        var queue = new QueueEntry
        {
            VisitId = visit.Id,
            ServicePointId = servicePointId,
            CurrentServicePointId = servicePointId,
            QueueDate = DateOnly.FromDateTime(nowLocal),
            QueueNumber = Random.Shared.Next(1, 900),
            QueueType = "DIAGNOSTIC",
            Status = "IN_PROGRESS",
            PresenceStatus = "PRESENT",
            ArrivalClass = "WALK_IN",
            ManualPriority = "NORMAL",
            ArrivedAt = nowLocal,
            ReadyAt = nowLocal,
            CalledAt = nowLocal,
            StartedAt = nowLocal,
            StateVersion = 2,
        };
        Db.QueueEntries.Add(queue);
        await Db.SaveChangesAsync();

        var order = new DiagnosticOrder
        {
            OrderCode = $"ORD-E-{suffix}",
            VisitId = visit.Id,
            ServiceId = serviceId,
            QueueEntryId = queue.Id,
            Status = "IN_PROGRESS",
            SelectionStatus = DiagnosticSelectionStatuses.Accepted,
            AssignedServicePointId = servicePointId,
            OrderedAt = nowLocal,
            RequiredForConclusion = true,
            Priority = "NORMAL",
        };
        Db.DiagnosticOrders.Add(order);
        await Db.SaveChangesAsync();

        queue.DiagnosticOrderId = order.Id;
        await Db.SaveChangesAsync();

        return new SeedOrder(order.Id, order.OrderCode!, visit.Id);
    }

    private async Task<Fixture> CreateFixtureAsync()
    {
        var suffix = Guid.NewGuid().ToString("N")[..8].ToUpperInvariant();
        var nowLocal = HospitalClock.GetNow(TimeProvider.System);

        var diagRole = await Db.Roles.AsNoTracking().FirstAsync(r => r.Code == RoleNames.DiagnosticStaff);
        await EnsureRolePermissionsAsync(diagRole.Id);

        var hospital = new Hospital
        {
            HospitalCode = $"E2P{suffix}",
            Name = $"Bệnh viện Test P2E {suffix}",
            IsActive = true,
        };
        Db.Hospitals.Add(hospital);
        await Db.SaveChangesAsync();

        var deptA = new Department
        {
            HospitalId = hospital.Id,
            DepartmentCode = $"DA{suffix}",
            Name = $"Khoa CLS A {suffix}",
            IsActive = true,
        };
        var deptB = new Department
        {
            HospitalId = hospital.Id,
            DepartmentCode = $"DB{suffix}",
            Name = $"Khoa CLS B {suffix}",
            IsActive = true,
        };
        Db.Departments.AddRange(deptA, deptB);
        await Db.SaveChangesAsync();

        var twoPersonService = new Service
        {
            HospitalId = hospital.Id,
            DepartmentId = deptA.Id,
            ServiceCode = $"XN2{suffix}",
            Name = $"Xét nghiệm 2 người {suffix}",
            ServiceType = "DIAGNOSTIC",
            RequiresResultVerification = true,
            RequiresTwoPersonApproval = true,
            IsActive = true,
        };
        var onePersonService = new Service
        {
            HospitalId = hospital.Id,
            DepartmentId = deptA.Id,
            ServiceCode = $"XN1{suffix}",
            Name = $"Xét nghiệm 1 người {suffix}",
            ServiceType = "DIAGNOSTIC",
            RequiresResultVerification = true,
            RequiresTwoPersonApproval = false,
            IsActive = true,
        };
        Db.Services.AddRange(twoPersonService, onePersonService);
        await Db.SaveChangesAsync();

        var twoRoom = new HospitalRoom
        {
            HospitalId = hospital.Id,
            DepartmentId = deptA.Id,
            RoomCode = $"R2{suffix}",
            Name = $"Phòng 2 người {suffix}",
            RoomType = "DIAGNOSTIC",
            Capacity = 2,
            Status = "ACTIVE",
        };
        var oneRoom = new HospitalRoom
        {
            HospitalId = hospital.Id,
            DepartmentId = deptA.Id,
            RoomCode = $"R1{suffix}",
            Name = $"Phòng 1 người {suffix}",
            RoomType = "DIAGNOSTIC",
            Capacity = 2,
            Status = "ACTIVE",
        };
        Db.HospitalRooms.AddRange(twoRoom, oneRoom);
        await Db.SaveChangesAsync();

        var twoSp = new QueueServicePoint
        {
            HospitalId = hospital.Id,
            RoomId = twoRoom.Id,
            ServiceId = twoPersonService.Id,
            PointType = "DIAGNOSTIC",
            Name = $"Điểm 2 người {suffix}",
            IsActive = true,
        };
        var oneSp = new QueueServicePoint
        {
            HospitalId = hospital.Id,
            RoomId = oneRoom.Id,
            ServiceId = onePersonService.Id,
            PointType = "DIAGNOSTIC",
            Name = $"Điểm 1 người {suffix}",
            IsActive = true,
        };
        Db.QueueServicePoints.AddRange(twoSp, oneSp);
        await Db.SaveChangesAsync();

        var enterer = await AddStaffAsync($"e1-{suffix}", $"SE1{suffix}", deptA.Id, hospital.Id, diagRole.Id);
        var verifier = await AddStaffAsync($"e2-{suffix}", $"SE2{suffix}", deptA.Id, hospital.Id, diagRole.Id);
        var finalizer = await AddStaffAsync($"e3-{suffix}", $"SE3{suffix}", deptA.Id, hospital.Id, diagRole.Id);
        var outsider = await AddStaffAsync($"e4-{suffix}", $"SE4{suffix}", deptB.Id, hospital.Id, diagRole.Id);

        var assignmentFrom = DateOnly.FromDateTime(nowLocal);
        foreach (var staff in new[] { enterer.StaffId, verifier.StaffId, finalizer.StaffId })
        {
            Db.DiagnosticStaffAssignments.Add(new DiagnosticStaffAssignment
            {
                StaffId = staff,
                ServicePointId = twoSp.Id,
                HospitalId = hospital.Id,
                EffectiveFrom = assignmentFrom,
                IsActive = true,
                CreatedAt = nowLocal,
            });
            Db.DiagnosticStaffAssignments.Add(new DiagnosticStaffAssignment
            {
                StaffId = staff,
                ServicePointId = oneSp.Id,
                HospitalId = hospital.Id,
                EffectiveFrom = assignmentFrom,
                IsActive = true,
                CreatedAt = nowLocal,
            });
        }

        // Outsider passes the room-scope check but fails the department scope check.
        Db.DiagnosticStaffAssignments.Add(new DiagnosticStaffAssignment
        {
            StaffId = outsider.StaffId,
            ServicePointId = twoSp.Id,
            HospitalId = hospital.Id,
            EffectiveFrom = assignmentFrom,
            IsActive = true,
            CreatedAt = nowLocal,
        });

        var patientUser = new User
        {
            Email = $"p2e-{suffix}@medflow.test",
            AccountStatus = AccountStatus.ACTIVE,
        };
        Db.Users.Add(patientUser);
        await Db.SaveChangesAsync();
        var patient = new Patient
        {
            UserId = patientUser.Id,
            PatientCode = $"PE{suffix}",
            FullName = "Bệnh nhân P2E",
            Gender = "MALE",
            Status = "ACTIVE",
        };
        Db.Patients.Add(patient);
        await Db.SaveChangesAsync();

        return new Fixture(
            HospitalId: hospital.Id,
            TwoPersonServiceId: twoPersonService.Id,
            OnePersonServiceId: onePersonService.Id,
            TwoPersonServicePointId: twoSp.Id,
            OnePersonServicePointId: oneSp.Id,
            EntererUserId: enterer.UserId,
            VerifierUserId: verifier.UserId,
            FinalizerUserId: finalizer.UserId,
            OutsiderUserId: outsider.UserId,
            FinalizerStaffId: finalizer.StaffId,
            PatientId: patient.Id);
    }

    private async Task<(long UserId, long StaffId)> AddStaffAsync(
        string emailPrefix,
        string staffCode,
        long departmentId,
        long hospitalId,
        long diagnosticRoleId)
    {
        var user = new User
        {
            Email = $"{emailPrefix}@medflow.test",
            AccountStatus = AccountStatus.ACTIVE,
        };
        Db.Users.Add(user);
        await Db.SaveChangesAsync();

        Db.UserRoles.Add(new UserRole { UserId = user.Id, RoleId = diagnosticRoleId });

        var staff = new Staff
        {
            UserId = user.Id,
            HospitalId = hospitalId,
            DepartmentId = departmentId,
            StaffCode = staffCode,
            FullName = $"Nhân viên {staffCode}",
            Status = "ACTIVE",
        };
        Db.Staff.Add(staff);
        await Db.SaveChangesAsync();
        return (user.Id, staff.Id);
    }

    private async Task EnsureRolePermissionsAsync(long roleId)
    {
        var required = new[] { PermissionCodes.DiagnosticResultWrite, "DIAGNOSTIC_RESULT_READ" };
        var existingCodes = await (
                from rolePermission in Db.RolePermissions.AsNoTracking()
                join permission in Db.Permissions.AsNoTracking() on rolePermission.PermissionId equals permission.Id
                where rolePermission.RoleId == roleId
                select permission.Code)
            .ToListAsync();

        foreach (var code in required.Where(code => !existingCodes.Contains(code)))
        {
            var permission = await Db.Permissions.AsNoTracking().FirstOrDefaultAsync(p => p.Code == code);
            if (permission is not null)
            {
                Db.RolePermissions.Add(new RolePermission { RoleId = roleId, PermissionId = permission.Id });
            }
        }

        await Db.SaveChangesAsync();
    }

    private sealed record Fixture(
        long HospitalId,
        long TwoPersonServiceId,
        long OnePersonServiceId,
        long TwoPersonServicePointId,
        long OnePersonServicePointId,
        long EntererUserId,
        long VerifierUserId,
        long FinalizerUserId,
        long OutsiderUserId,
        long FinalizerStaffId,
        long PatientId);

    private sealed record SeedOrder(long OrderId, string OrderCode, long VisitId);
}
