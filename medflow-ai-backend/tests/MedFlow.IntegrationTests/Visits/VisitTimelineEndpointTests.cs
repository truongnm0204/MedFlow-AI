using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using MedFlow.Application.DTOs.Appointments;
using MedFlow.Application.DTOs.Visits;
using MedFlow.Application.Interfaces.Services;
using MedFlow.Application.Services.Payments;
using MedFlow.Application.Services.Visits.Journey;
using MedFlow.Domain.Constants;
using MedFlow.Domain.Entities;
using MedFlow.Infrastructure.Persistence;
using MedFlow.IntegrationTests.Auth;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Diagnostics;
using Microsoft.Extensions.DependencyInjection;

namespace MedFlow.IntegrationTests.Visits;

[CollectionDefinition("VisitTimelineSerial", DisableParallelization = true)]
public sealed class VisitTimelineSerialCollection
{
}

/// <summary>
/// Timeline lượt khám trên PostgreSQL test: dữ liệu thật visits/appointments/queue_entries/
/// diagnostic_orders/diagnostic_results/payments/visit_charges, phân quyền bệnh nhân/lễ tân/
/// bác sĩ phụ trách, alias theo lịch hẹn, nhãn trạng thái theo journey và chống N+1.
/// </summary>
[Collection("VisitTimelineSerial")]
public sealed class VisitTimelineEndpointTests : AuthTestBase
{
    public VisitTimelineEndpointTests(TestWebAppFactory factory)
        : base(factory)
    {
    }

    [Fact]
    public async Task Timeline_UndecidedOptionalOrder_IsPendingAndPaidSubStateComesFromRealData()
    {
        var suffix = UniqueSuffix();
        var seed = await SeedVisitAsync(
            suffix,
            visitStatus: "AWAITING_DIAGNOSTIC",
            withOrder: true,
            orderStatus: "ORDERED",
            selectionStatus: DiagnosticSelectionStatuses.Undecided);
        try
        {
            var patient = await LoginAsync("patient01@medflow.test", "Demo@12345");
            var timeline = await GetTimelineAsync(
                "/api/v1/patients/me/visits/" + seed.VisitCode + "/timeline",
                patient.AccessToken);

            Assert.Equal(seed.VisitId, timeline.VisitId);
            Assert.Equal(VisitTimelinePhases.ClsPayment, timeline.CurrentStageCode);
            Assert.Equal(
                [
                    VisitTimelinePhases.Booked,
                    VisitTimelinePhases.CheckIn,
                    VisitTimelinePhases.WaitingConsultation,
                    VisitTimelinePhases.FirstConsultation,
                    VisitTimelinePhases.ClsPayment,
                    VisitTimelinePhases.ClsExecution,
                    VisitTimelinePhases.ClsResults,
                    VisitTimelinePhases.ReturnConsultation,
                    VisitTimelinePhases.Conclusion,
                    VisitTimelinePhases.MedicinePayment,
                    VisitTimelinePhases.Pharmacy,
                    VisitTimelinePhases.Completed
                ],
                timeline.Stages.Select(p => p.Code));

            Assert.Equal(
                VisitTimelineStates.Current,
                timeline.Stages.Single(p => p.Code == VisitTimelinePhases.ClsPayment).State);
            Assert.Equal(
                VisitTimelineStates.Skipped,
                timeline.Stages.Single(p => p.Code == VisitTimelinePhases.MedicinePayment).State);
            Assert.Equal(
                VisitTimelineStates.Skipped,
                timeline.Stages.Single(p => p.Code == VisitTimelinePhases.Pharmacy).State);

            var execution = timeline.Stages.Single(p => p.Code == VisitTimelinePhases.ClsExecution);
            var item = Assert.Single(execution.Diagnostics);
            Assert.Equal(seed.OrderId, item.OrderId);
            Assert.Equal(VisitTimelineDiagnosticSubStates.PaymentPending, item.SubState);
            Assert.Equal("Chưa thanh toán", item.SubStateLabel);
            Assert.Equal("Phòng Cận lâm sàng 205", item.RoomName);
            Assert.Equal("Tầng 2, Khu Demo", item.RoomLocation);

            var alias = await GetTimelineAsync(
                "/api/v1/appointments/" + seed.AppointmentCode + "/timeline",
                patient.AccessToken);
            Assert.Equal(timeline.VisitId, alias.VisitId);
            Assert.Equal(timeline.CurrentStageCode, alias.CurrentStageCode);

            var reception = await LoginAsync("reception01@medflow.test", "Demo@12345");
            var receptionTimeline = await GetTimelineAsync(
                "/api/v1/reception/visits/" + seed.VisitCode + "/timeline",
                reception.AccessToken);
            Assert.Equal(seed.VisitId, receptionTimeline.VisitId);
            var canonicalReception = await GetTimelineAsync(
                "/api/v1/visits/" + seed.VisitCode + "/timeline",
                reception.AccessToken);
            Assert.Equal(seed.VisitId, canonicalReception.VisitId);

            var attendingDoctor = await LoginAsync("doctor01@medflow.test", "Demo@12345");
            var doctorTimeline = await GetTimelineAsync(
                "/api/v1/doctor/visits/" + seed.VisitCode + "/timeline",
                attendingDoctor.AccessToken);
            Assert.Equal(seed.VisitId, doctorTimeline.VisitId);
            var canonicalDoctor = await GetTimelineAsync(
                "/api/v1/visits/" + seed.VisitCode + "/timeline",
                attendingDoctor.AccessToken);
            Assert.Equal(seed.VisitId, canonicalDoctor.VisitId);

            var diagnosticStaff = await LoginAsync("diagnostic_staff01@medflow.test", "Demo@12345");
            var clsTimeline = await GetTimelineAsync(
                "/api/v1/visits/" + seed.VisitCode + "/timeline",
                diagnosticStaff.AccessToken);
            Assert.Equal(seed.VisitId, clsTimeline.VisitId);

            var otherDiagnosticStaff = await LoginAsync("diagnostic_staff02@medflow.test", "Demo@12345");
            await AssertForbiddenAsync("/api/v1/visits/" + seed.VisitCode + "/timeline", otherDiagnosticStaff.AccessToken);

            var otherDoctor = await LoginAsync("doctor02@medflow.test", "Demo@12345");
            await AssertForbiddenAsync(
                "/api/v1/doctor/visits/" + seed.VisitCode + "/timeline",
                otherDoctor.AccessToken);
            await AssertForbiddenAsync(
                "/api/v1/reception/visits/" + seed.VisitCode + "/timeline",
                otherDoctor.AccessToken);

            var otherPatient = await LoginAsync("patient02@medflow.test", "Demo@12345");
            await AssertForbiddenAsync(
                "/api/v1/patients/me/visits/" + seed.VisitCode + "/timeline",
                otherPatient.AccessToken);
            await AssertForbiddenAsync("/api/v1/visits/" + seed.VisitCode + "/timeline", patient.AccessToken);
            await AssertForbiddenAsync(
                "/api/v1/patients/me/visits/" + seed.VisitCode + "/timeline",
                reception.AccessToken);
        }
        finally
        {
            await CleanupAsync(seed);
        }
    }

    [Fact]
    public async Task AppointmentPortal_WithVisit_UsesJourneyLabelAndPendingIncludesUndecidedOrder()
    {
        var suffix = UniqueSuffix();
        var seed = await SeedVisitAsync(
            suffix,
            visitStatus: "AWAITING_DIAGNOSTIC",
            withOrder: true,
            orderStatus: "ORDERED",
            selectionStatus: DiagnosticSelectionStatuses.Undecided);
        try
        {
            var patient = await LoginAsync("patient01@medflow.test", "Demo@12345");

            using var listRequest = new HttpRequestMessage(HttpMethod.Get, "/api/v1/appointments/me");
            listRequest.Headers.Authorization = new AuthenticationHeaderValue("Bearer", patient.AccessToken);
            var listResponse = await Client.SendAsync(listRequest);
            Assert.Equal(HttpStatusCode.OK, listResponse.StatusCode);
            var list = await listResponse.Content.ReadFromJsonAsync<AppointmentListResponse>();
            Assert.NotNull(list);

            var item = Assert.Single(list.Items, i => i.AppointmentCode == seed.AppointmentCode);
            Assert.Equal("CHECKED_IN", item.Status);
            Assert.Equal(VisitJourneySteps.ClsPaymentPending, item.Journey!.CurrentStep);
            Assert.Equal("CHỜ THANH TOÁN PHÍ CẬN LÂM SÀNG", item.StatusBannerLabel);
            var pending = Assert.Single(item.Journey.PendingDiagnostics);
            Assert.Equal(seed.OrderId, pending.OrderId);

            using var detailRequest = new HttpRequestMessage(
                HttpMethod.Get,
                "/api/v1/appointments/" + seed.AppointmentCode);
            detailRequest.Headers.Authorization = new AuthenticationHeaderValue("Bearer", patient.AccessToken);
            var detailResponse = await Client.SendAsync(detailRequest);
            Assert.Equal(HttpStatusCode.OK, detailResponse.StatusCode);
            var detail = await detailResponse.Content.ReadFromJsonAsync<AppointmentDetailDto>();
            Assert.NotNull(detail);
            Assert.Equal("CHỜ THANH TOÁN PHÍ CẬN LÂM SÀNG", detail.StatusBannerLabel);
        }
        finally
        {
            await CleanupAsync(seed);
        }
    }

    [Fact]
    public async Task Timeline_GuardianFamilyMemberWithAppointmentAccess_CanView()
    {
        var suffix = UniqueSuffix();
        var owner = await Db.Patients.AsNoTracking()
            .FirstAsync(p => p.UserId != null && p.PatientCode == "PAT-0001");
        var member = new Patient
        {
            PatientCode = $"TLFAM-{suffix}",
            FullName = $"Người thân timeline {suffix}",
            DateOfBirth = new DateOnly(2014, 6, 1),
            Gender = "MALE",
            Status = "ACTIVE",
        };
        Db.Patients.Add(member);
        await Db.SaveChangesAsync();
        Db.PatientFamilyLinks.Add(new PatientFamilyLink
        {
            OwnerPatientId = owner.Id,
            MemberPatientId = member.Id,
            Relationship = "CHILD",
            VerificationStatus = "VERIFIED",
            VerificationMethod = "GUARDIAN_CREATED",
            VerifiedAt = DateTime.SpecifyKind(DateTime.UtcNow.AddHours(7), DateTimeKind.Unspecified),
        });
        await Db.SaveChangesAsync();

        var seed = await SeedVisitAsync(
            suffix,
            visitStatus: "CHECKED_IN",
            withOrder: false,
            orderStatus: null,
            selectionStatus: null,
            patientId: member.Id);
        try
        {
            var patient = await LoginAsync("patient01@medflow.test", "Demo@12345");
            var timeline = await GetTimelineAsync(
                "/api/v1/patients/me/visits/" + seed.VisitCode + "/timeline",
                patient.AccessToken);
            Assert.Equal(seed.VisitId, timeline.VisitId);

            var alias = await GetTimelineAsync(
                "/api/v1/appointments/" + seed.AppointmentCode + "/timeline",
                patient.AccessToken);
            Assert.Equal(seed.VisitId, alias.VisitId);
        }
        finally
        {
            await CleanupAsync(seed);
            Db.ChangeTracker.Clear();
            await Db.PatientFamilyLinks
                .Where(l => l.OwnerPatientId == owner.Id && l.MemberPatientId == member.Id)
                .ExecuteDeleteAsync();
            await Db.Patients.Where(p => p.Id == member.Id).ExecuteDeleteAsync();
        }
    }

    [Fact]
    public async Task Timeline_NoClsNoPrescription_ClsAndMedicinePhasesSkipped()
    {
        var suffix = UniqueSuffix();
        var seed = await SeedVisitAsync(
            suffix,
            visitStatus: "CHECKED_IN",
            withOrder: false,
            orderStatus: null,
            selectionStatus: null);
        try
        {
            var patient = await LoginAsync("patient01@medflow.test", "Demo@12345");
            var timeline = await GetTimelineAsync(
                "/api/v1/patients/me/visits/" + seed.VisitCode + "/timeline",
                patient.AccessToken);

            Assert.Equal(VisitTimelinePhases.WaitingConsultation, timeline.CurrentStageCode);
            Assert.Equal(
                VisitTimelineStates.Done,
                timeline.Stages.Single(p => p.Code == VisitTimelinePhases.Booked).State);
            Assert.Equal(
                VisitTimelineStates.Current,
                timeline.Stages.Single(p => p.Code == VisitTimelinePhases.WaitingConsultation).State);
            Assert.All(
                timeline.Stages.Where(p => p.Code is
                    VisitTimelinePhases.ClsPayment or
                    VisitTimelinePhases.ClsExecution or
                    VisitTimelinePhases.ClsResults or
                    VisitTimelinePhases.ReturnConsultation or
                    VisitTimelinePhases.MedicinePayment or
                    VisitTimelinePhases.Pharmacy),
                p =>
                {
                    Assert.Equal(VisitTimelineStates.Skipped, p.State);
                    Assert.Empty(p.Diagnostics);
                });
            Assert.DoesNotContain(timeline.Stages, p => p.Code == VisitTimelinePhases.FollowUp);
        }
        finally
        {
            await CleanupAsync(seed);
        }
    }

    [Fact]
    public async Task Timeline_CompletedClsWithFinalizedResult_ReportsResultReadySubState()
    {
        var suffix = UniqueSuffix();
        var seed = await SeedVisitAsync(
            suffix,
            visitStatus: "RETURN_CONSULTATION",
            withOrder: true,
            orderStatus: "COMPLETED",
            selectionStatus: DiagnosticSelectionStatuses.Accepted,
            paid: true,
            finalizeResult: true);
        try
        {
            var patient = await LoginAsync("patient01@medflow.test", "Demo@12345");
            var timeline = await GetTimelineAsync(
                "/api/v1/patients/me/visits/" + seed.VisitCode + "/timeline",
                patient.AccessToken);

            Assert.Equal(VisitTimelinePhases.ReturnConsultation, timeline.CurrentStageCode);
            Assert.Equal(
                VisitTimelineStates.Done,
                timeline.Stages.Single(p => p.Code == VisitTimelinePhases.ClsPayment).State);
            Assert.Equal(
                VisitTimelineStates.Done,
                timeline.Stages.Single(p => p.Code == VisitTimelinePhases.ClsExecution).State);
            var item = Assert.Single(
                timeline.Stages.Single(p => p.Code == VisitTimelinePhases.ClsExecution).Diagnostics);
            Assert.Equal(VisitTimelineDiagnosticSubStates.ResultReady, item.SubState);
            Assert.Equal("Có kết quả", item.SubStateLabel);
            Assert.NotNull(item.CompletedAt);
            Assert.Equal(
                VisitTimelineStates.Current,
                timeline.Stages.Single(p => p.Code == VisitTimelinePhases.ReturnConsultation).State);
        }
        finally
        {
            await CleanupAsync(seed);
        }
    }

    [Fact]
    public async Task TimelineService_OneVsThreeOrders_ExecutesFixedNumberOfSqlCommands()
    {
        var suffix = UniqueSuffix();
        var seed = await SeedVisitAsync(
            suffix,
            visitStatus: "AWAITING_DIAGNOSTIC",
            withOrder: true,
            orderStatus: "ORDERED",
            selectionStatus: DiagnosticSelectionStatuses.Accepted);
        try
        {
            var visit = await Db.Visits.AsNoTracking().FirstAsync(v => v.Id == seed.VisitId);
            var interceptor = new CountingCommandInterceptor();
            var options = new DbContextOptionsBuilder<MedFlowDbContext>()
                .UseNpgsql(Db.Database.GetConnectionString())
                .AddInterceptors(interceptor)
                .Options;
            await using var counterDb = new MedFlowDbContext(options);
            var counterService = new VisitJourneyService(
                counterDb,
                Factory.Services.GetRequiredService<TimeProvider>());

            interceptor.Reset();
            await counterService.GetTimelineAsync(visit);
            var oneOrderCommands = interceptor.Count;

            var nowLocal = DateTime.SpecifyKind(DateTime.UtcNow.AddHours(7), DateTimeKind.Unspecified);
            var extraOrders = new List<DiagnosticOrder>();
            for (var i = 0; i < 2; i++)
            {
                extraOrders.Add(new DiagnosticOrder
                {
                    VisitId = visit.Id,
                    ServiceId = 5,
                    OrderCode = $"DO-TL-{suffix}-X{i}",
                    Status = "ORDERED",
                    SelectionStatus = DiagnosticSelectionStatuses.Accepted,
                    OrderedAt = nowLocal,
                    SequenceNo = 10 + i,
                });
            }
            Db.DiagnosticOrders.AddRange(extraOrders);
            await Db.SaveChangesAsync();

            interceptor.Reset();
            await counterService.GetTimelineAsync(visit);
            var threeOrderCommands = interceptor.Count;

            Assert.True(oneOrderCommands > 0);
            Assert.Equal(oneOrderCommands, threeOrderCommands);
        }
        finally
        {
            await CleanupAsync(seed);
        }
    }

    [Fact]
    public async Task Timeline_AllClsOrdersDeferred_NoClsPayment_ActiveOrderKeepsPaymentStep()
    {
        var suffix = UniqueSuffix();
        var deferredUntil = DateOnly.FromDateTime(DateTime.UtcNow.AddHours(7)).AddDays(1);
        var seed = await SeedVisitAsync(
            suffix,
            visitStatus: "CHECKED_IN",
            withOrder: true,
            orderStatus: "ORDERED",
            selectionStatus: DiagnosticSelectionStatuses.Accepted,
            deferredUntilDate: deferredUntil);
        try
        {
            await using (var scope = Factory.Services.CreateAsyncScope())
            {
                var journeyService = scope.ServiceProvider.GetRequiredService<IVisitJourneyService>();
                var visit = await Db.Visits.AsNoTracking().SingleAsync(v => v.Id == seed.VisitId);
                var journey = await journeyService.GetJourneyAsync(visit);

                Assert.NotNull(journey);
                Assert.NotEqual(VisitJourneySteps.ClsPaymentPending, journey!.CurrentStep);
                Assert.NotEqual(VisitJourneySteps.ClsInProgress, journey.CurrentStep);
                // Chỉ định hoãn vẫn còn trong danh sách cho FE hiển thị.
                Assert.Contains(journey.PendingDiagnostics, d => d.OrderId == seed.OrderId);
            }

            var doctor = await LoginAsync("doctor01@medflow.test", "Demo@12345");
            var timeline = await GetTimelineAsync(
                "/api/v1/doctor/visits/" + seed.VisitCode + "/timeline",
                doctor.AccessToken);

            Assert.NotEqual(VisitTimelinePhases.ClsPayment, timeline.CurrentStageCode);
            Assert.Equal(VisitTimelinePhases.WaitingConsultation, timeline.CurrentStageCode);
            Assert.Contains(
                timeline.Stages.Single(p => p.Code == VisitTimelinePhases.ClsExecution).Diagnostics,
                d => d.OrderId == seed.OrderId);

            // Visit status còn sót AWAITING_RESULTS cũng không được giữ bước chờ kết quả khi chỉ định đã hoãn.
            await Db.Visits
                .Where(v => v.Id == seed.VisitId)
                .ExecuteUpdateAsync(s => s.SetProperty(v => v.Status, "AWAITING_RESULTS"));
            Db.ChangeTracker.Clear();
            await using (var scope = Factory.Services.CreateAsyncScope())
            {
                var journeyService = scope.ServiceProvider.GetRequiredService<IVisitJourneyService>();
                var visit = await Db.Visits.AsNoTracking().SingleAsync(v => v.Id == seed.VisitId);
                var journey = await journeyService.GetJourneyAsync(visit);

                Assert.NotNull(journey);
                Assert.NotEqual(VisitJourneySteps.AwaitingResults, journey!.CurrentStep);
            }

            // Chỉ định active (không deferred) vẫn giữ hành vi cũ: chờ thanh toán CLS.
            var nowLocal = DateTime.SpecifyKind(DateTime.UtcNow.AddHours(7), DateTimeKind.Unspecified);
            var activeOrder = new DiagnosticOrder
            {
                VisitId = seed.VisitId,
                ServiceId = 5,
                OrderCode = $"DO-TL-{suffix}-ACT",
                OrderingDoctorId = 1,
                Status = "ORDERED",
                SelectionStatus = DiagnosticSelectionStatuses.Accepted,
                RequiredForConclusion = true,
                OrderedAt = nowLocal,
                SequenceNo = 2,
            };
            Db.DiagnosticOrders.Add(activeOrder);
            await Db.SaveChangesAsync();
            Db.VisitCharges.Add(new VisitCharge
            {
                VisitId = seed.VisitId,
                ServiceId = 5,
                DiagnosticOrderId = activeOrder.Id,
                ChargeType = VisitChargeTypes.Diagnostic,
                UnitPrice = 90_000m,
                PaymentRequirement = "REQUIRED",
                Status = VisitChargeStatuses.Active,
                CreatedAt = nowLocal,
            });
            await Db.SaveChangesAsync();
            Db.ChangeTracker.Clear();

            await using (var scope = Factory.Services.CreateAsyncScope())
            {
                var journeyService = scope.ServiceProvider.GetRequiredService<IVisitJourneyService>();
                var visit = await Db.Visits.AsNoTracking().SingleAsync(v => v.Id == seed.VisitId);
                var journey = await journeyService.GetJourneyAsync(visit);

                Assert.NotNull(journey);
                Assert.Equal(VisitJourneySteps.ClsPaymentPending, journey!.CurrentStep);
            }
        }
        finally
        {
            await CleanupAsync(seed);
        }
    }

    private async Task<VisitTimelineDto> GetTimelineAsync(string path, string token)
    {
        using var request = new HttpRequestMessage(HttpMethod.Get, path);
        request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", token);
        var response = await Client.SendAsync(request);
        var body = await response.Content.ReadAsStringAsync();
        Assert.True(response.StatusCode == HttpStatusCode.OK, $"{(int)response.StatusCode}: {body}");
        return (System.Text.Json.JsonSerializer.Deserialize<VisitTimelineDto>(
            body,
            new System.Text.Json.JsonSerializerOptions(System.Text.Json.JsonSerializerDefaults.Web)))!;
    }

    private async Task AssertForbiddenAsync(string path, string token)
    {
        using var request = new HttpRequestMessage(HttpMethod.Get, path);
        request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", token);
        var response = await Client.SendAsync(request);
        Assert.Equal(HttpStatusCode.Forbidden, response.StatusCode);
    }

    private async Task<SeededTimelineVisit> SeedVisitAsync(
        string suffix,
        string visitStatus,
        bool withOrder,
        string? orderStatus,
        string? selectionStatus,
        bool paid = false,
        bool finalizeResult = false,
        long patientId = 1,
        DateOnly? deferredUntilDate = null)
    {
        var nowLocal = DateTime.SpecifyKind(DateTime.UtcNow.AddHours(7), DateTimeKind.Unspecified);
        var room = new HospitalRoom
        {
            HospitalId = 1,
            DepartmentId = 2,
            RoomCode = $"TL-{suffix}",
            Name = $"Phòng khám timeline {suffix}",
            RoomType = "EXAMINATION",
            Location = "Tầng 1, Khu Timeline",
            Capacity = 2,
            Status = "ACTIVE",
        };
        Db.HospitalRooms.Add(room);
        await Db.SaveChangesAsync();

        var slot = new ExaminationSlot
        {
            ServiceId = 1,
            DoctorId = 1,
            RoomId = room.Id,
            StartsAt = nowLocal.AddHours(-3),
            EndsAt = nowLocal.AddHours(-2.5),
            Capacity = 2,
            Status = "OPEN",
        };
        Db.ExaminationSlots.Add(slot);
        await Db.SaveChangesAsync();

        var appointment = new Appointment
        {
            PatientId = patientId,
            SlotId = slot.Id,
            AppointmentCode = $"APT-TL-{suffix}",
            BookingChannel = "ONLINE",
            Status = "CHECKED_IN",
            BookedAt = nowLocal.AddHours(-24),
        };
        Db.Appointments.Add(appointment);
        await Db.SaveChangesAsync();

        var visit = new Visit
        {
            VisitCode = $"VIS-TL-{suffix}",
            PatientId = patientId,
            AppointmentId = appointment.Id,
            AssignedDoctorId = 1,
            ExaminationRoomId = room.Id,
            Status = visitStatus,
            CheckedInAt = nowLocal.AddHours(-2),
            AdministrativeStatus = "PENDING",
        };
        Db.Visits.Add(visit);
        await Db.SaveChangesAsync();

        long? orderId = null;
        long? chargeId = null;
        if (withOrder)
        {
            var point = await Db.QueueServicePoints.AsNoTracking()
                .Where(p => p.PointType != null && p.PointType.ToUpper() == "DIAGNOSTIC" && p.RoomId != null)
                .OrderBy(p => p.Id)
                .FirstAsync();
            var order = new DiagnosticOrder
            {
                VisitId = visit.Id,
                ServiceId = 5,
                OrderCode = $"DO-TL-{suffix}",
                OrderingDoctorId = 1,
                Status = orderStatus,
                SelectionStatus = selectionStatus ?? DiagnosticSelectionStatuses.Accepted,
                RequiredForConclusion = true,
                OrderedAt = nowLocal.AddHours(-1),
                AssignedServicePointId = point.Id,
                DeferredUntilDate = deferredUntilDate,
                SequenceNo = 1,
            };
            Db.DiagnosticOrders.Add(order);
            await Db.SaveChangesAsync();
            orderId = order.Id;

            var charge = new VisitCharge
            {
                VisitId = visit.Id,
                ServiceId = 5,
                DiagnosticOrderId = order.Id,
                ChargeType = VisitChargeTypes.Diagnostic,
                UnitPrice = 180_000m,
                PaymentRequirement = "REQUIRED",
                Status = VisitChargeStatuses.Active,
                CreatedAt = nowLocal.AddHours(-1),
            };
            Db.VisitCharges.Add(charge);
            await Db.SaveChangesAsync();
            chargeId = charge.Id;

            var queueFinished = string.Equals(orderStatus, "COMPLETED", StringComparison.OrdinalIgnoreCase);
            var queueStarted = string.Equals(orderStatus, "IN_PROGRESS", StringComparison.OrdinalIgnoreCase) ||
                               queueFinished;
            if (paid || queueStarted || queueFinished)
            {
                Db.QueueEntries.Add(new QueueEntry
                {
                    VisitId = visit.Id,
                    DiagnosticOrderId = order.Id,
                    QueueDate = DateOnly.FromDateTime(nowLocal),
                    QueueNumber = 1,
                    QueueType = "DIAGNOSTIC",
                    Status = queueFinished ? "COMPLETED" : queueStarted ? "IN_PROGRESS" : "WAITING",
                    ServicePointId = point.Id,
                    CurrentServicePointId = point.Id,
                    ArrivedAt = queueStarted ? nowLocal.AddMinutes(-50) : null,
                    StartedAt = queueStarted ? nowLocal.AddMinutes(-40) : null,
                    CompletedAt = queueFinished ? nowLocal.AddMinutes(-20) : null,
                });
                await Db.SaveChangesAsync();
            }

            if (paid)
            {
                var payment = new Payment
                {
                    PaymentCode = $"TL{suffix}",
                    VisitId = visit.Id,
                    VisitChargeId = charge.Id,
                    PaymentScope = PaymentScopes.Charge,
                    Amount = 180_000m,
                    Status = PaymentStatuses.Paid,
                    PaymentMethod = PaymentMethods.VietQr,
                    PaidAt = nowLocal.AddMinutes(-55),
                    CreatedAt = nowLocal.AddMinutes(-60),
                };
                Db.Payments.Add(payment);
                await Db.SaveChangesAsync();
                Db.PaymentAllocations.Add(PaymentAllocation.Create(
                    payment.Id,
                    charge.Id,
                    visit.Id,
                    180_000m,
                    PaymentAllocationStatuses.Paid,
                    nowLocal.AddMinutes(-55)));
                await Db.SaveChangesAsync();
            }

            if (finalizeResult)
            {
                Db.DiagnosticResults.Add(new DiagnosticResult
                {
                    DiagnosticOrderId = order.Id,
                    Status = "FINALIZED",
                    FinalizedAt = nowLocal.AddMinutes(-15),
                    FinalizedByStaffId = 1,
                });
                await Db.SaveChangesAsync();
            }

            if (queueFinished)
            {
                Db.QueueEntries.Add(new QueueEntry
                {
                    VisitId = visit.Id,
                    QueueDate = DateOnly.FromDateTime(nowLocal),
                    QueueNumber = 2,
                    QueueType = "RETURN_CONSULTATION",
                    Status = "WAITING",
                    ArrivedAt = nowLocal.AddMinutes(-10),
                });
                await Db.SaveChangesAsync();
            }
        }

        return new SeededTimelineVisit(
            VisitId: visit.Id,
            VisitCode: visit.VisitCode!,
            AppointmentId: appointment.Id,
            AppointmentCode: appointment.AppointmentCode!,
            SlotId: slot.Id,
            RoomId: room.Id,
            OrderId: orderId,
            ChargeId: chargeId);
    }

    private async Task CleanupAsync(SeededTimelineVisit seed)
    {
        Db.ChangeTracker.Clear();
        var orderIds = await Db.DiagnosticOrders.AsNoTracking()
            .Where(o => o.VisitId == seed.VisitId)
            .Select(o => o.Id)
            .ToListAsync();
        var prescriptionIds = await Db.Prescriptions.AsNoTracking()
            .Where(p => p.VisitId == seed.VisitId)
            .Select(p => p.Id)
            .ToListAsync();
        await Db.VisitReturnSchedules.Where(r => r.VisitId == seed.VisitId).ExecuteDeleteAsync();
        if (orderIds.Count > 0)
        {
            await Db.DiagnosticResults
                .Where(r => r.DiagnosticOrderId != null && orderIds.Contains(r.DiagnosticOrderId.Value))
                .ExecuteDeleteAsync();
        }
        await Db.MedicalRecords.Where(r => r.VisitId == seed.VisitId).ExecuteDeleteAsync();
        if (prescriptionIds.Count > 0)
        {
            await Db.MedicationDispenses
                .Where(d => d.PrescriptionId != null && prescriptionIds.Contains(d.PrescriptionId.Value))
                .ExecuteDeleteAsync();
        }
        await Db.Prescriptions.Where(p => p.VisitId == seed.VisitId).ExecuteDeleteAsync();
        await Db.PaymentAllocations.Where(a => a.VisitId == seed.VisitId).ExecuteDeleteAsync();
        await Db.Payments.Where(p => p.VisitId == seed.VisitId).ExecuteDeleteAsync();
        await Db.VisitCharges.Where(c => c.VisitId == seed.VisitId).ExecuteDeleteAsync();
        await Db.QueueEntries.Where(q => q.VisitId == seed.VisitId).ExecuteDeleteAsync();
        await Db.DiagnosticOrders.Where(o => o.VisitId == seed.VisitId).ExecuteDeleteAsync();
        await Db.Visits.Where(v => v.Id == seed.VisitId).ExecuteDeleteAsync();
        await Db.Appointments.Where(a => a.Id == seed.AppointmentId).ExecuteDeleteAsync();
        await Db.ExaminationSlots.Where(s => s.Id == seed.SlotId).ExecuteDeleteAsync();
        await Db.HospitalRooms.Where(r => r.Id == seed.RoomId).ExecuteDeleteAsync();
    }

    private static string UniqueSuffix()
        => Guid.NewGuid().ToString("N")[..8].ToUpperInvariant();

    private sealed class CountingCommandInterceptor : DbCommandInterceptor
    {
        private long _count;

        public long Count => Interlocked.Read(ref _count);

        public void Reset() => Interlocked.Exchange(ref _count, 0);

        public override InterceptionResult<System.Data.Common.DbDataReader> ReaderExecuting(
            System.Data.Common.DbCommand command,
            CommandEventData eventData,
            InterceptionResult<System.Data.Common.DbDataReader> result)
        {
            Interlocked.Increment(ref _count);
            return base.ReaderExecuting(command, eventData, result);
        }

        public override ValueTask<InterceptionResult<System.Data.Common.DbDataReader>> ReaderExecutingAsync(
            System.Data.Common.DbCommand command,
            CommandEventData eventData,
            InterceptionResult<System.Data.Common.DbDataReader> result,
            CancellationToken cancellationToken = default)
        {
            Interlocked.Increment(ref _count);
            return base.ReaderExecutingAsync(command, eventData, result, cancellationToken);
        }
    }

    private sealed record SeededTimelineVisit(
        long VisitId,
        string VisitCode,
        long AppointmentId,
        string AppointmentCode,
        long SlotId,
        long RoomId,
        long? OrderId,
        long? ChargeId);
}
