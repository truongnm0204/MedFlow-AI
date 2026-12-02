using MedFlow.Application.Common.Time;
using MedFlow.Application.DTOs.Diagnostic;
using MedFlow.Application.Services.Diagnostic;
using MedFlow.Application.Services.Doctors;
using MedFlow.Domain.Constants;
using MedFlow.Domain.Entities;
using MedFlow.Domain.Enums;
using MedFlow.Domain.Exceptions;
using MedFlow.Infrastructure.Persistence;
using Microsoft.EntityFrameworkCore;

namespace MedFlow.IntegrationTests.Diagnostic;

[CollectionDefinition("DiagnosticRoomScopeSerial", DisableParallelization = true)]
public sealed class DiagnosticRoomScopeSerialCollection
{
}

[Collection("DiagnosticRoomScopeSerial")]
public sealed class DiagnosticRoomScopePostgresTests : IAsyncLifetime
{
    private const string FallbackConnection =
        "Host=localhost;Port=5433;Database=medflow_test_cls;Username=postgres;Password=medflow_dev";

    private readonly MedFlowDbContext _db;
    private readonly string _suffix = Guid.NewGuid().ToString("N")[..8].ToUpperInvariant();
    private readonly List<long> _userIds = [];
    private readonly List<long> _staffIds = [];
    private readonly List<long> _assignmentIds = [];
    private readonly List<long> _patientIds = [];
    private readonly List<long> _visitIds = [];
    private readonly List<long> _orderIds = [];
    private readonly List<long> _roomIds = [];
    private readonly List<long> _servicePointIds = [];
    private readonly List<long> _slotIds = [];
    private readonly List<long> _doctorIds = [];

    public DiagnosticRoomScopePostgresTests()
    {
        var connectionString = Environment.GetEnvironmentVariable("ConnectionStrings__DefaultConnection")
            ?? Environment.GetEnvironmentVariable("MEDFLOW_TEST_DB")
            ?? FallbackConnection;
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

        _db = new MedFlowDbContext(new DbContextOptionsBuilder<MedFlowDbContext>()
            .UseNpgsql(connectionString)
            .Options);
    }

    public Task InitializeAsync() => Task.CompletedTask;

    public async Task DisposeAsync()
    {
        await CleanupAsync();
        await _db.DisposeAsync();
    }

    [Fact]
    public async Task ReviewScoping_ShowsOnlyAssignedRoom_HidesOtherRoom_AndUnassignedStaffGetsEmptyWithMessage()
    {
        var (actorUserId, staffId, departmentId) = await CreateClsStaffAsync();
        var pointA = await FindDiagnosticPointAsync("DIA-CBC");
        var pointB = await FindDiagnosticPointAsync("DIA-ECG");
        var assignmentService = new DiagnosticStaffAssignmentService(_db);
        var assignment = await assignmentService.CreateAsync(
            await GetHospitalAdminUserIdAsync(),
            new CreateDiagnosticStaffAssignmentRequest(
                StaffId: staffId,
                ServicePointId: pointA.Id,
                EffectiveFrom: DateOnly.FromDateTime(HospitalClock.GetNow(TimeProvider.System)),
                Reason: "room-scope-test"),
            ipAddress: null);
        _assignmentIds.Add(assignment.AssignmentId);

        var ownOrder = await CreateOrderAsync(pointA);
        var otherOrder = await CreateOrderAsync(pointB);

        var assignmentRowCount = await _db.DiagnosticStaffAssignments.AsNoTracking()
            .CountAsync(a => a.StaffId == staffId && a.IsActive);
        Assert.Equal(1, assignmentRowCount);
        var scopeProbe = await DiagnosticRoomScopeReader.LoadAsync(
            _db, actorUserId, HospitalClock.GetNow(TimeProvider.System));
        Assert.False(scopeProbe.IsUnrestricted, $"scope unrestricted; ids={string.Join(",", scopeProbe.ServicePointIds)}");
        Assert.Contains(pointA.Id, scopeProbe.ServicePointIds);

        var review = new DiagnosticOrderReviewService(_db);
        var list = await review.GetDiagnosticOrdersAsync(actorUserId, new GetDiagnosticOrdersForReviewRequest());
        Assert.Contains(list.Items, item => item.OrderId == ownOrder.OrderId);
        Assert.True(
            list.Items.All(item => item.OrderId != otherOrder.OrderId),
            string.Join(",", list.Items.Select(item => $"{item.OrderId}:{item.ServicePointId}:{item.ServiceCode}")));
        Assert.Null(list.ScopeMessage);

        await Assert.ThrowsAsync<ForbiddenException>(() =>
            review.GetDiagnosticOrderByIdOrCodeAsync(actorUserId, otherOrder.OrderCode));

        var (unassignedUserId, _, _) = await CreateClsStaffAsync();
        var unassignedList = await review.GetDiagnosticOrdersAsync(
            unassignedUserId,
            new GetDiagnosticOrdersForReviewRequest());
        Assert.Empty(unassignedList.Items);
        Assert.False(string.IsNullOrWhiteSpace(unassignedList.ScopeMessage));
        Assert.Contains("phân công phòng CLS", unassignedList.ScopeMessage!, StringComparison.OrdinalIgnoreCase);
    }

    [Fact]
    public async Task AdminAssignmentCrud_MeAssignmentAndAudit_AreConsistent()
    {
        var (clsUserId, staffId, _) = await CreateClsStaffAsync();
        var adminUserId = await GetHospitalAdminUserIdAsync();
        var point = await FindDiagnosticPointAsync("DIA-CBC");
        var service = new DiagnosticStaffAssignmentService(_db);

        var created = await service.CreateAsync(
            adminUserId,
            new CreateDiagnosticStaffAssignmentRequest(
                StaffId: staffId,
                ServicePointId: point.Id,
                EffectiveFrom: DateOnly.FromDateTime(HospitalClock.GetNow(TimeProvider.System)),
                Reason: "admin-assign-test"),
            ipAddress: "127.0.0.1");
        _assignmentIds.Add(created.AssignmentId);
        Assert.True(created.IsActive);
        Assert.Equal(point.Id, created.ServicePointId);

        var me = await service.GetMyAssignmentAsync(clsUserId);
        Assert.True(me.IsAssigned);
        Assert.Equal(point.Id, me.ServicePointId);
        Assert.Equal(created.AssignmentId, me.AssignmentId);

        var adminList = await service.GetAssignmentsAsync(adminUserId, null, staffId, null);
        Assert.Single(adminList.Items);
        Assert.Equal(created.AssignmentId, adminList.Items[0].AssignmentId);

        var updated = await service.UpdateAsync(
            adminUserId,
            created.AssignmentId,
            new UpdateDiagnosticStaffAssignmentRequest(Reason: "admin-update-test"),
            ipAddress: "127.0.0.1");
        Assert.Equal("admin-update-test", updated.Reason);

        var deactivated = await service.DeactivateAsync(adminUserId, created.AssignmentId, "127.0.0.1");
        Assert.False(deactivated.IsActive);
        Assert.False((await service.GetMyAssignmentAsync(clsUserId)).IsAssigned);

        var audits = await _db.AuditLogs.AsNoTracking()
            .Where(a => a.EntityType == DiagnosticStaffAssignmentService.AssignmentEntityType &&
                        a.EntityId == created.AssignmentId.ToString())
            .Select(a => a.Action)
            .ToListAsync();
        Assert.Contains(DiagnosticStaffAssignmentService.AssignmentCreatedAction, audits);
        Assert.Contains(DiagnosticStaffAssignmentService.AssignmentUpdatedAction, audits);
        Assert.Contains(DiagnosticStaffAssignmentService.AssignmentDeactivatedAction, audits);
    }

    [Fact]
    public async Task DoctorDutyRoom_ReturnsCoveringSlotRoomAndServicePoint()
    {
        var (doctorUserId, doctorId, roomId, servicePointId) = await CreateDoctorWithDutySlotAsync();
        var dutyService = new DoctorDutyRoomService(_db);

        var duty = await dutyService.GetMyDutyRoomAsync(doctorUserId);

        Assert.NotNull(duty);
        Assert.Equal(doctorId > 0, duty!.RoomId.HasValue);
        Assert.Equal(roomId, duty.RoomId);
        Assert.Equal(servicePointId, duty.ServicePointId);
        Assert.NotNull(duty.SlotStartsAt);
        Assert.NotNull(duty.SlotEndsAt);
    }

    private async Task<(long UserId, long StaffId, long DepartmentId)> CreateClsStaffAsync()
    {
        var hospitalId = await _db.Hospitals.AsNoTracking()
            .Where(h => h.IsActive == true)
            .Select(h => h.Id)
            .FirstAsync();
        var departmentId = await _db.Departments.AsNoTracking()
            .Where(d => d.HospitalId == hospitalId && d.IsActive == true)
            .Select(d => d.Id)
            .FirstAsync();
        var roleId = await _db.Roles.AsNoTracking()
            .Where(r => r.Code == RoleNames.DiagnosticStaff)
            .Select(r => r.Id)
            .FirstAsync();

        var user = new User
        {
            Email = $"cls-scope-{_suffix}-{_userIds.Count}@medflow.test",
            AccountStatus = AccountStatus.ACTIVE,
            AuthProvider = "LOCAL",
        };
        _db.Users.Add(user);
        await _db.SaveChangesAsync();
        _userIds.Add(user.Id);

        var staff = new Staff
        {
            UserId = user.Id,
            HospitalId = hospitalId,
            DepartmentId = departmentId,
            StaffCode = $"TSC-{_suffix}-{_staffIds.Count}",
            FullName = $"CLS Scope Test {_suffix}",
            Status = "ACTIVE",
        };
        _db.Staff.Add(staff);
        await _db.SaveChangesAsync();
        _staffIds.Add(staff.Id);

        _db.UserRoles.Add(new UserRole { UserId = user.Id, RoleId = roleId });
        await _db.SaveChangesAsync();
        return (user.Id, staff.Id, departmentId);
    }

    private async Task<(long UserId, long DoctorId, long RoomId, long ServicePointId)> CreateDoctorWithDutySlotAsync()
    {
        var hospitalId = await _db.Hospitals.AsNoTracking()
            .Where(h => h.IsActive == true)
            .Select(h => h.Id)
            .FirstAsync();
        var departmentId = await _db.Departments.AsNoTracking()
            .Where(d => d.HospitalId == hospitalId && d.IsActive == true)
            .Select(d => d.Id)
            .FirstAsync();
        var doctorRoleId = await _db.Roles.AsNoTracking()
            .Where(r => r.Code == RoleNames.Doctor)
            .Select(r => r.Id)
            .FirstAsync();

        var user = new User
        {
            Email = $"doctor-duty-{_suffix}-{_userIds.Count}@medflow.test",
            AccountStatus = AccountStatus.ACTIVE,
            AuthProvider = "LOCAL",
        };
        _db.Users.Add(user);
        await _db.SaveChangesAsync();
        _userIds.Add(user.Id);

        var staff = new Staff
        {
            UserId = user.Id,
            HospitalId = hospitalId,
            DepartmentId = departmentId,
            StaffCode = $"TSD-{_suffix}-{_staffIds.Count}",
            FullName = $"Doctor Duty Test {_suffix}",
            Status = "ACTIVE",
        };
        _db.Staff.Add(staff);
        await _db.SaveChangesAsync();
        _staffIds.Add(staff.Id);

        var doctor = new Doctor
        {
            StaffId = staff.Id,
            HospitalId = hospitalId,
            DoctorCode = $"TSDOC-{_suffix}",
            IsActive = true,
            SpecialtyId = await _db.Specialties.AsNoTracking().Select(s => (long?)s.Id).FirstOrDefaultAsync(),
        };
        _db.Doctors.Add(doctor);
        await _db.SaveChangesAsync();
        _doctorIds.Add(doctor.Id);

        var room = new HospitalRoom
        {
            HospitalId = hospitalId,
            DepartmentId = departmentId,
            RoomCode = $"TSR-{_suffix}",
            Name = $"Phòng trực test {_suffix}",
            RoomType = "EXAMINATION",
            Status = "ACTIVE",
            Capacity = 1,
        };
        _db.HospitalRooms.Add(room);
        await _db.SaveChangesAsync();
        _roomIds.Add(room.Id);

        var servicePoint = new QueueServicePoint
        {
            HospitalId = hospitalId,
            RoomId = room.Id,
            DoctorId = doctor.Id,
            PointType = "EXAMINATION",
            Name = $"Điểm trực test {_suffix}",
            IsActive = true,
        };
        _db.QueueServicePoints.Add(servicePoint);
        await _db.SaveChangesAsync();
        _servicePointIds.Add(servicePoint.Id);

        var nowLocal = HospitalClock.GetNow(TimeProvider.System);
        var slot = new ExaminationSlot
        {
            DoctorId = doctor.Id,
            RoomId = room.Id,
            StartsAt = nowLocal.AddMinutes(-10),
            EndsAt = nowLocal.AddMinutes(10),
            Capacity = 5,
            Status = "OPEN",
        };
        _db.ExaminationSlots.Add(slot);
        await _db.SaveChangesAsync();
        _slotIds.Add(slot.Id);

        _db.UserRoles.Add(new UserRole { UserId = user.Id, RoleId = doctorRoleId });
        await _db.SaveChangesAsync();

        return (user.Id, doctor.Id, room.Id, servicePoint.Id);
    }

    private async Task<(long OrderId, string OrderCode, long VisitId, long PatientId)> CreateOrderAsync(
        QueueServicePoint servicePoint)
    {
        var serviceId = servicePoint.ServiceId
            ?? throw new InvalidOperationException("Seed service point must have a service.");
        var patient = new Patient
        {
            PatientCode = $"TSP-{_suffix}-{_patientIds.Count}",
            FullName = $"Bệnh nhân scope {_suffix}",
            Status = "ACTIVE",
        };
        _db.Patients.Add(patient);
        await _db.SaveChangesAsync();
        _patientIds.Add(patient.Id);

        var nowLocal = HospitalClock.GetNow(TimeProvider.System);
        var visit = new Visit
        {
            VisitCode = $"TSV-{_suffix}-{_visitIds.Count}",
            PatientId = patient.Id,
            Status = "AWAITING_RESULTS",
            CheckedInAt = nowLocal.AddMinutes(-10),
        };
        _db.Visits.Add(visit);
        await _db.SaveChangesAsync();
        _visitIds.Add(visit.Id);

        var order = new DiagnosticOrder
        {
            OrderCode = $"DIA-TS-{_suffix}-{_orderIds.Count}",
            VisitId = visit.Id,
            ServiceId = serviceId,
            Status = "ORDERED",
            SelectionStatus = DiagnosticSelectionStatuses.Accepted,
            Priority = "NORMAL",
            RequiredForConclusion = true,
            OrderedAt = nowLocal.AddMinutes(-5),
            AssignedServicePointId = servicePoint.Id,
        };
        _db.DiagnosticOrders.Add(order);
        await _db.SaveChangesAsync();
        _orderIds.Add(order.Id);

        _db.VisitCharges.Add(new VisitCharge
        {
            VisitId = visit.Id,
            ServiceId = serviceId,
            DiagnosticOrderId = order.Id,
            UnitPrice = 100_000m,
            PaymentRequirement = "REQUIRED",
            ChargeType = VisitChargeTypes.Diagnostic,
            Status = VisitChargeStatuses.Active,
            CreatedAt = nowLocal.AddMinutes(-5),
        });
        await _db.SaveChangesAsync();

        return (order.Id, order.OrderCode!, visit.Id, patient.Id);
    }

    private async Task<QueueServicePoint> FindDiagnosticPointAsync(string serviceCode)
    {
        return await _db.QueueServicePoints.AsNoTracking()
            .Join(_db.Services.AsNoTracking(),
                sp => sp.ServiceId,
                service => (long?)service.Id,
                (sp, service) => new { sp, service })
            .Where(x => x.sp.IsActive == true &&
                        x.sp.PointType == "DIAGNOSTIC" &&
                        x.service.ServiceCode == serviceCode)
            .OrderBy(x => x.sp.Id)
            .Select(x => x.sp)
            .FirstAsync();
    }

    private async Task<long> GetHospitalAdminUserIdAsync()
    {
        return await (
                from userRole in _db.UserRoles.AsNoTracking()
                join role in _db.Roles.AsNoTracking() on userRole.RoleId equals role.Id
                join staff in _db.Staff.AsNoTracking() on userRole.UserId equals staff.UserId
                where role.Code == RoleNames.HospitalAdmin &&
                      staff.HospitalId != null &&
                      staff.Status == "ACTIVE"
                orderby userRole.UserId
                select userRole.UserId)
            .FirstAsync();
    }

    private async Task CleanupAsync()
    {
        if (_assignmentIds.Count > 0)
        {
            var ids = _assignmentIds.Select(id => id.ToString()).ToList();
            await _db.AuditLogs
                .Where(a => a.EntityType == DiagnosticStaffAssignmentService.AssignmentEntityType &&
                            a.EntityId != null &&
                            ids.Contains(a.EntityId))
                .ExecuteDeleteAsync();
            await _db.DiagnosticStaffAssignments.Where(a => _assignmentIds.Contains(a.Id)).ExecuteDeleteAsync();
        }

        if (_orderIds.Count > 0)
        {
            await _db.VisitCharges.Where(c => c.DiagnosticOrderId.HasValue && _orderIds.Contains(c.DiagnosticOrderId.Value)).ExecuteDeleteAsync();
        }

        await _db.DiagnosticOrders.Where(o => _orderIds.Contains(o.Id)).ExecuteDeleteAsync();
        await _db.Visits.Where(v => _visitIds.Contains(v.Id)).ExecuteDeleteAsync();
        await _db.Patients.Where(p => _patientIds.Contains(p.Id)).ExecuteDeleteAsync();
        await _db.ExaminationSlots.Where(s => _slotIds.Contains(s.Id)).ExecuteDeleteAsync();
        await _db.QueueServicePoints.Where(sp => _servicePointIds.Contains(sp.Id)).ExecuteDeleteAsync();
        await _db.HospitalRooms.Where(r => _roomIds.Contains(r.Id)).ExecuteDeleteAsync();
        await _db.Doctors.Where(d => _doctorIds.Contains(d.Id)).ExecuteDeleteAsync();
        await _db.Staff.Where(s => _staffIds.Contains(s.Id)).ExecuteDeleteAsync();
        await _db.UserRoles.Where(ur => _userIds.Contains(ur.UserId)).ExecuteDeleteAsync();
        await _db.Users.Where(u => _userIds.Contains(u.Id)).ExecuteDeleteAsync();
    }
}
