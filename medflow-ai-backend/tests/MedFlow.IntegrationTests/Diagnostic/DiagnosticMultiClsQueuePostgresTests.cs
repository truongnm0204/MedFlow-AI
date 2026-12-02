using MedFlow.Application.Common.Time;
using MedFlow.Application.DTOs.Diagnostic;
using MedFlow.Application.Interfaces.Services;
using MedFlow.Application.Services.Diagnostic;
using MedFlow.Application.Services.Payments;
using MedFlow.Application.Services.Visits;
using MedFlow.Application.Services.Visits.Journey;
using MedFlow.Domain.Constants;
using MedFlow.Domain.Entities;
using MedFlow.Domain.Enums;
using MedFlow.Domain.Exceptions;
using MedFlow.IntegrationTests.Auth;
using MedFlow.Infrastructure.Persistence;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Npgsql;

namespace MedFlow.IntegrationTests.Diagnostic;

[CollectionDefinition("DiagnosticMultiClsQueueSerial", DisableParallelization = true)]
public sealed class DiagnosticMultiClsQueueSerialCollection
{
}

/// <summary>
/// P2 mục C — mỗi chỉ định CLS đã settle có queue entry/STT riêng (migration 060) và QĐ5 chỉ chặn
/// phục vụ đồng thời tại hai điểm. Chạy SERIAL trên PostgreSQL; mỗi test dựng bệnh viện/khoa riêng.
/// </summary>
[Collection("DiagnosticMultiClsQueueSerial")]
public sealed class DiagnosticMultiClsQueuePostgresTests : AuthTestBase
{
    private const decimal Price = 120_000m;

    public DiagnosticMultiClsQueuePostgresTests(TestWebAppFactory factory)
        : base(factory)
    {
    }

    [Fact]
    public async Task ThreeSettledCharges_CreateThreeEntries_WithIndependentSequentialTickets()
    {
        var fx = await CreateFixtureAsync(orderCount: 3);
        var payment = await AddPaidPaymentAsync(fx.VisitId, fx.OrderCharges.Select(c => c.ChargeId).ToList());

        var result = await AutoEnrollAsync(payment.Id);

        Assert.NotNull(result);
        Assert.Equal(3, result!.Enqueued);
        Assert.Equal(0, result.Skipped);

        Db.ChangeTracker.Clear();
        var entries = await Db.QueueEntries.AsNoTracking()
            .Where(q => q.VisitId == fx.VisitId)
            .OrderBy(q => q.Id)
            .ToListAsync();
        Assert.Equal(3, entries.Count);
        Assert.All(entries, e =>
        {
            Assert.Equal("DIAGNOSTIC", e.QueueType);
            Assert.Equal("WAITING", e.Status);
            Assert.NotNull(e.DiagnosticOrderId);
            Assert.StartsWith("auto-cls:", e.IdempotencyKey);
        });

        var byPoint = entries
            .GroupBy(e => e.ServicePointId!.Value)
            .ToDictionary(g => g.Key, g => g.OrderBy(e => e.QueueNumber).ToList());
        Assert.Equal(2, byPoint.Count);
        var pointA = fx.OrderCharges.Where(o => o.ServicePointId == fx.ServicePointAId).Select(o => o.OrderId).ToHashSet();
        var entriesA = entries.Where(e => pointA.Contains(e.DiagnosticOrderId!.Value)).ToList();
        Assert.Equal(2, entriesA.Count);
        Assert.Equal([1, 2], entriesA.OrderBy(e => e.QueueNumber).Select(e => e.QueueNumber!.Value).ToArray());
        var entriesB = entries.Except(entriesA).ToList();
        Assert.Single(entriesB);
        Assert.Equal(1, entriesB[0].QueueNumber);

        Assert.Equal(3, entries.Select(e => e.QueueNumber).Count());
        Assert.Equal(3, entries.Select(e => e.IdempotencyKey).Distinct().Count());
    }

    [Fact]
    public async Task PartialSettlement_EnqueuesOnlyPaidOrder_AndJourneyShowsOthersUnpaid()
    {
        var fx = await CreateFixtureAsync(orderCount: 3);
        var paid = fx.OrderCharges[0];
        var payment = await AddPaidPaymentAsync(fx.VisitId, [paid.ChargeId]);

        var result = await AutoEnrollAsync(payment.Id);

        Assert.NotNull(result);
        Assert.Equal(1, result!.Enqueued);
        Db.ChangeTracker.Clear();
        var entries = await Db.QueueEntries.AsNoTracking()
            .Where(q => q.VisitId == fx.VisitId)
            .ToListAsync();
        var entry = Assert.Single(entries);
        Assert.Equal(paid.OrderId, entry.DiagnosticOrderId);

        var visit = await Db.Visits.AsNoTracking().SingleAsync(v => v.Id == fx.VisitId);
        var journey = await new VisitJourneyService(
                Db,
                Factory.Services.GetRequiredService<TimeProvider>())
            .GetJourneyAsync(visit);

        Assert.NotNull(journey);
        Assert.Equal(3, journey!.PendingDiagnostics.Count);
        var paidItem = journey.PendingDiagnostics.Single(d => d.OrderId == paid.OrderId);
        Assert.Equal("PAID", paidItem.PaymentStatus);
        Assert.Equal("C001", paidItem.TicketNo);
        Assert.Equal(entry.Id, paidItem.QueueEntryId);
        Assert.Equal("WAITING", paidItem.QueueStatus);

        foreach (var unpaidOrderId in fx.OrderCharges.Skip(1).Select(c => c.OrderId))
        {
            var item = journey.PendingDiagnostics.Single(d => d.OrderId == unpaidOrderId);
            Assert.Equal("UNPAID", item.PaymentStatus);
            Assert.Null(item.TicketNo);
            Assert.Null(item.QueueEntryId);
            Assert.Equal(0, item.WaitingAhead);
        }
    }

    [Fact]
    public async Task WaivedDiagnosticCharge_IsEnqueuedWithoutPayment()
    {
        var fx = await CreateFixtureAsync(orderCount: 1);
        var charge = await Db.VisitCharges.SingleAsync(c => c.Id == fx.OrderCharges[0].ChargeId);
        charge.PaymentRequirement = "WAIVED";
        charge.UnitPrice = 0m;
        await Db.SaveChangesAsync();

        await using var scope = Factory.Services.CreateAsyncScope();
        var svc = scope.ServiceProvider.GetRequiredService<IDiagnosticQueueAutoEnrollmentService>();
        var result = await svc.EnsureSettledOrdersEnqueuedAsync(fx.VisitId);

        Assert.NotNull(result);
        Assert.Equal(1, result!.Enqueued);
        Db.ChangeTracker.Clear();
        var entry = await Db.QueueEntries.AsNoTracking()
            .SingleAsync(q => q.VisitId == fx.VisitId);
        Assert.Equal(fx.OrderCharges[0].OrderId, entry.DiagnosticOrderId);
        Assert.Equal("WAITING", entry.Status);
    }

    [Fact]
    public async Task RepeatedAutoEnrollment_DoesNotCreateDuplicates()
    {
        var fx = await CreateFixtureAsync(orderCount: 3);
        var payment = await AddPaidPaymentAsync(fx.VisitId, fx.OrderCharges.Select(c => c.ChargeId).ToList());

        await AutoEnrollAsync(payment.Id);
        var second = await AutoEnrollAsync(payment.Id);

        Assert.NotNull(second);
        Assert.Equal(0, second!.Enqueued);
        Assert.Equal(3, second.AlreadyEnqueued);
        Db.ChangeTracker.Clear();
        Assert.Equal(3, await Db.QueueEntries.CountAsync(q => q.VisitId == fx.VisitId));
    }

    [Fact]
    public async Task StartAtSecondPoint_WhileInProgressAtFirst_ReturnsQd5Conflict()
    {
        var fx = await CreateFixtureAsync(orderCount: 2);
        var staff = await AddDiagnosticStaffAsync(fx);
        var first = fx.OrderCharges[0];
        var second = fx.OrderCharges[1];
        await SeedPaidExecutingOrdersAsync(fx, staff, first, second);

        await using var scope = Factory.Services.CreateAsyncScope();
        var svc = scope.ServiceProvider.GetRequiredService<IDiagnosticServiceExecutionService>();

        var ex = await Assert.ThrowsAsync<ConflictException>(() =>
            svc.StartServiceExecutionAsync(staff.UserId, second.OrderCode));
        Assert.Contains("PATIENT_BUSY_AT_ANOTHER_POINT", ex.Message);
    }

    [Fact]
    public async Task CompleteFirstPoint_ThenCanStartAtSecondPoint()
    {
        var fx = await CreateFixtureAsync(orderCount: 2);
        var staff = await AddDiagnosticStaffAsync(fx);
        var first = fx.OrderCharges[0];
        var second = fx.OrderCharges[1];
        await SeedPaidExecutingOrdersAsync(fx, staff, first, second);

        await using var scope = Factory.Services.CreateAsyncScope();
        var svc = scope.ServiceProvider.GetRequiredService<IDiagnosticServiceExecutionService>();

        await svc.CompleteServiceExecutionAsync(staff.UserId, first.OrderCode);
        var started = await svc.StartServiceExecutionAsync(staff.UserId, second.OrderCode);

        Assert.Equal("IN_PROGRESS", started.CurrentStatus);

        Db.ChangeTracker.Clear();
        var firstEntry = await Db.QueueEntries.AsNoTracking()
            .SingleAsync(q => q.DiagnosticOrderId == first.OrderId && q.VisitId == fx.VisitId);
        Assert.Equal("COMPLETED", firstEntry.Status);
        var secondEntry = await Db.QueueEntries.AsNoTracking()
            .SingleAsync(q => q.DiagnosticOrderId == second.OrderId && q.VisitId == fx.VisitId);
        Assert.Equal("IN_PROGRESS", secondEntry.Status);
    }

    [Fact]
    public async Task DiagnosticReturnAndPharmacyActiveEntries_CanCoexist_ForSameVisit()
    {
        var fx = await CreateFixtureAsync(orderCount: 1);
        var now = HospitalClock.GetNow(TimeProvider.System);
        var today = DateOnly.FromDateTime(now);

        Db.QueueEntries.Add(new QueueEntry
        {
            VisitId = fx.VisitId,
            DiagnosticOrderId = fx.OrderCharges[0].OrderId,
            ServicePointId = fx.ServicePointAId,
            CurrentServicePointId = fx.ServicePointAId,
            QueueDate = today,
            QueueNumber = 91,
            QueueType = "DIAGNOSTIC",
            Status = "WAITING",
            PresenceStatus = "PRESENT",
            StateVersion = 1,
        });
        Db.QueueEntries.Add(new QueueEntry
        {
            VisitId = fx.VisitId,
            QueueDate = today,
            QueueNumber = 92,
            QueueType = "RETURN_CONSULTATION",
            Status = "WAITING",
            PresenceStatus = "PRESENT",
            StateVersion = 1,
        });
        Db.QueueEntries.Add(new QueueEntry
        {
            VisitId = fx.VisitId,
            QueueDate = today,
            QueueNumber = 93,
            QueueType = "PHARMACY",
            Status = "WAITING",
            PresenceStatus = "PRESENT",
            StateVersion = 1,
        });
        await Db.SaveChangesAsync();

        Db.ChangeTracker.Clear();
        var types = await Db.QueueEntries.AsNoTracking()
            .Where(q => q.VisitId == fx.VisitId)
            .Select(q => q.QueueType)
            .ToListAsync();
        Assert.Equal(3, types.Count);
        Assert.Contains("DIAGNOSTIC", types);
        Assert.Contains("RETURN_CONSULTATION", types);
        Assert.Contains("PHARMACY", types);

        // CLS đang WAITING không chặn tạo lượt quay lại/nhà thuốc (QĐ5 chỉ chặn khi đang phục vụ).
        await PatientSingleActiveQueueGuard.EnsureNoOtherInServiceQueueAsync(
            Db,
            fx.PatientId,
            fx.HospitalId,
            today);
    }

    [Fact]
    public async Task Migration060_AppliesTwiceIdempotently_AndSplitsIndexes()
    {
        var repoRoot = ResolveRepoRoot();
        var sql = await File.ReadAllTextAsync(
            Path.Combine(repoRoot, "database", "migrations", "060_multi_cls_queue_indexes.sql"));
        await Db.Database.ExecuteSqlRawAsync(sql);
        await Db.Database.ExecuteSqlRawAsync(sql);

        var names = await ReadIndexNamesAsync();
        Assert.DoesNotContain("ux_queue_entries_one_active_post_exam_per_visit", names);
        Assert.Contains("ux_queue_entries_one_active_diagnostic_per_order", names);
        Assert.Contains("ux_queue_entries_one_active_return_per_visit", names);
        Assert.Contains("ux_queue_entries_one_active_pharmacy_per_visit", names);
    }

    [Fact]
    public async Task PaymentWhileDoctorSessionOpen_SkipsHandoff_ThenCloseSessionEnqueuesEveryPaidOrder()
    {
        // Ca P0 (VIS-D02): bác sĩ còn phiên khám IN_PROGRESS, lễ tân thu CLS -> enrollment bị chặn
        // CLINICAL_HANDOFF_REQUIRED; sau khi kết thúc phiên, hook close phải cấp đủ entry cho MỌI
        // chỉ định đã trả (không phụ thuộc intent đã terminal).
        var fx = await CreateFixtureAsync(orderCount: 2);
        var payment = await AddPaidPaymentAsync(fx.VisitId, fx.OrderCharges.Select(c => c.ChargeId).ToList());

        var examPoint = await Db.QueueServicePoints.AsNoTracking()
            .Where(sp => sp.HospitalId == fx.HospitalId && sp.PointType == "DIAGNOSTIC")
            .OrderBy(sp => sp.Id)
            .FirstAsync();
        var examEntry = new QueueEntry
        {
            VisitId = fx.VisitId,
            QueueType = "EXAMINATION",
            ServicePointId = examPoint.Id,
            CurrentServicePointId = examPoint.Id,
            QueueDate = HospitalClock.GetToday(TimeProvider.System),
            QueueNumber = 900,
            Status = "IN_PROGRESS",
            PresenceStatus = "PRESENT",
            StateVersion = 1,
        };
        Db.QueueEntries.Add(examEntry);
        var visit = await Db.Visits.FirstAsync(v => v.Id == fx.VisitId);
        visit.Status = "IN_PROGRESS";
        await Db.SaveChangesAsync();

        var blocked = await AutoEnrollAsync(payment.Id);
        Assert.NotNull(blocked);
        Assert.Equal(0, blocked!.Enqueued);
        Assert.Contains(
            blocked.Items,
            i => string.Equals(
                i.OutcomeCode,
                DiagnosticQueueAutoEnrollmentService.OutcomeSkippedClinicalSessionOpen,
                StringComparison.OrdinalIgnoreCase));

        Db.ChangeTracker.Clear();
        Assert.False(await Db.QueueEntries.AsNoTracking()
            .AnyAsync(q => q.VisitId == fx.VisitId && q.QueueType == "DIAGNOSTIC"));

        // Kết thúc phiên khám: entry khám COMPLETED, visit sang chờ kết quả; hook close chạy enrollment.
        var trackedExam = await Db.QueueEntries.FirstAsync(q => q.Id == examEntry.Id);
        trackedExam.Status = "COMPLETED";
        trackedExam.CompletedAt = HospitalClock.GetNow(TimeProvider.System);
        var trackedVisit = await Db.Visits.FirstAsync(v => v.Id == fx.VisitId);
        trackedVisit.Status = "AWAITING_RESULTS";
        await Db.SaveChangesAsync();

        await using (var scope = Factory.Services.CreateAsyncScope())
        {
            var svc = scope.ServiceProvider.GetRequiredService<IDiagnosticQueueAutoEnrollmentService>();
            var afterClose = await svc.EnsureSettledOrdersEnqueuedAsync(fx.VisitId);
            Assert.NotNull(afterClose);
            Assert.Equal(2, afterClose!.Enqueued);
        }

        Db.ChangeTracker.Clear();
        var entries = await Db.QueueEntries.AsNoTracking()
            .Where(q => q.VisitId == fx.VisitId && q.QueueType == "DIAGNOSTIC")
            .ToListAsync();
        Assert.Equal(2, entries.Count);
        Assert.All(entries, e => Assert.Equal("WAITING", e.Status));

        // Replay sau khi đóng phiên không tạo trùng.
        await using (var scope = Factory.Services.CreateAsyncScope())
        {
            var svc = scope.ServiceProvider.GetRequiredService<IDiagnosticQueueAutoEnrollmentService>();
            await svc.EnsureSettledOrdersEnqueuedAsync(fx.VisitId);
        }

        Assert.Equal(2, await Db.QueueEntries.AsNoTracking()
            .CountAsync(q => q.VisitId == fx.VisitId && q.QueueType == "DIAGNOSTIC"));
    }

    private async Task<DiagnosticAutoEnrollmentResultDto?> AutoEnrollAsync(long paymentId)
    {
        await using var scope = Factory.Services.CreateAsyncScope();
        var svc = scope.ServiceProvider.GetRequiredService<IDiagnosticQueueAutoEnrollmentService>();
        return await svc.ProcessPostPaymentAsync(paymentId);
    }

    private async Task<Payment> AddPaidPaymentAsync(long visitId, IReadOnlyList<long> chargeIds)
    {
        var now = HospitalClock.GetNow(TimeProvider.System);
        var total = chargeIds.Count * Price;
        var payment = Payment.CreateAllocatedQr(
            visitId,
            singleVisitChargeId: chargeIds.Count == 1 ? chargeIds[0] : null,
            totalAmount: total,
            createdAtLocal: now,
            idempotencyKey: $"test-pay-{Guid.NewGuid():N}",
            status: PaymentStatuses.Paid);
        payment.PaidAt = now;
        Db.Payments.Add(payment);
        await Db.SaveChangesAsync();

        foreach (var chargeId in chargeIds)
        {
            Db.PaymentAllocations.Add(PaymentAllocation.Create(
                payment.Id,
                chargeId,
                visitId,
                Price,
                PaymentAllocationStatuses.Paid,
                now));
        }

        await Db.SaveChangesAsync();
        return payment;
    }

    private async Task<Fixture> CreateFixtureAsync(int orderCount)
    {
        var suffix = Guid.NewGuid().ToString("N")[..8].ToUpperInvariant();
        var now = HospitalClock.GetNow(TimeProvider.System);
        var today = DateOnly.FromDateTime(now);

        var hospital = new Hospital
        {
            HospitalCode = $"MC{suffix}",
            Name = $"Bệnh viện Multi CLS {suffix}",
            IsActive = true,
        };
        Db.Hospitals.Add(hospital);
        await Db.SaveChangesAsync();

        var dept = new Department
        {
            HospitalId = hospital.Id,
            DepartmentCode = $"MC{suffix}",
            Name = $"Khoa CLS {suffix}",
            IsActive = true,
        };
        Db.Departments.Add(dept);
        await Db.SaveChangesAsync();

        var serviceA = new Service
        {
            HospitalId = hospital.Id,
            DepartmentId = dept.Id,
            ServiceCode = $"XA{suffix}",
            Name = $"Xét nghiệm A {suffix}",
            ServiceType = "DIAGNOSTIC",
            IsActive = true,
        };
        var serviceB = new Service
        {
            HospitalId = hospital.Id,
            DepartmentId = dept.Id,
            ServiceCode = $"XB{suffix}",
            Name = $"Xét nghiệm B {suffix}",
            ServiceType = "DIAGNOSTIC",
            IsActive = true,
        };
        Db.Services.AddRange(serviceA, serviceB);
        await Db.SaveChangesAsync();

        var roomA = new HospitalRoom
        {
            HospitalId = hospital.Id,
            DepartmentId = dept.Id,
            RoomCode = $"RA{suffix}",
            Name = $"Phòng A {suffix}",
            RoomType = "DIAGNOSTIC",
            Capacity = 2,
            Status = "ACTIVE",
        };
        var roomB = new HospitalRoom
        {
            HospitalId = hospital.Id,
            DepartmentId = dept.Id,
            RoomCode = $"RB{suffix}",
            Name = $"Phòng B {suffix}",
            RoomType = "DIAGNOSTIC",
            Capacity = 2,
            Status = "ACTIVE",
        };
        Db.HospitalRooms.AddRange(roomA, roomB);
        await Db.SaveChangesAsync();

        var pointA = new QueueServicePoint
        {
            HospitalId = hospital.Id,
            RoomId = roomA.Id,
            ServiceId = serviceA.Id,
            PointType = "DIAGNOSTIC",
            Name = $"Điểm A {suffix}",
            IsActive = true,
        };
        var pointB = new QueueServicePoint
        {
            HospitalId = hospital.Id,
            RoomId = roomB.Id,
            ServiceId = serviceB.Id,
            PointType = "DIAGNOSTIC",
            Name = $"Điểm B {suffix}",
            IsActive = true,
        };
        Db.QueueServicePoints.AddRange(pointA, pointB);
        await Db.SaveChangesAsync();

        var patient = new Patient
        {
            PatientCode = $"PC{suffix}",
            FullName = $"Bệnh nhân Multi CLS {suffix}",
            Gender = "MALE",
            Status = "ACTIVE",
        };
        Db.Patients.Add(patient);
        await Db.SaveChangesAsync();

        var visit = new Visit
        {
            VisitCode = $"VIS-MC-{suffix}",
            PatientId = patient.Id,
            ExaminationRoomId = roomA.Id,
            Status = "AWAITING_RESULTS",
            CheckedInAt = now,
            LastPresentDate = today,
            LastResumedAt = now,
            PresenceState = VisitPresenceStates.Present,
            PresenceSessionNo = 1,
        };
        Db.Visits.Add(visit);
        await Db.SaveChangesAsync();

        var orderCharges = new List<OrderChargeRow>();
        for (var index = 0; index < orderCount; index++)
        {
            var isServiceA = orderCount switch
            {
                1 => true,
                2 => index == 0,
                _ => index < 2,
            };
            var service = isServiceA ? serviceA : serviceB;
            var pointId = isServiceA ? pointA.Id : pointB.Id;

            var order = new DiagnosticOrder
            {
                OrderCode = $"DIA-MC-{suffix}-{index + 1}",
                VisitId = visit.Id,
                ServiceId = service.Id,
                Status = "CONFIRMED",
                SelectionStatus = DiagnosticSelectionStatuses.Accepted,
                AssignedServicePointId = pointId,
                OrderedAt = now,
                RequiredForConclusion = true,
                Priority = "NORMAL",
                SequenceNo = index + 1,
            };
            Db.DiagnosticOrders.Add(order);
            await Db.SaveChangesAsync();

            var charge = VisitCharge.CreateDiagnostic(
                visitId: visit.Id,
                diagnosticOrderId: order.Id,
                serviceId: service.Id,
                unitPrice: Price,
                createdAtLocal: now);
            Db.VisitCharges.Add(charge);
            await Db.SaveChangesAsync();

            orderCharges.Add(new OrderChargeRow(order.Id, order.OrderCode!, charge.Id, pointId));
        }

        return new Fixture(
            HospitalId: hospital.Id,
            DepartmentId: dept.Id,
            PatientId: patient.Id,
            VisitId: visit.Id,
            ServiceAId: serviceA.Id,
            ServiceBId: serviceB.Id,
            ServicePointAId: pointA.Id,
            ServicePointBId: pointB.Id,
            OrderCharges: orderCharges);
    }

    private async Task<StaffFixture> AddDiagnosticStaffAsync(Fixture fx)
    {
        var suffix = Guid.NewGuid().ToString("N")[..8].ToUpperInvariant();
        var role = await Db.Roles.AsNoTracking().FirstAsync(r => r.Code == RoleNames.DiagnosticStaff);
        await EnsureRolePermissionsAsync(role.Id);

        var user = new User
        {
            Email = $"mc-staff-{suffix}@medflow.test",
            AccountStatus = AccountStatus.ACTIVE,
        };
        Db.Users.Add(user);
        await Db.SaveChangesAsync();

        Db.UserRoles.Add(new UserRole { UserId = user.Id, RoleId = role.Id });

        var staff = new Staff
        {
            UserId = user.Id,
            HospitalId = fx.HospitalId,
            DepartmentId = fx.DepartmentId,
            StaffCode = $"MCS{suffix}",
            FullName = $"KTV Multi CLS {suffix}",
            Status = "ACTIVE",
        };
        Db.Staff.Add(staff);
        await Db.SaveChangesAsync();

        var today = DateOnly.FromDateTime(HospitalClock.GetNow(TimeProvider.System));
        foreach (var pointId in new[] { fx.ServicePointAId, fx.ServicePointBId })
        {
            Db.DiagnosticStaffAssignments.Add(new DiagnosticStaffAssignment
            {
                StaffId = staff.Id,
                ServicePointId = pointId,
                HospitalId = fx.HospitalId,
                EffectiveFrom = today,
                IsActive = true,
                CreatedAt = HospitalClock.GetNow(TimeProvider.System),
            });
        }

        await Db.SaveChangesAsync();
        return new StaffFixture(user.Id, staff.Id);
    }

    private async Task EnsureRolePermissionsAsync(long roleId)
    {
        var required = new[]
        {
            PermissionCodes.DiagnosticResultWrite,
            PermissionCodes.DiagnosticOrder,
            PermissionCodes.QueueManage,
        };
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

    private async Task SeedPaidExecutingOrdersAsync(
        Fixture fx,
        StaffFixture staff,
        params OrderChargeRow[] orders)
    {
        var now = HospitalClock.GetNow(TimeProvider.System);
        var today = DateOnly.FromDateTime(now);

        var payment = await AddPaidPaymentAsync(fx.VisitId, orders.Select(o => o.ChargeId).ToList());
        _ = payment;

        for (var index = 0; index < orders.Length; index++)
        {
            var row = orders[index];
            var order = await Db.DiagnosticOrders.SingleAsync(o => o.Id == row.OrderId);
            var isFirst = index == 0;
            var entry = new QueueEntry
            {
                VisitId = fx.VisitId,
                DiagnosticOrderId = order.Id,
                ServicePointId = row.ServicePointId,
                CurrentServicePointId = row.ServicePointId,
                QueueDate = today,
                QueueNumber = 100 + index,
                QueueType = "DIAGNOSTIC",
                Status = isFirst ? "IN_PROGRESS" : "WAITING",
                PresenceStatus = "PRESENT",
                ArrivedAt = now,
                ReadyAt = now,
                CalledAt = now,
                StartedAt = isFirst ? now : null,
                ArrivalClass = "WALK_IN",
                ManualPriority = "NORMAL",
                StateVersion = isFirst ? 2 : 1,
            };
            Db.QueueEntries.Add(entry);
            await Db.SaveChangesAsync();

            order.QueueEntryId = entry.Id;
            order.Status = isFirst ? "IN_PROGRESS" : "CONFIRMED";
            await Db.SaveChangesAsync();
        }

        _ = staff;
    }

    private async Task<HashSet<string>> ReadIndexNamesAsync()
    {
        var names = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        var connection = Db.Database.GetDbConnection();
        await using var command = connection.CreateCommand();
        command.CommandText = "SELECT indexname FROM pg_indexes WHERE tablename = 'queue_entries' AND indexname LIKE 'ux_queue_entries_%'";
        if (connection.State != System.Data.ConnectionState.Open)
        {
            await connection.OpenAsync();
        }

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
        long VisitId,
        long ServiceAId,
        long ServiceBId,
        long ServicePointAId,
        long ServicePointBId,
        IReadOnlyList<OrderChargeRow> OrderCharges);

    private sealed record OrderChargeRow(
        long OrderId,
        string OrderCode,
        long ChargeId,
        long ServicePointId);

    private sealed record StaffFixture(long UserId, long StaffId);
}
