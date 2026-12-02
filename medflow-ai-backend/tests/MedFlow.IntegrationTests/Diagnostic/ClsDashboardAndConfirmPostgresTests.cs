using MedFlow.Application.Common.Time;
using MedFlow.Application.DTOs.Diagnostic;
using MedFlow.Application.Services.Diagnostic;
using MedFlow.Application.Services.Payments;
using MedFlow.Domain.Constants;
using MedFlow.Domain.Entities;
using MedFlow.Domain.Enums;
using MedFlow.Infrastructure.Persistence;
using Microsoft.EntityFrameworkCore;

namespace MedFlow.IntegrationTests.Diagnostic;

[CollectionDefinition("ClsDashboardConfirmSerial", DisableParallelization = true)]
public sealed class ClsDashboardConfirmSerialCollection
{
}

/// <summary>
/// PostgreSQL integration coverage for the CLS dashboard LINQ translation fix and the
/// per-order payment gate behind "Xác nhận chỉ định CLS".
/// Runs serially; every row is uniquely named and removed in <c>finally</c>.
/// </summary>
[Collection("ClsDashboardConfirmSerial")]
public sealed class ClsDashboardAndConfirmPostgresTests : IAsyncDisposable
{
    private const string FallbackConnection =
        "Host=localhost;Port=5433;Database=medflow_test_cls;Username=postgres;Password=medflow_dev";

    private readonly MedFlowDbContext _db;
    private readonly string _suffix = Guid.NewGuid().ToString("N")[..8].ToUpperInvariant();

    public ClsDashboardAndConfirmPostgresTests()
    {
        var connectionString = Environment.GetEnvironmentVariable("ConnectionStrings__DefaultConnection")
            ?? Environment.GetEnvironmentVariable("MEDFLOW_TEST_DB")
            ?? FallbackConnection;

        // Never touch production/dev/e2e databases if a test runner has the wrong env var set.
        var database = connectionString
            .Split(';', StringSplitOptions.RemoveEmptyEntries)
            .Select(part => part.Split('=', 2))
            .Where(parts => parts.Length == 2 && parts[0].Trim().Equals("Database", StringComparison.OrdinalIgnoreCase))
            .Select(parts => parts[1].Trim())
            .FirstOrDefault() ?? string.Empty;
        if (database is "medflow_db" or "medflow_dev" ||
            database.EndsWith("_e2e", StringComparison.OrdinalIgnoreCase))
        {
            throw new InvalidOperationException($"Refusing to run integration writes against database '{database}'.");
        }

        var options = new DbContextOptionsBuilder<MedFlowDbContext>()
            .UseNpgsql(connectionString)
            .Options;
        _db = new MedFlowDbContext(options);
    }

    public async ValueTask DisposeAsync()
    {
        await _db.DisposeAsync();
    }

    [Fact]
    public async Task Dashboard_ScopedAppointmentsWithLowercaseDiagnosticQueue_TranslatesAndFiltersVisitsInDatabase()
    {
        var (actor, _) = await ResolveDiagnosticActorAsync();
        var seed = await SeedDashboardEncounterAsync(actor);
        try
        {
            var service = new DiagnosticDashboardService(_db);
            var result = await service.GetDashboardAsync(
                actor.UserId,
                new GetDiagnosticDashboardRequest(QueueLimit: 50, PendingResultLimit: 50));

            var queueItem = Assert.Single(
                result.Queue,
                item => item.PatientCode == seed.PatientCode);
            Assert.Equal(seed.TicketNo, queueItem.TicketNo);
            Assert.DoesNotContain(result.Queue, item => item.PatientCode == seed.OutOfScopePatientCode);
        }
        finally
        {
            await CleanupDashboardEncounterAsync(seed);
        }
    }

    [Fact]
    public async Task ConfirmEligibility_UnpaidOrderExposesReason_ThenPaidOrderBecomesConfirmableAndConfirms()
    {
        var (actor, _) = await ResolveDiagnosticActorAsync();
        var seed = await SeedDiagnosticOrderAsync(actor, paid: false);
        try
        {
            var service = new DiagnosticOrderReviewService(_db);

            var unpaid = await service.GetDiagnosticOrderByIdOrCodeAsync(actor.UserId, seed.OrderCode);
            Assert.False(unpaid.Order.CanConfirm);
            Assert.False(string.IsNullOrWhiteSpace(unpaid.Order.DisabledReason));
            Assert.Contains("thanh toán", unpaid.Order.DisabledReason, StringComparison.OrdinalIgnoreCase);
            Assert.Equal(unpaid.Order.DisabledReason, unpaid.Order.Eligibility.DisabledReason);

            await MarkChargePaidAsync(seed);

            var paid = await service.GetDiagnosticOrderByIdOrCodeAsync(actor.UserId, seed.OrderCode);
            Assert.True(paid.Order.CanConfirm);
            Assert.Null(paid.Order.DisabledReason);
            Assert.True(paid.Order.Eligibility.CanConfirm);
            Assert.True(paid.Order.Eligibility.IsEligible);

            var confirmed = await service.ConfirmDiagnosticOrderAsync(
                actor.UserId,
                seed.OrderCode,
                new ConfirmDiagnosticOrderRequest(
                    IsEligibilityVerified: true,
                    EligibilityConfirmed: true,
                    ServicePointId: seed.ServicePointId,
                    RoomId: seed.RoomId,
                    PatientPresent: true,
                    ExpectedStateVersion: 1));

            Assert.Equal(DiagnosticOrderReviewService.DiagnosticOrderConfirmedAction, confirmed.ActionOutcome);
            var confirmedOrder = Assert.Single(confirmed.ConfirmedOrders);
            Assert.Equal("CONFIRMED", confirmedOrder.Status);
            Assert.False(confirmedOrder.CanConfirm);
            Assert.False(string.IsNullOrWhiteSpace(confirmedOrder.DisabledReason));
        }
        finally
        {
            await CleanupDiagnosticOrderAsync(seed);
        }
    }

    private async Task<(ActorContext Actor, long DepartmentId)> ResolveDiagnosticActorAsync()
    {
        var actor = await (
                from staff in _db.Staff.AsNoTracking()
                join user in _db.Users on staff.UserId equals user.Id
                join userRole in _db.UserRoles on user.Id equals userRole.UserId
                join role in _db.Roles on userRole.RoleId equals role.Id
                join rolePermission in _db.RolePermissions on role.Id equals rolePermission.RoleId
                join permission in _db.Permissions on rolePermission.PermissionId equals permission.Id
                where role.Code == RoleNames.DiagnosticStaff
                      && staff.Status == "ACTIVE"
                      && staff.HospitalId != null
                      && staff.DepartmentId != null
                      && user.AccountStatus == AccountStatus.ACTIVE
                      && (permission.Code == PermissionCodes.QueueManage
                          || permission.Code == PermissionCodes.DiagnosticResultWrite
                          || permission.Code == PermissionCodes.DiagnosticOrder)
                select new ActorContext(user.Id, staff.HospitalId.Value, staff.DepartmentId.GetValueOrDefault()))
            .FirstOrDefaultAsync();

        if (actor is null)
        {
            throw new InvalidOperationException(
                "Integration database must seed an active DIAGNOSTIC_STAFF user with a confirm permission.");
        }

        return (actor, actor.DepartmentId);
    }

    private async Task<DashboardSeed> SeedDashboardEncounterAsync(ActorContext actor)
    {
        var nowLocal = HospitalClock.GetNow(TimeProvider.System);
        var today = DateOnly.FromDateTime(nowLocal);

        var service = new Service
        {
            HospitalId = actor.HospitalId,
            DepartmentId = actor.DepartmentId,
            ServiceCode = $"TCLS-{_suffix}",
            Name = $"Dịch vụ CLS kiểm thử {_suffix}",
            ServiceType = "DIAGNOSTIC",
            IsActive = true,
            RequiresResultVerification = true,
        };
        _db.Services.Add(service);
        await _db.SaveChangesAsync();

        _db.ServicePrices.Add(new ServicePrice
        {
            ServiceId = service.Id,
            PriceAmount = 100_000m,
            EffectiveFrom = new DateTime(2020, 1, 1),
        });

        var room = new HospitalRoom
        {
            HospitalId = actor.HospitalId,
            DepartmentId = actor.DepartmentId,
            RoomCode = $"TCR-{_suffix}",
            Name = $"Phòng CLS kiểm thử {_suffix}",
            RoomType = "DIAGNOSTIC",
            Location = "Tầng kiểm thử",
            Capacity = 1,
            Status = "ACTIVE",
        };
        _db.HospitalRooms.Add(room);
        await _db.SaveChangesAsync();

        var servicePoint = new QueueServicePoint
        {
            HospitalId = actor.HospitalId,
            RoomId = room.Id,
            ServiceId = service.Id,
            PointType = "DIAGNOSTIC",
            Name = $"Điểm CLS kiểm thử {_suffix}",
            IsActive = true,
        };
        _db.QueueServicePoints.Add(servicePoint);
        await _db.SaveChangesAsync();
        var dashboardAssignmentId = await AddAssignmentAsync(actor.UserId, servicePoint.Id, actor.HospitalId);

        var patient = new Patient
        {
            PatientCode = $"TCP-{_suffix}",
            FullName = $"Bệnh nhân dashboard {_suffix}",
            Status = "ACTIVE",
        };
        var outOfScopePatient = new Patient
        {
            PatientCode = $"TCX-{_suffix}",
            FullName = $"Bệnh nhân ngoài phạm vi {_suffix}",
            Status = "ACTIVE",
        };
        _db.Patients.AddRange(patient, outOfScopePatient);
        await _db.SaveChangesAsync();

        var slot = new ExaminationSlot
        {
            ServiceId = service.Id,
            RoomId = room.Id,
            StartsAt = nowLocal.AddHours(-1),
            EndsAt = nowLocal.AddHours(1),
            Capacity = 1,
            Status = "OPEN",
        };
        var outOfScopeSlot = new ExaminationSlot
        {
            StartsAt = nowLocal.AddHours(-1),
            EndsAt = nowLocal.AddHours(1),
            Capacity = 1,
            Status = "OPEN",
        };
        _db.ExaminationSlots.AddRange(slot, outOfScopeSlot);
        await _db.SaveChangesAsync();

        var appointment = new Appointment
        {
            AppointmentCode = $"TCA-{_suffix}",
            PatientId = patient.Id,
            SlotId = slot.Id,
            Status = "CONFIRMED",
            BookedAt = nowLocal.AddHours(-2),
            ReasonForVisit = "Đau ngực kiểm thử",
        };
        var outOfScopeAppointment = new Appointment
        {
            AppointmentCode = $"TCX-{_suffix}",
            PatientId = outOfScopePatient.Id,
            SlotId = outOfScopeSlot.Id,
            Status = "CONFIRMED",
            BookedAt = nowLocal.AddHours(-2),
            ReasonForVisit = "Ngoài phạm vi",
        };
        _db.Appointments.AddRange(appointment, outOfScopeAppointment);
        await _db.SaveChangesAsync();

        var visit = new Visit
        {
            VisitCode = $"TCV-{_suffix}",
            PatientId = patient.Id,
            AppointmentId = appointment.Id,
            Status = "CHECKED_IN",
            CheckedInAt = nowLocal.AddMinutes(-30),
        };
        var outOfScopeVisit = new Visit
        {
            VisitCode = $"TCW-{_suffix}",
            PatientId = outOfScopePatient.Id,
            AppointmentId = outOfScopeAppointment.Id,
            Status = "CHECKED_IN",
            CheckedInAt = nowLocal.AddMinutes(-30),
        };
        _db.Visits.AddRange(visit, outOfScopeVisit);
        await _db.SaveChangesAsync();

        var queueNumber = Math.Abs(_suffix.GetHashCode(StringComparison.Ordinal)) % 900_000 + 1_000;
        var queueEntry = new QueueEntry
        {
            VisitId = visit.Id,
            AppointmentId = appointment.Id,
            ServicePointId = servicePoint.Id,
            CurrentServicePointId = servicePoint.Id,
            QueueDate = today,
            QueueNumber = queueNumber,
            QueueType = "diagnostic",
            Status = "WAITING",
            PresenceStatus = "PRESENT",
            ArrivedAt = nowLocal.AddMinutes(-20),
            StateVersion = 1,
        };
        _db.QueueEntries.Add(queueEntry);
        await _db.SaveChangesAsync();

        return new DashboardSeed(
            ServiceId: service.Id,
            RoomId: room.Id,
            ServicePointId: servicePoint.Id,
            PatientId: patient.Id,
            PatientCode: patient.PatientCode,
            OutOfScopePatientId: outOfScopePatient.Id,
            OutOfScopePatientCode: outOfScopePatient.PatientCode,
            VisitId: visit.Id,
            OutOfScopeVisitId: outOfScopeVisit.Id,
            AppointmentId: appointment.Id,
            OutOfScopeAppointmentId: outOfScopeAppointment.Id,
            SlotId: slot.Id,
            OutOfScopeSlotId: outOfScopeSlot.Id,
            QueueEntryId: queueEntry.Id,
            TicketNo: $"C{queueNumber:D3}",
            AssignmentId: dashboardAssignmentId);
    }

    private async Task<DiagnosticOrderSeed> SeedDiagnosticOrderAsync(ActorContext actor, bool paid)
    {
        var nowLocal = HospitalClock.GetNow(TimeProvider.System);

        var service = new Service
        {
            HospitalId = actor.HospitalId,
            DepartmentId = actor.DepartmentId,
            ServiceCode = $"TCS-{_suffix}",
            Name = $"Dịch vụ chỉ định kiểm thử {_suffix}",
            ServiceType = "DIAGNOSTIC",
            IsActive = true,
            RequiresResultVerification = true,
        };
        _db.Services.Add(service);
        await _db.SaveChangesAsync();

        _db.ServicePrices.Add(new ServicePrice
        {
            ServiceId = service.Id,
            PriceAmount = 100_000m,
            EffectiveFrom = new DateTime(2020, 1, 1),
        });

        var room = new HospitalRoom
        {
            HospitalId = actor.HospitalId,
            DepartmentId = actor.DepartmentId,
            RoomCode = $"TCO-{_suffix}",
            Name = $"Phòng chỉ định kiểm thử {_suffix}",
            RoomType = "DIAGNOSTIC",
            Location = "Tầng kiểm thử",
            Capacity = 1,
            Status = "ACTIVE",
        };
        _db.HospitalRooms.Add(room);
        await _db.SaveChangesAsync();

        var servicePoint = new QueueServicePoint
        {
            HospitalId = actor.HospitalId,
            RoomId = room.Id,
            ServiceId = service.Id,
            PointType = "DIAGNOSTIC",
            Name = $"Điểm chỉ định kiểm thử {_suffix}",
            IsActive = true,
        };
        _db.QueueServicePoints.Add(servicePoint);
        await _db.SaveChangesAsync();
        var orderAssignmentId = await AddAssignmentAsync(actor.UserId, servicePoint.Id, actor.HospitalId);

        var patient = new Patient
        {
            PatientCode = $"TCQ-{_suffix}",
            FullName = $"Bệnh nhân chỉ định {_suffix}",
            Status = "ACTIVE",
        };
        _db.Patients.Add(patient);
        await _db.SaveChangesAsync();

        var visit = new Visit
        {
            VisitCode = $"TCU-{_suffix}",
            PatientId = patient.Id,
            Status = "AWAITING_RESULTS",
            CheckedInAt = nowLocal.AddMinutes(-15),
        };
        _db.Visits.Add(visit);
        await _db.SaveChangesAsync();

        var order = new DiagnosticOrder
        {
            OrderCode = $"DIA-TCS-{_suffix}",
            VisitId = visit.Id,
            ServiceId = service.Id,
            Status = "ORDERED",
            SelectionStatus = DiagnosticSelectionStatuses.Accepted,
            RequiredForConclusion = true,
            Priority = "NORMAL",
            OrderedAt = nowLocal.AddMinutes(-10),
            AssignedServicePointId = servicePoint.Id,
            SequenceNo = 1,
        };
        _db.DiagnosticOrders.Add(order);
        await _db.SaveChangesAsync();

        var charge = new VisitCharge
        {
            VisitId = visit.Id,
            ServiceId = service.Id,
            DiagnosticOrderId = order.Id,
            UnitPrice = 100_000m,
            PaymentRequirement = "REQUIRED",
            ChargeType = VisitChargeTypes.Diagnostic,
            Status = VisitChargeStatuses.Active,
            CreatedAt = nowLocal.AddMinutes(-10),
        };
        _db.VisitCharges.Add(charge);
        await _db.SaveChangesAsync();

        var seed = new DiagnosticOrderSeed(
            OrderId: order.Id,
            OrderCode: order.OrderCode!,
            VisitId: visit.Id,
            ChargeId: charge.Id,
            ServiceId: service.Id,
            RoomId: room.Id,
            ServicePointId: servicePoint.Id,
            PatientId: patient.Id,
            AssignmentId: orderAssignmentId);

        if (paid)
        {
            await MarkChargePaidAsync(seed);
        }

        return seed;
    }

    private async Task MarkChargePaidAsync(DiagnosticOrderSeed seed)
    {
        var nowLocal = HospitalClock.GetNow(TimeProvider.System);
        var payment = new Payment
        {
            PaymentCode = $"PT-TCS-{_suffix}",
            VisitId = seed.VisitId,
            Amount = 100_000m,
            Status = PaymentStatuses.Paid,
            PaidAt = nowLocal,
            CreatedAt = nowLocal,
            PaymentScope = PaymentScopes.Allocated,
        };
        _db.Payments.Add(payment);
        await _db.SaveChangesAsync();

        _db.PaymentAllocations.Add(PaymentAllocation.Create(
            payment.Id,
            seed.ChargeId,
            seed.VisitId,
            100_000m,
            PaymentAllocationStatuses.Paid,
            nowLocal));
        await _db.SaveChangesAsync();
    }

    private async Task CleanupDashboardEncounterAsync(DashboardSeed seed)
    {
        await _db.QueueEntries.Where(q => q.Id == seed.QueueEntryId).ExecuteDeleteAsync();
        await _db.Visits.Where(v => v.Id == seed.VisitId || v.Id == seed.OutOfScopeVisitId).ExecuteDeleteAsync();
        await _db.Appointments.Where(a => a.Id == seed.AppointmentId || a.Id == seed.OutOfScopeAppointmentId).ExecuteDeleteAsync();
        await _db.ExaminationSlots.Where(s => s.Id == seed.SlotId || s.Id == seed.OutOfScopeSlotId).ExecuteDeleteAsync();
        await _db.DiagnosticStaffAssignments.Where(a => a.Id == seed.AssignmentId).ExecuteDeleteAsync();
        await _db.QueueServicePoints.Where(sp => sp.Id == seed.ServicePointId).ExecuteDeleteAsync();
        await _db.ServicePrices.Where(p => p.ServiceId == seed.ServiceId).ExecuteDeleteAsync();
        await _db.Services.Where(s => s.Id == seed.ServiceId).ExecuteDeleteAsync();
        await _db.HospitalRooms.Where(r => r.Id == seed.RoomId).ExecuteDeleteAsync();
        await _db.Patients.Where(p => p.Id == seed.PatientId || p.Id == seed.OutOfScopePatientId).ExecuteDeleteAsync();
    }

    private async Task CleanupDiagnosticOrderAsync(DiagnosticOrderSeed seed)
    {
        await _db.PaymentAllocations.Where(a => a.VisitId == seed.VisitId).ExecuteDeleteAsync();
        await _db.Payments.Where(p => p.VisitId == seed.VisitId).ExecuteDeleteAsync();
        await _db.VisitCharges.Where(c => c.VisitId == seed.VisitId).ExecuteDeleteAsync();
        await _db.DiagnosticOrders.Where(o => o.Id == seed.OrderId).ExecuteDeleteAsync();
        await _db.Visits.Where(v => v.Id == seed.VisitId).ExecuteDeleteAsync();
        await _db.AuditLogs
            .Where(a => a.EntityType == DiagnosticOrderReviewService.DiagnosticOrderEntityType &&
                        a.EntityId == seed.OrderId.ToString())
            .ExecuteDeleteAsync();
        await _db.DiagnosticStaffAssignments.Where(a => a.Id == seed.AssignmentId).ExecuteDeleteAsync();
        await _db.QueueServicePoints.Where(sp => sp.Id == seed.ServicePointId).ExecuteDeleteAsync();
        await _db.ServicePrices.Where(p => p.ServiceId == seed.ServiceId).ExecuteDeleteAsync();
        await _db.Services.Where(s => s.Id == seed.ServiceId).ExecuteDeleteAsync();
        await _db.HospitalRooms.Where(r => r.Id == seed.RoomId).ExecuteDeleteAsync();
        await _db.Patients.Where(p => p.Id == seed.PatientId).ExecuteDeleteAsync();
    }

    private async Task<long> AddAssignmentAsync(long actorUserId, long servicePointId, long hospitalId)
    {
        var staffId = await _db.Staff.AsNoTracking()
            .Where(s => s.UserId == actorUserId)
            .Select(s => s.Id)
            .FirstAsync();
        var assignment = new DiagnosticStaffAssignment
        {
            StaffId = staffId,
            ServicePointId = servicePointId,
            HospitalId = hospitalId,
            EffectiveFrom = DateOnly.FromDateTime(HospitalClock.GetNow(TimeProvider.System)),
            IsActive = true,
            Reason = "integration-test",
            CreatedAt = HospitalClock.GetNow(TimeProvider.System),
            CreatedByUserId = actorUserId,
        };
        _db.DiagnosticStaffAssignments.Add(assignment);
        await _db.SaveChangesAsync();
        return assignment.Id;
    }

    private sealed record ActorContext(long UserId, long HospitalId, long DepartmentId);

    private sealed record DashboardSeed(
        long ServiceId,
        long RoomId,
        long ServicePointId,
        long PatientId,
        string PatientCode,
        long OutOfScopePatientId,
        string OutOfScopePatientCode,
        long VisitId,
        long OutOfScopeVisitId,
        long AppointmentId,
        long OutOfScopeAppointmentId,
        long SlotId,
        long OutOfScopeSlotId,
        long QueueEntryId,
        string TicketNo,
        long AssignmentId);

    private sealed record DiagnosticOrderSeed(
        long OrderId,
        string OrderCode,
        long VisitId,
        long ChargeId,
        long ServiceId,
        long RoomId,
        long ServicePointId,
        long PatientId,
        long AssignmentId);
}
