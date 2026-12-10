using System.Globalization;
using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.Json;
using MedFlow.Application.DTOs.Visits;
using MedFlow.Application.Interfaces.Services;
using MedFlow.Application.Services.Visits;
using MedFlow.Domain.Entities;
using MedFlow.IntegrationTests.Auth;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;

namespace MedFlow.IntegrationTests.Visits;

/// <summary>
/// POST /api/v1/queue-entries/{idOrCode}/call (+ doctor/reception aliases): gọi một lượt cụ thể
/// (kể cả chưa tới lượt) vào phòng khám — manual early call.
/// </summary>
public sealed class QueueCallEntryEndpointTests : AuthTestBase
{
    public QueueCallEntryEndpointTests(TestWebAppFactory factory)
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

    private static async Task<string?> ReadErrorCodeAsync(HttpResponseMessage response)
    {
        using var document = JsonDocument.Parse(await response.Content.ReadAsStringAsync());
        return document.RootElement.TryGetProperty("code", out var code) ? code.GetString() : null;
    }

    private static DateTime LocalNow()
        => DateTime.SpecifyKind(DateTime.UtcNow.AddHours(7), DateTimeKind.Unspecified);

    private async Task<HospitalRoom> CreateRoomAsync(int capacity)
    {
        var code = $"CAL-{Guid.NewGuid():N}"[..10].ToUpperInvariant();
        var room = new HospitalRoom
        {
            HospitalId = 1,
            DepartmentId = 2,
            RoomCode = code,
            Name = $"Phòng khám CallEntry {code}",
            RoomType = "EXAMINATION",
            Location = "Tầng 3",
            Capacity = capacity,
            Status = "ACTIVE",
        };
        Db.HospitalRooms.Add(room);
        await Db.SaveChangesAsync();
        return room;
    }

    private async Task<QueueServicePoint> CreateServicePointAsync(long roomId, long doctorId = 1)
    {
        var servicePoint = new QueueServicePoint
        {
            HospitalId = 1,
            RoomId = roomId,
            DoctorId = doctorId,
            PointType = "DOCTOR",
            Name = $"Điểm phục vụ CallEntry {Guid.NewGuid():N}"[..40],
            IsActive = true,
        };
        Db.QueueServicePoints.Add(servicePoint);
        await Db.SaveChangesAsync();
        return servicePoint;
    }

    private async Task<Visit> CreateVisitAsync(
        long roomId,
        long patientId,
        string status,
        long assignedDoctorId = 1,
        DateTime? checkedInAt = null)
    {
        var visit = new Visit
        {
            VisitCode = $"VIS-CAL-{Guid.NewGuid():N}"[..20].ToUpperInvariant(),
            PatientId = patientId,
            AssignedDoctorId = assignedDoctorId,
            ExaminationRoomId = roomId,
            CheckedInByStaffId = 3,
            ReasonForVisit = "Khám kiểm tra gọi sớm",
            Status = status,
            CheckedInAt = checkedInAt ?? LocalNow().AddMinutes(-15),
        };
        Db.Visits.Add(visit);
        await Db.SaveChangesAsync();
        return visit;
    }

    private async Task AddExaminationChargeAsync(Visit visit, bool waived, decimal unitPrice = 200_000m)
    {
        Db.VisitCharges.Add(VisitCharge.CreateExamination(
            visit.Id,
            serviceId: 1,
            unitPrice: unitPrice,
            createdAtLocal: LocalNow().AddMinutes(-10),
            waived: waived));
        await Db.SaveChangesAsync();
    }

    private async Task<QueueEntry> AddQueueEntryAsync(
        Visit visit,
        long servicePointId,
        string status,
        int queueNumber,
        DateTime nowLocal)
    {
        var entry = new QueueEntry
        {
            VisitId = visit.Id,
            ServicePointId = servicePointId,
            CurrentServicePointId = servicePointId,
            QueueDate = DateOnly.FromDateTime(nowLocal),
            QueueNumber = queueNumber,
            QueueType = "EXAMINATION",
            Status = status,
            PresenceStatus = status == "COMPLETED" ? "PRESENT" : "PRESENT",
            ArrivalClass = "ON_TIME_OR_GRACE",
            ManualPriority = "NORMAL",
            StateVersion = 1,
            ArrivedAt = nowLocal.AddMinutes(-15),
            ReadyAt = nowLocal.AddMinutes(-15),
            CalledAt = status is "CALLED" or "IN_PROGRESS" or "COMPLETED" ? nowLocal.AddMinutes(-5) : null,
            StartedAt = status is "IN_PROGRESS" or "COMPLETED" ? nowLocal.AddMinutes(-4) : null,
            CompletedAt = status == "COMPLETED" ? nowLocal.AddMinutes(-2) : null,
        };
        Db.QueueEntries.Add(entry);
        await Db.SaveChangesAsync();
        return entry;
    }

    private async Task CleanupAsync(
        IEnumerable<long> queueEntryIds,
        IEnumerable<long> visitIds,
        IEnumerable<long> servicePointIds,
        IEnumerable<long> roomIds)
    {
        var queueIds = queueEntryIds.ToList();
        var visitIdList = visitIds.ToList();
        var spIds = servicePointIds.ToList();
        var roomIdList = roomIds.ToList();

        if (queueIds.Count > 0)
        {
            var entityIds = queueIds.Select(id => id.ToString(CultureInfo.InvariantCulture)).ToList();
            await Db.AuditLogs
                .Where(a => a.EntityType == QueueStatusService.QueueEntryEntityType &&
                            entityIds.Contains(a.EntityId!))
                .ExecuteDeleteAsync();
            await Db.PaymentEnrollmentIntents
                .Where(i => i.QueueEntryId.HasValue && queueIds.Contains(i.QueueEntryId.Value))
                .ExecuteDeleteAsync();
            await Db.ClinicalSessionRecoveryRequests
                .Where(r => queueIds.Contains(r.QueueEntryId))
                .ExecuteDeleteAsync();
            await Db.QueueEntries.Where(q => queueIds.Contains(q.Id)).ExecuteDeleteAsync();
        }

        if (visitIdList.Count > 0)
        {
            await Db.Payments.Where(p => p.VisitId.HasValue && visitIdList.Contains(p.VisitId.Value)).ExecuteDeleteAsync();
            await Db.VisitCharges.Where(c => c.VisitId.HasValue && visitIdList.Contains(c.VisitId.Value)).ExecuteDeleteAsync();
            await Db.Visits.Where(v => visitIdList.Contains(v.Id)).ExecuteDeleteAsync();
        }

        if (spIds.Count > 0)
        {
            await Db.QueueFairnessStates.Where(s => spIds.Contains(s.ServicePointId)).ExecuteDeleteAsync();
            await Db.QueueServicePoints.Where(sp => spIds.Contains(sp.Id)).ExecuteDeleteAsync();
        }

        if (roomIdList.Count > 0)
        {
            await Db.HospitalRooms.Where(r => roomIdList.Contains(r.Id)).ExecuteDeleteAsync();
        }
    }

    [Fact]
    public async Task Call_WaitingEntryBeforeTurn_Returns200CalledWithAuditAndLeavesOtherEntriesUntouched()
    {
        if (!await Db.Database.CanConnectAsync())
        {
            return;
        }

        var nowLocal = LocalNow();
        var queueIds = new List<long>();
        var visitIds = new List<long>();
        var spIds = new List<long>();
        var roomIds = new List<long>();

        try
        {
            var room = await CreateRoomAsync(capacity: 2);
            roomIds.Add(room.Id);
            var sp = await CreateServicePointAsync(room.Id);
            spIds.Add(sp.Id);

            var earlierVisit = await CreateVisitAsync(room.Id, patientId: 4, "WAITING", checkedInAt: nowLocal.AddMinutes(-25));
            var targetVisit = await CreateVisitAsync(room.Id, patientId: 1, "WAITING", checkedInAt: nowLocal.AddMinutes(-20));
            visitIds.AddRange([earlierVisit.Id, targetVisit.Id]);
            await AddExaminationChargeAsync(targetVisit, waived: true);

            var earlier = await AddQueueEntryAsync(earlierVisit, sp.Id, "WAITING", queueNumber: 4, nowLocal);
            var target = await AddQueueEntryAsync(targetVisit, sp.Id, "WAITING", queueNumber: 5, nowLocal);
            queueIds.AddRange([earlier.Id, target.Id]);

            using var request = AuthedPost(
                $"/api/v1/queue-entries/{target.Id}/call",
                new CallQueueEntryRequest("Gọi sớm theo yêu cầu bác sĩ"));
            var response = await Client.SendAsync(request);

            Assert.Equal(HttpStatusCode.OK, response.StatusCode);
            var dto = await response.Content.ReadFromJsonAsync<CallQueueEntryResponseDto>();
            Assert.NotNull(dto);
            Assert.Equal(target.Id, dto.QueueEntryId);
            Assert.Equal("CALLED", dto.Status);
            Assert.EndsWith("005", dto.TicketNo);
            Assert.Equal(1, dto.Patient.PatientId);
            Assert.False(string.IsNullOrWhiteSpace(dto.Patient.Name));
            Assert.False(string.IsNullOrWhiteSpace(dto.Patient.PatientCode));
            Assert.Equal(room.Name, dto.Room.Name);
            Assert.Equal("Tầng 3", dto.Room.Location);
            Assert.True(dto.CanCall);
            Assert.Null(dto.DisabledReason);

            var storedTarget = await Db.QueueEntries.AsNoTracking().SingleAsync(q => q.Id == target.Id);
            Assert.Equal("CALLED", storedTarget.Status);
            Assert.NotNull(storedTarget.CalledAt);
            Assert.Equal(2, storedTarget.StateVersion);

            var storedEarlier = await Db.QueueEntries.AsNoTracking().SingleAsync(q => q.Id == earlier.Id);
            Assert.Equal("WAITING", storedEarlier.Status);
            Assert.Equal(4, storedEarlier.QueueNumber);
            Assert.Equal(1, storedEarlier.StateVersion);

            var audit = await Db.AuditLogs.AsNoTracking().SingleAsync(a =>
                a.Action == QueueStatusService.QueueCalledManualAction &&
                a.EntityId == target.Id.ToString(CultureInfo.InvariantCulture));
            Assert.Equal(5, audit.ActorUserId);
            Assert.Equal(QueueStatusService.QueueCalledManualReason, audit.Reason);
            using var payload = JsonDocument.Parse(audit.ChangeData);
            Assert.Equal("Gọi sớm theo yêu cầu bác sĩ", payload.RootElement.GetProperty("note").GetString());
            Assert.True(payload.RootElement.GetProperty("manualEarlyCall").GetBoolean());
        }
        finally
        {
            await CleanupAsync(queueIds, visitIds, spIds, roomIds);
        }
    }

    [Fact]
    public async Task Call_DoctorOfAnotherRoom_Returns403AndKeepsEntryWaiting()
    {
        if (!await Db.Database.CanConnectAsync())
        {
            return;
        }

        var nowLocal = LocalNow();
        var queueIds = new List<long>();
        var visitIds = new List<long>();
        var spIds = new List<long>();
        var roomIds = new List<long>();

        try
        {
            var room = await CreateRoomAsync(capacity: 2);
            roomIds.Add(room.Id);
            var sp = await CreateServicePointAsync(room.Id, doctorId: 1);
            spIds.Add(sp.Id);

            var visit = await CreateVisitAsync(room.Id, patientId: 1, "WAITING", assignedDoctorId: 1);
            visitIds.Add(visit.Id);
            await AddExaminationChargeAsync(visit, waived: true);
            var entry = await AddQueueEntryAsync(visit, sp.Id, "WAITING", queueNumber: 1, nowLocal);
            queueIds.Add(entry.Id);

            // Doctor 2 (user 4) is not assigned to doctor 1's room/service point.
            using var request = AuthedPost(
                $"/api/v1/doctor/queue-entries/{entry.Id}/call",
                new CallQueueEntryRequest(),
                userId: 4,
                email: "doctor02@medflow.test",
                role: "DOCTOR");
            var response = await Client.SendAsync(request);

            Assert.Equal(HttpStatusCode.Forbidden, response.StatusCode);
            var stored = await Db.QueueEntries.AsNoTracking().SingleAsync(q => q.Id == entry.Id);
            Assert.Equal("WAITING", stored.Status);
            Assert.Null(stored.CalledAt);
        }
        finally
        {
            await CleanupAsync(queueIds, visitIds, spIds, roomIds);
        }
    }

    [Fact]
    public async Task Call_UnpaidExaminationFee_Returns409QueueExamFeeUnpaid()
    {
        if (!await Db.Database.CanConnectAsync())
        {
            return;
        }

        var nowLocal = LocalNow();
        var queueIds = new List<long>();
        var visitIds = new List<long>();
        var spIds = new List<long>();
        var roomIds = new List<long>();

        try
        {
            var room = await CreateRoomAsync(capacity: 2);
            roomIds.Add(room.Id);
            var sp = await CreateServicePointAsync(room.Id);
            spIds.Add(sp.Id);

            var visit = await CreateVisitAsync(room.Id, patientId: 1, "WAITING");
            visitIds.Add(visit.Id);
            await AddExaminationChargeAsync(visit, waived: false, unitPrice: 200_000m);
            var entry = await AddQueueEntryAsync(visit, sp.Id, "WAITING", queueNumber: 2, nowLocal);
            queueIds.Add(entry.Id);

            using var request = AuthedPost(
                $"/api/v1/reception/queue-entries/{entry.Id}/call",
                new CallQueueEntryRequest());
            var response = await Client.SendAsync(request);

            Assert.Equal(HttpStatusCode.Conflict, response.StatusCode);
            Assert.Equal(QueueStatusService.QueueExamFeeUnpaidErrorCode, await ReadErrorCodeAsync(response));
            var problem = await response.Content.ReadFromJsonAsync<ProblemDetails>();
            Assert.NotNull(problem);
            Assert.Equal(409, problem.Status);

            var stored = await Db.QueueEntries.AsNoTracking().SingleAsync(q => q.Id == entry.Id);
            Assert.Equal("WAITING", stored.Status);
            var auditExists = await Db.AuditLogs.AsNoTracking().AnyAsync(a =>
                a.Action == QueueStatusService.QueueCalledManualAction &&
                a.EntityId == entry.Id.ToString(CultureInfo.InvariantCulture));
            Assert.False(auditExists);
        }
        finally
        {
            await CleanupAsync(queueIds, visitIds, spIds, roomIds);
        }
    }

    [Fact]
    public async Task Call_AlreadyCalledEntry_Returns409QueueNotCallable()
    {
        if (!await Db.Database.CanConnectAsync())
        {
            return;
        }

        var nowLocal = LocalNow();
        var queueIds = new List<long>();
        var visitIds = new List<long>();
        var spIds = new List<long>();
        var roomIds = new List<long>();

        try
        {
            var room = await CreateRoomAsync(capacity: 2);
            roomIds.Add(room.Id);
            var sp = await CreateServicePointAsync(room.Id);
            spIds.Add(sp.Id);

            var visit = await CreateVisitAsync(room.Id, patientId: 1, "WAITING");
            visitIds.Add(visit.Id);
            await AddExaminationChargeAsync(visit, waived: true);
            var entry = await AddQueueEntryAsync(visit, sp.Id, "CALLED", queueNumber: 3, nowLocal);
            queueIds.Add(entry.Id);

            using var request = AuthedPost(
                $"/api/v1/queue-entries/{entry.Id}/call",
                new CallQueueEntryRequest());
            var response = await Client.SendAsync(request);

            Assert.Equal(HttpStatusCode.Conflict, response.StatusCode);
            Assert.Equal(QueueStatusService.QueueNotCallableErrorCode, await ReadErrorCodeAsync(response));
            var stored = await Db.QueueEntries.AsNoTracking().SingleAsync(q => q.Id == entry.Id);
            Assert.Equal("CALLED", stored.Status);
            Assert.Equal(1, stored.StateVersion);
        }
        finally
        {
            await CleanupAsync(queueIds, visitIds, spIds, roomIds);
        }
    }

    [Fact]
    public async Task Call_CompletedEntry_Returns409QueueNotCallable()
    {
        if (!await Db.Database.CanConnectAsync())
        {
            return;
        }

        var nowLocal = LocalNow();
        var queueIds = new List<long>();
        var visitIds = new List<long>();
        var spIds = new List<long>();
        var roomIds = new List<long>();

        try
        {
            var room = await CreateRoomAsync(capacity: 2);
            roomIds.Add(room.Id);
            var sp = await CreateServicePointAsync(room.Id);
            spIds.Add(sp.Id);

            var visit = await CreateVisitAsync(room.Id, patientId: 1, "COMPLETED");
            visitIds.Add(visit.Id);
            await AddExaminationChargeAsync(visit, waived: true);
            var entry = await AddQueueEntryAsync(visit, sp.Id, "COMPLETED", queueNumber: 6, nowLocal);
            queueIds.Add(entry.Id);

            using var request = AuthedPost(
                $"/api/v1/queue-entries/{entry.Id}/call",
                new CallQueueEntryRequest());
            var response = await Client.SendAsync(request);

            Assert.Equal(HttpStatusCode.Conflict, response.StatusCode);
            Assert.Equal(QueueStatusService.QueueNotCallableErrorCode, await ReadErrorCodeAsync(response));
            var stored = await Db.QueueEntries.AsNoTracking().SingleAsync(q => q.Id == entry.Id);
            Assert.Equal("COMPLETED", stored.Status);
        }
        finally
        {
            await CleanupAsync(queueIds, visitIds, spIds, roomIds);
        }
    }

    [Fact]
    public async Task Call_AnotherPatientWhileDoctorRoomAtFullCapacity_Returns409CapacityConflict()
    {
        if (!await Db.Database.CanConnectAsync())
        {
            return;
        }

        var nowLocal = LocalNow();
        var queueIds = new List<long>();
        var visitIds = new List<long>();
        var spIds = new List<long>();
        var roomIds = new List<long>();

        try
        {
            // Capacity 1 occupied by an IN_PROGRESS entry: manual call now passes the same
            // room-capacity gatekeeper as call-next (ADR 0080 follow-up) and must be rejected.
            var room = await CreateRoomAsync(capacity: 1);
            roomIds.Add(room.Id);
            var sp = await CreateServicePointAsync(room.Id, doctorId: 1);
            spIds.Add(sp.Id);

            var inConsultationVisit = await CreateVisitAsync(room.Id, patientId: 4, "IN_PROGRESS", assignedDoctorId: 1);
            var waitingVisit = await CreateVisitAsync(room.Id, patientId: 1, "WAITING", assignedDoctorId: 1);
            visitIds.AddRange([inConsultationVisit.Id, waitingVisit.Id]);
            await AddExaminationChargeAsync(waitingVisit, waived: true);

            var inConsultation = await AddQueueEntryAsync(inConsultationVisit, sp.Id, "IN_PROGRESS", queueNumber: 1, nowLocal);
            var waiting = await AddQueueEntryAsync(waitingVisit, sp.Id, "WAITING", queueNumber: 2, nowLocal);
            queueIds.AddRange([inConsultation.Id, waiting.Id]);

            using var request = AuthedPost(
                $"/api/v1/doctor/queue-entries/{waiting.Id}/call",
                new CallQueueEntryRequest("Bác sĩ chủ động gọi bệnh nhân vào sớm"),
                userId: 3,
                email: "doctor01@medflow.test",
                role: "DOCTOR");
            var response = await Client.SendAsync(request);

            Assert.Equal(HttpStatusCode.Conflict, response.StatusCode);
            var problem = JsonDocument.Parse(await response.Content.ReadAsStringAsync());
            Assert.Contains("sức chứa", problem.RootElement.GetProperty("detail").GetString());

            var storedWaiting = await Db.QueueEntries.AsNoTracking().SingleAsync(q => q.Id == waiting.Id);
            Assert.Equal("WAITING", storedWaiting.Status);
            Assert.Null(storedWaiting.CalledAt);
            var storedInConsultation = await Db.QueueEntries.AsNoTracking().SingleAsync(q => q.Id == inConsultation.Id);
            Assert.Equal("IN_PROGRESS", storedInConsultation.Status);

            var manualCallAudits = await Db.AuditLogs.AsNoTracking().Where(a =>
                a.Action == QueueStatusService.QueueCalledManualAction &&
                a.EntityId == waiting.Id.ToString(CultureInfo.InvariantCulture)).ToListAsync();
            Assert.Empty(manualCallAudits);
        }
        finally
        {
            await CleanupAsync(queueIds, visitIds, spIds, roomIds);
        }
    }

    [Fact]
    public async Task Call_WaitingOccupantsOnlyInRoom_Returns200DespiteCapacityOne()
    {
        if (!await Db.Database.CanConnectAsync())
        {
            return;
        }

        var nowLocal = LocalNow();
        var queueIds = new List<long>();
        var visitIds = new List<long>();
        var spIds = new List<long>();
        var roomIds = new List<long>();

        try
        {
            // Capacity 1 but the only other occupant is still WAITING: waiting patients never
            // count toward room call capacity, so the manual call must go through.
            var room = await CreateRoomAsync(capacity: 1);
            roomIds.Add(room.Id);
            var sp = await CreateServicePointAsync(room.Id, doctorId: 1);
            spIds.Add(sp.Id);

            var waitingOccupantVisit = await CreateVisitAsync(room.Id, patientId: 4, "WAITING", assignedDoctorId: 1);
            var targetVisit = await CreateVisitAsync(room.Id, patientId: 1, "WAITING", assignedDoctorId: 1);
            visitIds.AddRange([waitingOccupantVisit.Id, targetVisit.Id]);
            await AddExaminationChargeAsync(targetVisit, waived: true);

            var waitingOccupant = await AddQueueEntryAsync(waitingOccupantVisit, sp.Id, "WAITING", queueNumber: 1, nowLocal);
            var target = await AddQueueEntryAsync(targetVisit, sp.Id, "WAITING", queueNumber: 2, nowLocal);
            queueIds.AddRange([waitingOccupant.Id, target.Id]);

            using var request = AuthedPost(
                $"/api/v1/doctor/queue-entries/{target.Id}/call",
                new CallQueueEntryRequest("Bác sĩ chủ động gọi bệnh nhân vào sớm"),
                userId: 3,
                email: "doctor01@medflow.test",
                role: "DOCTOR");
            var response = await Client.SendAsync(request);

            Assert.Equal(HttpStatusCode.OK, response.StatusCode);
            var dto = await response.Content.ReadFromJsonAsync<CallQueueEntryResponseDto>();
            Assert.NotNull(dto);
            Assert.Equal("CALLED", dto.Status);

            var storedTarget = await Db.QueueEntries.AsNoTracking().SingleAsync(q => q.Id == target.Id);
            Assert.Equal("CALLED", storedTarget.Status);
            var storedOccupant = await Db.QueueEntries.AsNoTracking().SingleAsync(q => q.Id == waitingOccupant.Id);
            Assert.Equal("WAITING", storedOccupant.Status);
        }
        finally
        {
            await CleanupAsync(queueIds, visitIds, spIds, roomIds);
        }
    }
}
