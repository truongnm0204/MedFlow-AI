using System.Data.Common;
using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using MedFlow.Application.DTOs.Appointments;
using MedFlow.Application.Services.Payments;
using MedFlow.Application.Services.Visits.Journey;
using MedFlow.Application.DTOs.Visits;
using MedFlow.Domain.Constants;
using MedFlow.Domain.Entities;
using MedFlow.IntegrationTests.Auth;
using MedFlow.Infrastructure.Persistence;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Diagnostics;
using Microsoft.Extensions.DependencyInjection;

namespace MedFlow.IntegrationTests.Appointments;

[CollectionDefinition("PatientVisitJourneySerial", DisableParallelization = true)]
public sealed class PatientVisitJourneySerialCollection
{
}

/// <summary>
/// Journey cổng bệnh nhân trên PostgreSQL test: dữ liệu thật visits/diagnostic_orders/visit_charges/
/// payments/queue_entries, người thân có quyền, không có visit -> null. Unique data + cleanup.
/// </summary>
[Collection("PatientVisitJourneySerial")]
public sealed class PatientVisitJourneyEndpointTests : AuthTestBase
{
    public PatientVisitJourneyEndpointTests(TestWebAppFactory factory)
        : base(factory)
    {
    }

    [Fact]
    public async Task ListAndDetail_AwaitingResultsVisit_ReturnJourneyWhileAppointmentStaysCheckedIn()
    {
        var suffix = Guid.NewGuid().ToString("N")[..8].ToUpperInvariant();
        var seed = await SeedVisitAsync(suffix, "AWAITING_RESULTS", withCompletedOrder: true);
        try
        {
            var tokens = await LoginAsync("patient01@medflow.test", "Demo@12345");

            using var listRequest = new HttpRequestMessage(HttpMethod.Get, "/api/v1/appointments/me");
            listRequest.Headers.Authorization = new AuthenticationHeaderValue("Bearer", tokens.AccessToken);
            var listResponse = await Client.SendAsync(listRequest);
            Assert.Equal(HttpStatusCode.OK, listResponse.StatusCode);
            var list = await listResponse.Content.ReadFromJsonAsync<AppointmentListResponse>();
            Assert.NotNull(list);

            var item = Assert.Single(list.Items, i => i.AppointmentCode == seed.AppointmentCode);
            // Trạng thái lịch hẹn vẫn là CHECKED_IN (nguồn gốc lỗi hiển thị cũ), nhưng journey đọc visit.
            Assert.Equal("CHECKED_IN", item.Status);
            Assert.NotNull(item.Journey);
            Assert.Equal(VisitJourneySteps.AwaitingResults, item.Journey!.CurrentStep);
            Assert.Equal(seed.VisitCode, item.Journey.VisitCode);
            Assert.Equal("AWAITING_RESULTS", item.Journey.VisitStatus);

            using var detailRequest = new HttpRequestMessage(
                HttpMethod.Get,
                $"/api/v1/appointments/{seed.AppointmentCode}");
            detailRequest.Headers.Authorization = new AuthenticationHeaderValue("Bearer", tokens.AccessToken);
            var detailResponse = await Client.SendAsync(detailRequest);
            Assert.Equal(HttpStatusCode.OK, detailResponse.StatusCode);
            var detail = await detailResponse.Content.ReadFromJsonAsync<AppointmentDetailDto>();
            Assert.NotNull(detail);
            Assert.Equal("CHECKED_IN", detail.Status);
            Assert.Equal(VisitJourneySteps.AwaitingResults, detail.Journey!.CurrentStep);
        }
        finally
        {
            await CleanupAsync(seed);
        }
    }

    [Fact]
    public async Task List_AllRequiredResultsFinalized_ReturnsReceptionInstructionAndResultsReadyLabel()
    {
        var suffix = Guid.NewGuid().ToString("N")[..8].ToUpperInvariant();
        var seed = await SeedVisitAsync(suffix, "AWAITING_RESULTS", withCompletedOrder: true);
        try
        {
            Db.DiagnosticResults.Add(new DiagnosticResult
            {
                DiagnosticOrderId = seed.OrderId,
                Status = "FINALIZED",
                FinalizedAt = DateTime.SpecifyKind(DateTime.UtcNow.AddHours(7), DateTimeKind.Unspecified),
            });
            await Db.SaveChangesAsync();

            var tokens = await LoginAsync("patient01@medflow.test", "Demo@12345");
            using var request = new HttpRequestMessage(HttpMethod.Get, "/api/v1/appointments/me");
            request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", tokens.AccessToken);
            var response = await Client.SendAsync(request);
            Assert.Equal(HttpStatusCode.OK, response.StatusCode);
            var list = await response.Content.ReadFromJsonAsync<AppointmentListResponse>();
            Assert.NotNull(list);

            var item = Assert.Single(list.Items, i => i.AppointmentCode == seed.AppointmentCode);
            Assert.NotNull(item.Journey);
            var journey = item.Journey!;
            Assert.Equal(VisitJourneySteps.ReturnConsultation, journey.CurrentStep);
            Assert.Equal("ĐÃ CÓ KẾT QUẢ - CHỜ QUAY LẠI BÁC SĨ", journey.StatusLabel);
            Assert.Equal(journey.StatusLabel, item.StatusBannerLabel);
            Assert.Empty(journey.PendingResults);
            Assert.Null(journey.ReturnQueue);
            Assert.Equal(VisitJourneyDestinationTypes.Reception, journey.NextAction!.DestinationType);
            Assert.Contains("lễ tân", journey.NextAction.Instruction, StringComparison.OrdinalIgnoreCase);
            Assert.NotNull(journey.NextAction.RoomCode);

            using var detailRequest = new HttpRequestMessage(
                HttpMethod.Get,
                $"/api/v1/appointments/{seed.AppointmentCode}");
            detailRequest.Headers.Authorization = new AuthenticationHeaderValue("Bearer", tokens.AccessToken);
            var detailResponse = await Client.SendAsync(detailRequest);
            Assert.Equal(HttpStatusCode.OK, detailResponse.StatusCode);
            var detail = await detailResponse.Content.ReadFromJsonAsync<AppointmentDetailDto>();
            Assert.NotNull(detail);
            Assert.Equal("ĐÃ CÓ KẾT QUẢ - CHỜ QUAY LẠI BÁC SĨ", detail.StatusBannerLabel);
            Assert.Equal(VisitJourneySteps.ReturnConsultation, detail.Journey!.CurrentStep);
        }
        finally
        {
            Db.ChangeTracker.Clear();
            await Db.DiagnosticResults.Where(r => r.DiagnosticOrderId == seed.OrderId).ExecuteDeleteAsync();
            await CleanupAsync(seed);
        }
    }

    [Fact]
    public async Task List_ReturnConsultation_ExposesPendingResultsAndActiveReturnQueue()
    {
        var suffix = Guid.NewGuid().ToString("N")[..8].ToUpperInvariant();
        var seed = await SeedVisitAsync(suffix, "RETURN_CONSULTATION", withCompletedOrder: true);
        try
        {
            var assignedPointId = await Db.DiagnosticOrders.AsNoTracking()
                .Where(o => o.Id == seed.OrderId)
                .Select(o => o.AssignedServicePointId)
                .FirstAsync();
            var point = await Db.QueueServicePoints.AsNoTracking()
                .Where(p => p.Id == assignedPointId)
                .Select(p => new { p.Name, p.RoomId })
                .FirstAsync();
            var expectedRoomName = point.RoomId is long roomId
                ? await Db.HospitalRooms.AsNoTracking().Where(r => r.Id == roomId).Select(r => r.Name).FirstAsync()
                : point.Name;
            var returnQueue = new QueueEntry
            {
                VisitId = seed.VisitId,
                QueueDate = DateOnly.FromDateTime(DateTime.UtcNow.AddHours(7)),
                QueueNumber = 7,
                QueueType = "RETURN_CONSULTATION",
                Status = "WAITING",
                PresenceStatus = "PRESENT",
                ServicePointId = assignedPointId,
                CurrentServicePointId = assignedPointId,
                ArrivedAt = DateTime.SpecifyKind(DateTime.UtcNow.AddHours(7), DateTimeKind.Unspecified),
                StateVersion = 1,
            };
            Db.QueueEntries.Add(returnQueue);
            await Db.SaveChangesAsync();

            var tokens = await LoginAsync("patient01@medflow.test", "Demo@12345");
            using var request = new HttpRequestMessage(HttpMethod.Get, "/api/v1/appointments/me");
            request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", tokens.AccessToken);
            var response = await Client.SendAsync(request);
            Assert.Equal(HttpStatusCode.OK, response.StatusCode);
            var list = await response.Content.ReadFromJsonAsync<AppointmentListResponse>();
            Assert.NotNull(list);

            var item = Assert.Single(list.Items, i => i.AppointmentCode == seed.AppointmentCode);
            Assert.NotNull(item.Journey);
            var journey = item.Journey!;
            var pending = Assert.Single(journey.PendingResults);
            Assert.Equal(seed.OrderId, pending.OrderId);
            Assert.False(pending.IsFinalized);
            Assert.NotNull(journey.ReturnQueue);
            Assert.Equal("R007", journey.ReturnQueue!.TicketNo);
            Assert.Equal("WAITING", journey.ReturnQueue.Status);
            Assert.Equal(returnQueue.Id, journey.ReturnQueue.QueueEntryId);
            Assert.Equal(expectedRoomName, journey.ReturnQueue.RoomName);
        }
        finally
        {
            await CleanupAsync(seed);
        }
    }

    [Fact]
    public async Task List_FamilyMemberWithVerifiedLink_ReturnsMemberJourneyFromUnpaidDiagnosticOrder()
    {
        var suffix = Guid.NewGuid().ToString("N")[..8].ToUpperInvariant();
        var owner = await Db.Patients.AsNoTracking()
            .FirstAsync(p => p.UserId != null && p.PatientCode == "PAT-0001");
        var member = new Patient
        {
            PatientCode = $"JNYP-{suffix}",
            FullName = $"Bệnh nhân người thân {suffix}",
            DateOfBirth = new DateOnly(2015, 4, 2),
            Gender = "FEMALE",
            Status = "ACTIVE",
        };
        Db.Patients.Add(member);
        await Db.SaveChangesAsync();

        var link = new PatientFamilyLink
        {
            OwnerPatientId = owner.Id,
            MemberPatientId = member.Id,
            Relationship = "CHILD",
            VerificationStatus = "VERIFIED",
            VerificationMethod = "STAFF",
            VerifiedAt = DateTime.SpecifyKind(DateTime.UtcNow.AddHours(7), DateTimeKind.Unspecified),
        };
        Db.PatientFamilyLinks.Add(link);
        await Db.SaveChangesAsync();

        var seed = await SeedVisitAsync(suffix, "AWAITING_DIAGNOSTIC", withCompletedOrder: false, patientId: member.Id);
        try
        {
            var tokens = await LoginAsync("patient01@medflow.test", "Demo@12345");

            using var request = new HttpRequestMessage(
                HttpMethod.Get,
                $"/api/v1/appointments/me?memberId={member.Id}");
            request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", tokens.AccessToken);
            var response = await Client.SendAsync(request);
            Assert.Equal(HttpStatusCode.OK, response.StatusCode);
            var list = await response.Content.ReadFromJsonAsync<AppointmentListResponse>();
            Assert.NotNull(list);

            var item = Assert.Single(list.Items, i => i.AppointmentCode == seed.AppointmentCode);
            Assert.NotNull(item.Journey);
            Assert.Equal(VisitJourneySteps.ClsPaymentPending, item.Journey!.CurrentStep);
            var pending = Assert.Single(item.Journey.PendingDiagnostics);
            Assert.Equal(180_000m, pending.Amount);
            Assert.Equal(VisitJourneyDiagnosticPaymentStatuses.Unpaid, pending.PaymentStatus);
            Assert.Equal("RM-005", pending.RoomCode);
            Assert.Equal("Tầng 2, Khu Demo", pending.RoomLocation);
            Assert.Equal(VisitJourneyDestinationTypes.Cashier, item.Journey.NextAction!.DestinationType);

            using var detailRequest = new HttpRequestMessage(
                HttpMethod.Get,
                $"/api/v1/appointments/{seed.AppointmentCode}");
            detailRequest.Headers.Authorization = new AuthenticationHeaderValue("Bearer", tokens.AccessToken);
            var detailResponse = await Client.SendAsync(detailRequest);
            Assert.Equal(HttpStatusCode.OK, detailResponse.StatusCode);
            var detail = await detailResponse.Content.ReadFromJsonAsync<AppointmentDetailDto>();
            Assert.NotNull(detail);
            Assert.Equal(VisitJourneySteps.ClsPaymentPending, detail.Journey!.CurrentStep);
        }
        finally
        {
            await CleanupAsync(seed);
            Db.ChangeTracker.Clear();
            await Db.PatientFamilyLinks.Where(l => l.OwnerPatientId == owner.Id && l.MemberPatientId == member.Id)
                .ExecuteDeleteAsync();
            await Db.Patients.Where(p => p.Id == member.Id).ExecuteDeleteAsync();
        }
    }

    [Fact]
    public async Task List_AppointmentWithoutVisit_ReturnsNullJourney()
    {
        var suffix = Guid.NewGuid().ToString("N")[..8].ToUpperInvariant();
        var (slot, slotRoomId) = await AddSlotAsync($"JNY-{suffix}");
        var appointment = new Appointment
        {
            PatientId = 1,
            SlotId = slot.Id,
            AppointmentCode = $"APT-JNY-{suffix}",
            BookingChannel = "ONLINE",
            Status = "CONFIRMED",
            BookedAt = DateTime.SpecifyKind(DateTime.UtcNow.AddHours(7), DateTimeKind.Unspecified),
        };
        Db.Appointments.Add(appointment);
        await Db.SaveChangesAsync();
        try
        {
            var tokens = await LoginAsync("patient01@medflow.test", "Demo@12345");
            using var request = new HttpRequestMessage(HttpMethod.Get, "/api/v1/appointments/me");
            request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", tokens.AccessToken);
            var response = await Client.SendAsync(request);
            Assert.Equal(HttpStatusCode.OK, response.StatusCode);
            var list = await response.Content.ReadFromJsonAsync<AppointmentListResponse>();
            Assert.NotNull(list);

            var item = Assert.Single(list.Items, i => i.AppointmentCode == appointment.AppointmentCode);
            Assert.Null(item.Journey);
        }
        finally
        {
            Db.ChangeTracker.Clear();
            await Db.Appointments.Where(a => a.Id == appointment.Id).ExecuteDeleteAsync();
            await Db.ExaminationSlots.Where(s => s.Id == slot.Id).ExecuteDeleteAsync();
            await Db.HospitalRooms.Where(r => r.Id == slotRoomId).ExecuteDeleteAsync();
        }
    }


    [Fact]
    public async Task BatchJourneyService_OneVsManyVisits_ExecutesFixedNumberOfSqlCommands()
    {
        var suffix = Guid.NewGuid().ToString("N")[..8].ToUpperInvariant();
        var visits = new List<Visit>();
        for (var i = 0; i < 3; i++)
        {
            visits.Add(new Visit
            {
                VisitCode = $"VIS-JNY-BATCH-{suffix}-{i}",
                PatientId = 1,
                Status = "CHECKED_IN",
                AdministrativeStatus = "PENDING",
            });
        }

        Db.Visits.AddRange(visits);
        await Db.SaveChangesAsync();
        try
        {
            Db.ChangeTracker.Clear();
            var loaded = await Db.Visits.AsNoTracking()
                .Where(v => visits.Select(x => x.Id).Contains(v.Id))
                .OrderBy(v => v.Id)
                .ToListAsync();

            var interceptor = new CountingCommandInterceptor();
            var options = new DbContextOptionsBuilder<MedFlowDbContext>()
                .UseNpgsql(Db.Database.GetConnectionString())
                .AddInterceptors(interceptor)
                .Options;
            await using var counterDb = new MedFlowDbContext(options);
            var service = new VisitJourneyService(
                counterDb,
                Factory.Services.GetRequiredService<TimeProvider>());

            interceptor.Reset();
            await service.GetJourneysAsync(loaded.Take(1).ToList());
            var singleCount = interceptor.Count;

            interceptor.Reset();
            await service.GetJourneysAsync(loaded);
            var allCount = interceptor.Count;

            Assert.True(singleCount > 0);
            // N+1 sẽ làm số command tăng theo số visit; batch loader giữ nguyên số query theo bảng.
            Assert.Equal(singleCount, allCount);
        }
        finally
        {
            Db.ChangeTracker.Clear();
            await Db.Visits.Where(v => visits.Select(x => x.Id).Contains(v.Id)).ExecuteDeleteAsync();
        }
    }

    private sealed class CountingCommandInterceptor : DbCommandInterceptor
    {
        private long _count;

        public long Count => Interlocked.Read(ref _count);

        public void Reset() => Interlocked.Exchange(ref _count, 0);

        public override InterceptionResult<DbDataReader> ReaderExecuting(
            DbCommand command,
            CommandEventData eventData,
            InterceptionResult<DbDataReader> result)
        {
            Interlocked.Increment(ref _count);
            return base.ReaderExecuting(command, eventData, result);
        }

        public override ValueTask<InterceptionResult<DbDataReader>> ReaderExecutingAsync(
            DbCommand command,
            CommandEventData eventData,
            InterceptionResult<DbDataReader> result,
            CancellationToken cancellationToken = default)
        {
            Interlocked.Increment(ref _count);
            return base.ReaderExecutingAsync(command, eventData, result, cancellationToken);
        }
    }

    private async Task<SeededJourneyVisit> SeedVisitAsync(
        string suffix,
        string visitStatus,
        bool withCompletedOrder,
        long patientId = 1)
    {
        var (slot, slotRoomId) = await AddSlotAsync(suffix);
        var nowLocal = DateTime.SpecifyKind(DateTime.UtcNow.AddHours(7), DateTimeKind.Unspecified);

        var appointment = new Appointment
        {
            PatientId = patientId,
            SlotId = slot.Id,
            AppointmentCode = $"APT-JNY-{suffix}",
            BookingChannel = "ONLINE",
            Status = "CHECKED_IN",
            BookedAt = nowLocal.AddHours(-3),
        };
        Db.Appointments.Add(appointment);
        await Db.SaveChangesAsync();

        var visit = new Visit
        {
            VisitCode = $"VIS-JNY-{suffix}",
            PatientId = patientId,
            AppointmentId = appointment.Id,
            AssignedDoctorId = (await Db.Doctors.AsNoTracking()
                .Where(d => d.Staff!.UserId == 3)
                .Select(d => d.Id)
                .FirstAsync()),
            ExaminationRoomId = 1,
            Status = visitStatus,
            CheckedInAt = nowLocal.AddHours(-2),
            AdministrativeStatus = "PENDING",
        };
        Db.Visits.Add(visit);
        await Db.SaveChangesAsync();

        var service = await Db.Services.AsNoTracking().FirstAsync(s => s.ServiceCode == "DIA-CBC");
        var point = await Db.QueueServicePoints.AsNoTracking()
            .FirstAsync(p => p.RoomId != null &&
                             p.PointType != null &&
                             p.PointType.ToUpper() == "DIAGNOSTIC");

        var order = new DiagnosticOrder
        {
            VisitId = visit.Id,
            ServiceId = service.Id,
            OrderCode = $"DO-JNY-{suffix}",
            OrderingDoctorId = visit.AssignedDoctorId,
            Status = withCompletedOrder ? "COMPLETED" : "ORDERED",
            SelectionStatus = DiagnosticSelectionStatuses.Accepted,
            RequiredForConclusion = true,
            OrderedAt = nowLocal.AddHours(-1),
            AssignedServicePointId = point.Id,
            SequenceNo = 1,
        };
        Db.DiagnosticOrders.Add(order);
        await Db.SaveChangesAsync();

        var charge = new VisitCharge
        {
            VisitId = visit.Id,
            ServiceId = service.Id,
            DiagnosticOrderId = order.Id,
            ChargeType = VisitChargeTypes.Diagnostic,
            UnitPrice = 180_000m,
            PaymentRequirement = "REQUIRED",
            Status = VisitChargeStatuses.Active,
            CreatedAt = nowLocal.AddHours(-1),
        };
        Db.VisitCharges.Add(charge);
        await Db.SaveChangesAsync();

        long? paymentId = null;
        if (withCompletedOrder)
        {
            var payment = new Payment
            {
                PaymentCode = $"MFJ{suffix}",
                VisitId = visit.Id,
                VisitChargeId = charge.Id,
                PaymentScope = PaymentScopes.Charge,
                Amount = 180_000m,
                Status = PaymentStatuses.Paid,
                PaymentMethod = PaymentMethods.VietQr,
                PaidAt = nowLocal.AddMinutes(-30),
                CreatedAt = nowLocal.AddMinutes(-35),
            };
            Db.Payments.Add(payment);
            await Db.SaveChangesAsync();
            Db.PaymentAllocations.Add(PaymentAllocation.Create(
                payment.Id,
                charge.Id,
                visit.Id,
                180_000m,
                PaymentAllocationStatuses.Paid,
                nowLocal.AddMinutes(-30)));
            await Db.SaveChangesAsync();
            paymentId = payment.Id;
        }

        return new SeededJourneyVisit(
            VisitId: visit.Id,
            VisitCode: visit.VisitCode!,
            AppointmentId: appointment.Id,
            AppointmentCode: appointment.AppointmentCode!,
            SlotId: slot.Id,
            SlotRoomId: slotRoomId,
            OrderId: order.Id,
            ChargeId: charge.Id,
            PaymentId: paymentId,
            PatientId: patientId);
    }

    private async Task<(ExaminationSlot Slot, long RoomId)> AddSlotAsync(string suffix)
    {
        var tomorrow = DateOnly.FromDateTime(DateTime.UtcNow.AddHours(7)).AddDays(2);
        var room = new HospitalRoom
        {
            HospitalId = 1,
            DepartmentId = 2,
            RoomCode = $"JNY-{suffix}",
            Name = $"Phòng khám journey {suffix}",
            RoomType = "EXAMINATION",
            Location = "Tầng 1, Khu Journey",
            Capacity = 2,
            Status = "ACTIVE",
        };
        Db.HospitalRooms.Add(room);
        await Db.SaveChangesAsync();

        var slot = new ExaminationSlot
        {
            ServiceId = 1,
            DoctorId = (await Db.Doctors.AsNoTracking()
                .Where(d => d.Staff!.UserId == 3)
                .Select(d => d.Id)
                .FirstAsync()),
            RoomId = room.Id,
            // Random phút + mili giây theo suffix để tránh đụng unique index
            // uq_examination_slots_active_doctor_start với các test class khác chạy song
            // song cùng bác sĩ (seed demo) trong shared DB — cùng cách DoctorDashboard tests.
            StartsAt = tomorrow.ToDateTime(new TimeOnly(8, 0), DateTimeKind.Unspecified)
                .AddMinutes(suffix[0] % 20)
                .AddMilliseconds(suffix[1] % 50 * 17 + 1),
            EndsAt = tomorrow.ToDateTime(new TimeOnly(8, 30), DateTimeKind.Unspecified)
                .AddMinutes(suffix[0] % 20)
                .AddMilliseconds(suffix[1] % 50 * 17 + 1),
            Capacity = 2,
            Status = "OPEN",
        };
        Db.ExaminationSlots.Add(slot);
        await Db.SaveChangesAsync();
        return (slot, room.Id);
    }

    private async Task CleanupAsync(SeededJourneyVisit seed)
    {
        Db.ChangeTracker.Clear();
        await Db.PaymentAllocations.Where(a => a.VisitId == seed.VisitId).ExecuteDeleteAsync();
        await Db.Payments.Where(p => p.VisitId == seed.VisitId).ExecuteDeleteAsync();
        await Db.VisitCharges.Where(c => c.VisitId == seed.VisitId).ExecuteDeleteAsync();
        await Db.QueueEntries.Where(q => q.VisitId == seed.VisitId).ExecuteDeleteAsync();
        await Db.DiagnosticOrders.Where(o => o.VisitId == seed.VisitId).ExecuteDeleteAsync();
        await Db.Visits.Where(v => v.Id == seed.VisitId).ExecuteDeleteAsync();
        await Db.Appointments.Where(a => a.Id == seed.AppointmentId).ExecuteDeleteAsync();
        await Db.ExaminationSlots.Where(s => s.Id == seed.SlotId).ExecuteDeleteAsync();
        await Db.HospitalRooms.Where(r => r.Id == seed.SlotRoomId).ExecuteDeleteAsync();
    }

    private sealed record SeededJourneyVisit(
        long VisitId,
        string VisitCode,
        long AppointmentId,
        string AppointmentCode,
        long SlotId,
        long SlotRoomId,
        long OrderId,
        long ChargeId,
        long? PaymentId,
        long PatientId);
}
