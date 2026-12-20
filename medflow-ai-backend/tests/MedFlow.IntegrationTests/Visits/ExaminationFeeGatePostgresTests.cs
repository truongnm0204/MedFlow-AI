using MedFlow.Application.DTOs.Payments;
using MedFlow.Application.DTOs.Reception;
using MedFlow.Application.DTOs.Visits;
using MedFlow.Application.Interfaces.Services;
using MedFlow.Application.Services.Appointments;
using MedFlow.Application.Services.Payments;
using MedFlow.Application.Services.Visits;
using MedFlow.Application.Services.Visits.Queueing;
using MedFlow.Domain.Constants;
using MedFlow.Domain.Entities;
using MedFlow.IntegrationTests.Auth;
using MedFlow.Infrastructure.Persistence;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;

namespace MedFlow.IntegrationTests.Visits;

[CollectionDefinition("ExaminationFeeGateSerial", DisableParallelization = true)]
public sealed class ExaminationFeeGateSerialCollection
{
}

/// <summary>
/// Item 215: chặn "Chờ khám" khi chưa trả phí khám; thu tại check-in; tự cấp STT sau thanh toán.
/// Chạy trên PostgreSQL thật để kiểm chứng charge/allocations/payments và hook post-commit.
/// </summary>
[Collection("ExaminationFeeGateSerial")]
public sealed class ExaminationFeeGatePostgresTests : AuthTestBase
{
    // Ghim giờ nghiệp vụ: slot test là 09:10–09:40 hôm nay, check-in không còn phụ thuộc phút CI chạy.
    private static readonly DateTime PinnedLocal = FixedBusinessClock.TodayAt(9, 15);

    public ExaminationFeeGatePostgresTests(TestWebAppFactory factory)
        : base(factory.UseBusinessClock(new FixedBusinessClock(PinnedLocal)))
    {
    }

    [Fact]
    public async Task CheckIn_UnpaidExamFee_KeepsVisitCheckedInWithoutQueueNumberAndJourneyAsksPayment()
    {
        if (!await CanConnectAsync())
        {
            return;
        }

        var seed = await SeedAppointmentAsync(withReservedQueue: true);
        try
        {
            var result = await CheckInAsync(seed.AppointmentCode);

            Assert.Equal("CHECKED_IN", result.VisitStatus);
            Assert.False(result.IsExaminationFeePaid);
            Assert.Null(result.QueueNumber);
            Assert.Null(result.TicketNo);
            Assert.NotNull(result.ExaminationFee);
            Assert.Equal(200_000m, result.ExaminationFee!.OutstandingAmount);

            Db.ChangeTracker.Clear();
            var visit = await Db.Visits.AsNoTracking().SingleAsync(v => v.Id == result.VisitId);
            Assert.Equal("CHECKED_IN", visit.Status);

            var reserved = await Db.QueueEntries.AsNoTracking().SingleAsync(q => q.Id == seed.QueueEntryId);
            Assert.Equal("RESERVED", reserved.Status);
            Assert.Null(reserved.VisitId);
            Assert.Null(reserved.QueueNumber);

            var charge = await Db.VisitCharges.AsNoTracking()
                .SingleAsync(c => c.VisitId == result.VisitId && c.ChargeType == VisitChargeTypes.Examination);
            Assert.Equal(VisitChargeStatuses.Active, charge.Status);
            Assert.Equal("REQUIRED", charge.PaymentRequirement);
            Assert.Equal(200_000m, charge.UnitPrice);

            var journey = await GetJourneyAsync(result.VisitId);
            Assert.Equal(VisitJourneySteps.ExamPaymentPending, journey.CurrentStep);
            Assert.Equal(VisitJourneyDestinationTypes.Reception, journey.NextAction!.DestinationType);
            Assert.Contains("200.000 VNĐ", journey.NextAction.Instruction, StringComparison.Ordinal);
        }
        finally
        {
            await CleanupAsync(seed);
        }
    }

    [Fact]
    public async Task CheckIn_UnpaidThenCashPayment_EnqueuesWaitingWithNumberAndJourneyShowsWaitingConsultation()
    {
        if (!await CanConnectAsync())
        {
            return;
        }

        var seed = await SeedAppointmentAsync(withReservedQueue: true);
        try
        {
            var checkIn = await CheckInAsync(seed.AppointmentCode);
            var chargeId = await GetExaminationChargeIdAsync(checkIn.VisitId);

            using var scope = Factory.Services.CreateScope();
            var cashService = scope.ServiceProvider.GetRequiredService<ICollectCashPaymentService>();
            var cash = await cashService.CollectAsync(
                5,
                checkIn.VisitId.ToString(),
                new CollectCashPaymentRequestDto(
                    VisitChargeId: chargeId,
                    IdempotencyKey: $"exam-fee-cash-{Guid.NewGuid():N}"));

            Assert.Equal(PaymentStatuses.Paid, cash.Status);

            Db.ChangeTracker.Clear();
            var visit = await Db.Visits.AsNoTracking().SingleAsync(v => v.Id == checkIn.VisitId);
            Assert.Equal("WAITING", visit.Status);

            var queue = await Db.QueueEntries.AsNoTracking()
                .SingleAsync(q => q.VisitId == checkIn.VisitId && q.QueueType == "EXAMINATION");
            Assert.Equal("WAITING", queue.Status);
            Assert.NotNull(queue.QueueNumber);
            Assert.Equal("PRESENT", queue.PresenceStatus);

            var journey = await GetJourneyAsync(checkIn.VisitId);
            Assert.Equal(VisitJourneySteps.WaitingConsultation, journey.CurrentStep);
            Assert.NotNull(journey.QueuePosition);
            Assert.NotNull(journey.QueuePosition!.TicketNo);

            var audit = await Db.AuditLogs.AsNoTracking()
                .SingleAsync(a => a.Action == "EXAM_QUEUE_ENQUEUED" && a.EntityId == queue.Id.ToString());
            Assert.NotNull(audit.ChangeData);

            // Idempotent replay của thanh toán không tạo thêm entry/STT.
            var replay = await cashService.CollectAsync(
                5,
                checkIn.VisitId.ToString(),
                new CollectCashPaymentRequestDto(
                    VisitChargeId: chargeId,
                    IdempotencyKey: cash.IdempotencyKey));
            Assert.True(replay.IsIdempotentReplay);
            Db.ChangeTracker.Clear();
            Assert.Equal(1, await Db.QueueEntries.CountAsync(q =>
                q.VisitId == checkIn.VisitId && q.QueueType == "EXAMINATION"));
        }
        finally
        {
            await CleanupAsync(seed);
        }
    }

    [Fact]
    public async Task CheckIn_UnpaidThenQrWebhookPaid_EnqueuesWaitingWithNumber()
    {
        if (!await CanConnectAsync())
        {
            return;
        }

        var seed = await SeedAppointmentAsync(withReservedQueue: false);
        try
        {
            var checkIn = await CheckInAsync(seed.AppointmentCode);
            var chargeId = await GetExaminationChargeIdAsync(checkIn.VisitId);

            Db.ChangeTracker.Clear();
            var nowLocal = VietnamNow();
            var payment = Payment.CreateForCharge(
                checkIn.VisitId,
                chargeId,
                200_000m,
                nowLocal,
                PaymentStatuses.Pending);
            Db.Payments.Add(payment);
            await Db.SaveChangesAsync();
            payment.PaymentCode = $"MF{payment.Id}";
            await Db.SaveChangesAsync();

            using var scope = Factory.Services.CreateScope();
            var webhook = scope.ServiceProvider.GetRequiredService<ISePayWebhookService>();
            var result = await webhook.HandleAsync(new SePayWebhookRequest
            {
                Id = Math.Abs(Guid.NewGuid().GetHashCode()),
                Gateway = "Vietcombank",
                TransactionDate = nowLocal.ToString("yyyy-MM-dd HH:mm:ss"),
                Code = payment.PaymentCode,
                TransferType = "in",
                TransferAmount = 200_000m,
                Accumulated = 200_000m,
                ReferenceCode = $"FT-{Guid.NewGuid():N}"[..20],
            });

            Assert.Equal(PaymentGatewayOutcomes.Paid, result.Outcome);

            Db.ChangeTracker.Clear();
            var visit = await Db.Visits.AsNoTracking().SingleAsync(v => v.Id == checkIn.VisitId);
            Assert.Equal("WAITING", visit.Status);
            var queue = await Db.QueueEntries.AsNoTracking()
                .SingleAsync(q => q.VisitId == checkIn.VisitId && q.QueueType == "EXAMINATION");
            Assert.Equal("WAITING", queue.Status);
            Assert.NotNull(queue.QueueNumber);

            var journey = await GetJourneyAsync(checkIn.VisitId);
            Assert.Equal(VisitJourneySteps.WaitingConsultation, journey.CurrentStep);
        }
        finally
        {
            await CleanupAsync(seed);
        }
    }

    [Fact]
    public async Task CheckIn_WaivedExamFee_EnqueuesImmediatelyAndJourneyWaitsForConsultation()
    {
        if (!await CanConnectAsync())
        {
            return;
        }

        var seed = await SeedAppointmentAsync(withReservedQueue: false, quotedPriceAmount: 0m);
        try
        {
            var result = await CheckInAsync(seed.AppointmentCode);

            Assert.Equal("WAITING", result.VisitStatus);
            Assert.True(result.IsExaminationFeePaid);
            Assert.NotNull(result.QueueNumber);
            Assert.Equal(0m, result.ExaminationFee!.OutstandingAmount);

            var journey = await GetJourneyAsync(result.VisitId);
            Assert.Equal(VisitJourneySteps.WaitingConsultation, journey.CurrentStep);
        }
        finally
        {
            await CleanupAsync(seed);
        }
    }

    [Fact]
    public async Task PrepaidExamFee_AutoEnrollerActivatesWaitingQueueIdempotently()
    {
        if (!await CanConnectAsync())
        {
            return;
        }

        var seed = await SeedAppointmentAsync(withReservedQueue: true);
        try
        {
            // Mô phỏng lượt khám đã check-in và đã trả trước phí khám trước khi vào hàng đợi.
            var result = await CheckInAsync(seed.AppointmentCode);
            var chargeId = await GetExaminationChargeIdAsync(result.VisitId);

            Db.ChangeTracker.Clear();
            var nowLocal = VietnamNow();
            var paid = Payment.CreateForCharge(
                result.VisitId,
                chargeId,
                200_000m,
                nowLocal,
                PaymentStatuses.Paid);
            paid.PaidAt = nowLocal;
            Db.Payments.Add(paid);
            await Db.SaveChangesAsync();

            using var scope = Factory.Services.CreateScope();
            var enroller = scope.ServiceProvider.GetRequiredService<IExaminationQueueAutoEnroller>();
            var first = await enroller.ProcessPostPaymentAsync(paid.Id);
            Assert.NotNull(first);
            Assert.True(first!.Enqueued);
            Assert.Equal(ExaminationQueueAutoEnroller.OutcomeEnqueued, first.OutcomeCode);

            var second = await enroller.ProcessPostPaymentAsync(paid.Id);
            Assert.NotNull(second);
            Assert.False(second!.Enqueued);
            Assert.Equal(ExaminationQueueAutoEnroller.OutcomeAlreadyEnqueued, second.OutcomeCode);

            Db.ChangeTracker.Clear();
            var visit = await Db.Visits.AsNoTracking().SingleAsync(v => v.Id == result.VisitId);
            Assert.Equal("WAITING", visit.Status);
            Assert.Equal(1, await Db.QueueEntries.CountAsync(q =>
                q.VisitId == result.VisitId && q.QueueType == "EXAMINATION"));

            var journey = await GetJourneyAsync(result.VisitId);
            Assert.Equal(VisitJourneySteps.WaitingConsultation, journey.CurrentStep);
        }
        finally
        {
            await CleanupAsync(seed);
        }
    }

    private async Task<bool> CanConnectAsync()
    {
        using var scope = Factory.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<MedFlowDbContext>();
        try
        {
            return await db.Database.CanConnectAsync();
        }
        catch
        {
            return false;
        }
    }

    private async Task<CheckInScheduledPatientResponseDto> CheckInAsync(string appointmentCode)
    {
        using var scope = Factory.Services.CreateScope();
        var service = scope.ServiceProvider.GetRequiredService<ICheckInScheduledPatientService>();
        return await service.CheckInScheduledPatientAsync(
            5,
            appointmentCode,
            new CheckInScheduledPatientRequest(IsIdentityVerified: true));
    }

    private async Task<long> GetExaminationChargeIdAsync(long visitId)
    {
        Db.ChangeTracker.Clear();
        return await Db.VisitCharges.AsNoTracking()
            .Where(c => c.VisitId == visitId && c.ChargeType == VisitChargeTypes.Examination)
            .Select(c => c.Id)
            .SingleAsync();
    }

    private async Task<VisitJourneyDto> GetJourneyAsync(long visitId)
    {
        Db.ChangeTracker.Clear();
        var visit = await Db.Visits.AsNoTracking().SingleAsync(v => v.Id == visitId);
        using var scope = Factory.Services.CreateScope();
        var journeyService = scope.ServiceProvider.GetRequiredService<IVisitJourneyService>();
        var journey = await journeyService.GetJourneyAsync(visit);
        Assert.NotNull(journey);
        return journey!;
    }

    private static DateTime VietnamNow() => PinnedLocal;

    [Fact]
    public async Task AssignDoctor_UnpaidExamFee_KeepsReservedThenPaymentIssuesNumber()
    {
        if (!await CanConnectAsync())
        {
            return;
        }

        var seed = await SeedAppointmentAsync(withReservedQueue: true);
        try
        {
            var checkIn = await CheckInAsync(seed.AppointmentCode);

            using var scope = Factory.Services.CreateScope();
            var assignService = scope.ServiceProvider.GetRequiredService<IVisitDoctorAssignmentService>();
            var assigned = await assignService.AssignDoctorAsync(
                5,
                checkIn.VisitId.ToString(),
                new AssignDoctorToVisitRequest(DoctorId: 1));

            Assert.Equal("CHECKED_IN", assigned.VisitStatus);
            Assert.False(assigned.IsExaminationFeePaid);
            Assert.Equal(ExaminationQueueService.UnpaidExaminationFeeReason, assigned.ExaminationFeeReason);
            Assert.Equal("RESERVED", assigned.QueueStatus);
            Assert.Null(assigned.QueueNumber);

            Db.ChangeTracker.Clear();
            var reserved = await Db.QueueEntries.AsNoTracking()
                .SingleAsync(q => q.VisitId == checkIn.VisitId && q.QueueType == "EXAMINATION");
            Assert.Equal("RESERVED", reserved.Status);
            Assert.Null(reserved.QueueNumber);

            var chargeId = await GetExaminationChargeIdAsync(checkIn.VisitId);
            var cashService = scope.ServiceProvider.GetRequiredService<ICollectCashPaymentService>();
            var cash = await cashService.CollectAsync(
                5,
                checkIn.VisitId.ToString(),
                new CollectCashPaymentRequestDto(
                    VisitChargeId: chargeId,
                    IdempotencyKey: $"assign-fee-cash-{Guid.NewGuid():N}"));
            Assert.Equal(PaymentStatuses.Paid, cash.Status);

            Db.ChangeTracker.Clear();
            var visit = await Db.Visits.AsNoTracking().SingleAsync(v => v.Id == checkIn.VisitId);
            Assert.Equal("WAITING", visit.Status);
            var waiting = await Db.QueueEntries.AsNoTracking()
                .SingleAsync(q => q.VisitId == checkIn.VisitId && q.QueueType == "EXAMINATION");
            Assert.Equal("WAITING", waiting.Status);
            Assert.NotNull(waiting.QueueNumber);
        }
        finally
        {
            await CleanupAsync(seed);
        }
    }

    [Fact]
    public async Task RoomAssign_AfterDoctorAssign_UnpaidExamFee_StaysReservedUntilPayment()
    {
        if (!await CanConnectAsync())
        {
            return;
        }

        var seed = await SeedAppointmentAsync(withReservedQueue: true);
        var room = await Db.HospitalRooms.SingleAsync(r => r.Id == 1);
        var originalCapacity = room.Capacity;
        room.Capacity = Math.Max(originalCapacity ?? 0, 100);
        await Db.SaveChangesAsync();
        Db.ChangeTracker.Clear();
        try
        {
            var checkIn = await CheckInAsync(seed.AppointmentCode);

            using var scope = Factory.Services.CreateScope();
            var assignService = scope.ServiceProvider.GetRequiredService<IVisitDoctorAssignmentService>();
            var doctorAssigned = await assignService.AssignDoctorAsync(
                5,
                checkIn.VisitId.ToString(),
                new AssignDoctorToVisitRequest(DoctorId: 1));
            Assert.False(doctorAssigned.IsExaminationFeePaid);
            Assert.Equal("RESERVED", doctorAssigned.QueueStatus);

            var roomService = scope.ServiceProvider.GetRequiredService<IVisitRoomAssignmentService>();
            var roomAssigned = await roomService.AssignExaminationRoomAsync(
                5,
                checkIn.VisitId,
                new AssignExaminationRoomRequest(ExaminationRoomId: 1));

            Assert.Equal("CHECKED_IN", roomAssigned.VisitStatus);
            Assert.Equal("RESERVED", roomAssigned.QueueStatus);
            Assert.Null(roomAssigned.QueueNumber);

            Db.ChangeTracker.Clear();
            var reserved = await Db.QueueEntries.AsNoTracking()
                .SingleAsync(q => q.VisitId == checkIn.VisitId && q.QueueType == "EXAMINATION");
            Assert.Equal("RESERVED", reserved.Status);
            Assert.Null(reserved.QueueNumber);

            var chargeId = await GetExaminationChargeIdAsync(checkIn.VisitId);
            var cashService = scope.ServiceProvider.GetRequiredService<ICollectCashPaymentService>();
            var cash = await cashService.CollectAsync(
                5,
                checkIn.VisitId.ToString(),
                new CollectCashPaymentRequestDto(
                    VisitChargeId: chargeId,
                    IdempotencyKey: $"roomassign-fee-cash-{Guid.NewGuid():N}"));
            Assert.Equal(PaymentStatuses.Paid, cash.Status);

            Db.ChangeTracker.Clear();
            var visit = await Db.Visits.AsNoTracking().SingleAsync(v => v.Id == checkIn.VisitId);
            Assert.Equal("WAITING", visit.Status);
            var waiting = await Db.QueueEntries.AsNoTracking()
                .SingleAsync(q => q.VisitId == checkIn.VisitId && q.QueueType == "EXAMINATION");
            Assert.Equal("WAITING", waiting.Status);
            Assert.NotNull(waiting.QueueNumber);
        }
        finally
        {
            await CleanupAsync(seed);
            Db.ChangeTracker.Clear();
            var restoreRoom = await Db.HospitalRooms.SingleAsync(r => r.Id == 1);
            restoreRoom.Capacity = originalCapacity;
            await Db.SaveChangesAsync();
        }
    }

    [Fact]
    public async Task AssignDoctor_UnroutedWalkInWhenTargetServicePointAlreadyHasSameQueueNumber_DoesNotCollide()
    {
        if (!await CanConnectAsync())
        {
            return;
        }

        var today = DateOnly.FromDateTime(PinnedLocal);
        var suffix = Guid.NewGuid().ToString("N")[..8].ToUpperInvariant();

        var existingPatient = new Patient
        {
            PatientCode = $"EXG1-{suffix}",
            FullName = $"Existing SP1 {suffix}",
            DateOfBirth = new DateOnly(1990, 1, 1),
            Gender = "MALE",
            Status = "ACTIVE",
        };
        var walkInPatient = new Patient
        {
            PatientCode = $"EXG2-{suffix}",
            FullName = $"WalkIn Unrouted {suffix}",
            DateOfBirth = new DateOnly(1992, 2, 2),
            Gender = "FEMALE",
            Status = "ACTIVE",
        };
        Db.Patients.AddRange(existingPatient, walkInPatient);
        await Db.SaveChangesAsync();

        var existingVisit = new Visit
        {
            VisitCode = $"VIS-EXG1-{suffix}",
            PatientId = existingPatient.Id,
            AssignedDoctorId = 1,
            ExaminationRoomId = 1,
            CheckedInByStaffId = 3,
            Status = "COMPLETED",
            CheckedInAt = PinnedLocal.AddMinutes(-30),
            CompletedAt = PinnedLocal.AddMinutes(-10),
        };
        var walkInVisit = new Visit
        {
            VisitCode = $"VIS-EXG2-{suffix}",
            PatientId = walkInPatient.Id,
            AssignedDoctorId = null,
            ExaminationRoomId = null,
            CheckedInByStaffId = 3,
            Status = "CHECKED_IN",
            CheckedInAt = PinnedLocal,
            ConfirmedPriceAmount = 200_000m,
            ConfirmedPriceSource = "SERVICE_DEFAULT",
            ConfirmedPriceVersion = "SVC:1",
            ConfirmedPriceAt = PinnedLocal,
        };
        Db.Visits.AddRange(existingVisit, walkInVisit);
        await Db.SaveChangesAsync();

        var existingMaxAtSp1 = await Db.QueueEntries.AsNoTracking()
            .Where(q => q.ServicePointId == 1 && q.QueueDate == today)
            .Select(q => q.QueueNumber)
            .MaxAsync() ?? 0;
        var sharedNumber = existingMaxAtSp1 + 1;

        var existingSp1Queue = new QueueEntry
        {
            VisitId = existingVisit.Id,
            ServicePointId = 1,
            CurrentServicePointId = 1,
            QueueDate = today,
            QueueNumber = sharedNumber,
            QueueType = "EXAMINATION",
            Status = "COMPLETED",
            PresenceStatus = "PRESENT",
            ArrivedAt = PinnedLocal.AddMinutes(-30),
            ManualPriority = "NORMAL",
            StateVersion = 1,
        };
        var unroutedWalkInQueue = new QueueEntry
        {
            VisitId = walkInVisit.Id,
            ServicePointId = null,
            CurrentServicePointId = null,
            QueueDate = today,
            QueueNumber = sharedNumber,
            QueueType = "EXAMINATION",
            Status = "WAITING",
            PresenceStatus = "PRESENT",
            ArrivedAt = PinnedLocal,
            ManualPriority = "NORMAL",
            StateVersion = 1,
        };
        Db.QueueEntries.AddRange(existingSp1Queue, unroutedWalkInQueue);
        Db.VisitCharges.Add(new VisitCharge
        {
            VisitId = walkInVisit.Id,
            ServiceId = 1,
            UnitPrice = 200_000m,
            PaymentRequirement = "REQUIRED",
            ChargeType = VisitChargeTypes.Examination,
            Status = VisitChargeStatuses.Active,
            CreatedAt = PinnedLocal,
            PriceSource = "SERVICE_DEFAULT",
            PriceVersion = "SVC:1",
            PriceConfirmedAt = PinnedLocal,
        });
        await Db.SaveChangesAsync();

        try
        {
            using var scope = Factory.Services.CreateScope();
            var assignService = scope.ServiceProvider.GetRequiredService<IVisitDoctorAssignmentService>();
            var assigned = await assignService.AssignDoctorAsync(
                5,
                walkInVisit.VisitCode!,
                new AssignDoctorToVisitRequest(DoctorId: 1));

            Assert.Equal(1L, assigned.AssignedDoctorId);
            Assert.Equal("RESERVED", assigned.QueueStatus);
            Assert.Null(assigned.QueueNumber);

            Db.ChangeTracker.Clear();
            var updatedQueue = await Db.QueueEntries.AsNoTracking().SingleAsync(q => q.Id == unroutedWalkInQueue.Id);
            Assert.Equal(1L, updatedQueue.ServicePointId);
            Assert.Equal("RESERVED", updatedQueue.Status);
            Assert.Null(updatedQueue.QueueNumber);
        }
        finally
        {
            Db.ChangeTracker.Clear();
            var vIds = new[] { existingVisit.Id, walkInVisit.Id };
            var qIds = new[] { existingSp1Queue.Id, unroutedWalkInQueue.Id };
            await Db.AuditLogs.Where(a => a.EntityId != null &&
                (a.EntityId == walkInVisit.Id.ToString() || a.EntityId == existingVisit.Id.ToString()))
                .ExecuteDeleteAsync();
            await Db.VisitCharges.Where(c => c.VisitId.HasValue && vIds.Contains(c.VisitId.Value)).ExecuteDeleteAsync();
            await Db.QueueEntries.Where(q => qIds.Contains(q.Id)).ExecuteDeleteAsync();
            await Db.Visits.Where(v => vIds.Contains(v.Id)).ExecuteDeleteAsync();
            await Db.Patients.Where(p => p.Id == existingPatient.Id || p.Id == walkInPatient.Id).ExecuteDeleteAsync();
        }
    }

    /// <summary>
    /// Regression for the reception routing bug: a walk-in whose initial point is the origin
    /// room's point must have BOTH <c>service_point_id</c> and <c>current_service_point_id</c>
    /// retargeted to the doctor's point on assignment. Before the fix only
    /// <c>service_point_id</c> (or only <c>current_service_point_id</c>) moved, so the doctor
    /// workbench waiting column never showed the patient. Mirrors live entry 10157.
    /// </summary>
    [Fact]
    public async Task AssignDoctor_WalkInRoutedToOriginPoint_MovesBothServicePointColumnsToDoctorPoint()
    {
        if (!await CanConnectAsync())
        {
            return;
        }

        var today = DateOnly.FromDateTime(PinnedLocal);
        var suffix = Guid.NewGuid().ToString("N")[..8].ToUpperInvariant();

        var patient = new Patient
        {
            PatientCode = $"SPS-{suffix}",
            FullName = $"WalkIn ServicePoint Sync {suffix}",
            DateOfBirth = new DateOnly(1988, 3, 12),
            Gender = "MALE",
            Status = "ACTIVE",
        };
        Db.Patients.Add(patient);
        await Db.SaveChangesAsync();

        var visit = new Visit
        {
            VisitCode = $"VIS-SPS-{suffix}",
            PatientId = patient.Id,
            AssignedDoctorId = null,
            ExaminationRoomId = null,
            CheckedInByStaffId = 3,
            Status = "CHECKED_IN",
            CheckedInAt = PinnedLocal,
            ConfirmedPriceAmount = 200_000m,
            ConfirmedPriceSource = "SERVICE_DEFAULT",
            ConfirmedPriceVersion = "SVC:1",
            ConfirmedPriceAt = PinnedLocal,
        };
        Db.Visits.Add(visit);
        await Db.SaveChangesAsync();

        // Initial walk-in state: reception desk created the entry at the origin point of
        // room RM-001 (point 1) before any doctor was chosen — mirrors the live row whose
        // service_point_id was already concrete when the receptionist assigned the doctor.
        var originPointId = 1L;
        var queue = new QueueEntry
        {
            VisitId = visit.Id,
            ServicePointId = originPointId,
            CurrentServicePointId = originPointId,
            QueueDate = today,
            QueueNumber = 900 + (int)(Math.Abs(suffix.GetHashCode()) % 90),
            QueueType = "EXAMINATION",
            Status = "WAITING",
            PresenceStatus = "PRESENT",
            ArrivedAt = PinnedLocal,
            ManualPriority = "NORMAL",
            StateVersion = 1,
        };
        Db.QueueEntries.Add(queue);

        // Prepaid examination fee so assignment mints a callable WAITING ticket instead of RESERVED.
        Db.VisitCharges.Add(new VisitCharge
        {
            VisitId = visit.Id,
            ServiceId = 1,
            UnitPrice = 200_000m,
            PaymentRequirement = "REQUIRED",
            ChargeType = VisitChargeTypes.Examination,
            Status = VisitChargeStatuses.Active,
            CreatedAt = PinnedLocal,
            PriceSource = "SERVICE_DEFAULT",
            PriceVersion = "SVC:1",
            PriceConfirmedAt = PinnedLocal,
        });
        await Db.SaveChangesAsync();

        var payment = Payment.CreateForCharge(
            visit.Id,
            await Db.VisitCharges.AsNoTracking()
                .Where(c => c.VisitId == visit.Id && c.ChargeType == VisitChargeTypes.Examination)
                .Select(c => c.Id)
                .SingleAsync(),
            200_000m,
            PinnedLocal,
            PaymentStatuses.Paid);
        payment.PaidAt = PinnedLocal;
        Db.Payments.Add(payment);
        await Db.SaveChangesAsync();

        try
        {
            using var scope = Factory.Services.CreateScope();
            var assignService = scope.ServiceProvider.GetRequiredService<IVisitDoctorAssignmentService>();
            var assigned = await assignService.AssignDoctorAsync(
                5,
                visit.VisitCode!,
                new AssignDoctorToVisitRequest(DoctorId: 1));

            Assert.Equal(1L, assigned.AssignedDoctorId);
            Assert.Equal("WAITING", assigned.QueueStatus);

            Db.ChangeTracker.Clear();
            var updated = await Db.QueueEntries.AsNoTracking().SingleAsync(q => q.Id == queue.Id);

            // DOC-001's serving point is queue_service_points id 1 (room 1, doctor 1) — the same
            // point the walk-in already occupied, so both columns must stay consistent there.
            Assert.Equal(1L, updated.ServicePointId);
            Assert.Equal(1L, updated.CurrentServicePointId);
            Assert.Equal(updated.ServicePointId, updated.CurrentServicePointId);
            Assert.Equal("WAITING", updated.Status);
            Assert.NotNull(updated.QueueNumber);

            // Reassigning to DOC-003 (same GI department) must move BOTH columns to DOC-003's
            // resolved serving point — this is the exact divergence the bug produced.
            var doc003PointId = await Db.QueueServicePoints.AsNoTracking()
                .Where(sp => sp.DoctorId == 3 && sp.IsActive != false)
                .Select(sp => (long?)sp.Id)
                .FirstOrDefaultAsync();

            using var scope2 = Factory.Services.CreateScope();
            var reassignService = scope2.ServiceProvider.GetRequiredService<IVisitDoctorAssignmentService>();
            var reassigned = await reassignService.AssignDoctorAsync(
                5,
                visit.VisitCode!,
                new AssignDoctorToVisitRequest(DoctorId: 3, Reason: "Đổi bác sĩ điều phối"));

            Assert.Equal(3L, reassigned.AssignedDoctorId);

            Db.ChangeTracker.Clear();
            var afterReassign = await Db.QueueEntries.AsNoTracking().SingleAsync(q => q.Id == queue.Id);
            Assert.Equal(afterReassign.ServicePointId, afterReassign.CurrentServicePointId);
            if (doc003PointId.HasValue)
            {
                Assert.Equal(doc003PointId.Value, afterReassign.CurrentServicePointId);
                Assert.Equal(doc003PointId.Value, afterReassign.ServicePointId);
            }
        }
        finally
        {
            Db.ChangeTracker.Clear();
            var paymentIds = await Db.Payments.AsNoTracking()
                .Where(p => p.VisitId == visit.Id)
                .Select(p => p.Id)
                .ToListAsync();
            await Db.PaymentAllocations.Where(a => a.VisitId == visit.Id).ExecuteDeleteAsync();
            if (paymentIds.Count > 0)
            {
                await Db.PaymentGatewayEvents.Where(e => e.PaymentId.HasValue && paymentIds.Contains(e.PaymentId.Value))
                    .ExecuteDeleteAsync();
            }

            await Db.Payments.Where(p => p.VisitId == visit.Id).ExecuteDeleteAsync();
            await Db.AuditLogs.Where(a => a.EntityId == visit.Id.ToString()).ExecuteDeleteAsync();
            await Db.VisitCharges.Where(c => c.VisitId == visit.Id).ExecuteDeleteAsync();
            await Db.QueueEntries.Where(q => q.Id == queue.Id).ExecuteDeleteAsync();
            await Db.Visits.Where(v => v.Id == visit.Id).ExecuteDeleteAsync();
            await Db.Patients.Where(p => p.Id == patient.Id).ExecuteDeleteAsync();
        }
    }

    private async Task<Seed> SeedAppointmentAsync(
        bool withReservedQueue,
        decimal? quotedPriceAmount = null)
    {
        var suffix = Guid.NewGuid().ToString("N")[..8].ToUpperInvariant();
        var appointmentCode = $"APT-EXAMFEE-{suffix}";

        var patient = new Patient
        {
            PatientCode = $"EXF-{suffix}",
            FullName = $"Bệnh nhân phí khám {suffix}",
            DateOfBirth = new DateOnly(1991, 5, 6),
            Gender = "FEMALE",
            Status = "ACTIVE",
        };
        Db.Patients.Add(patient);
        await Db.SaveChangesAsync();

        var nowLocal = VietnamNow();
        var today = DateOnly.FromDateTime(nowLocal);
        var slotStart = today.ToDateTime(new TimeOnly(nowLocal.Hour, 0)).AddMinutes(10);
        var slot = new ExaminationSlot
        {
            ServiceId = 1,
            DoctorId = 1,
            RoomId = 1,
            StartsAt = slotStart,
            EndsAt = slotStart.AddMinutes(30),
            Capacity = 5,
            Status = "OPEN",
        };
        Db.ExaminationSlots.Add(slot);
        await Db.SaveChangesAsync();

        var appointment = new Appointment
        {
            AppointmentCode = appointmentCode,
            PatientId = patient.Id,
            SlotId = slot.Id,
            BookingChannel = "RECEPTION",
            ReasonForVisit = "Kiểm tra phí khám trước khi vào hàng đợi",
            Status = "BOOKED",
            BookedByUserId = 5,
            BookedAt = nowLocal.AddDays(-1),
            QuotedPriceAmount = quotedPriceAmount,
        };
        Db.Appointments.Add(appointment);
        await Db.SaveChangesAsync();

        long queueEntryId = 0;
        if (withReservedQueue)
        {
            var pointId = await Db.QueueServicePoints.AsNoTracking()
                .Where(p => p.RoomId == 1)
                .Select(p => (long?)p.Id)
                .FirstOrDefaultAsync();
            var reserved = new QueueEntry
            {
                AppointmentId = appointment.Id,
                ServicePointId = pointId,
                CurrentServicePointId = pointId,
                QueueDate = today,
                QueueNumber = null,
                QueueType = "EXAMINATION",
                Status = "RESERVED",
                ScheduledAt = slotStart,
                PresenceStatus = "NOT_ARRIVED",
                ManualPriority = "NORMAL",
                StateVersion = 1,
            };
            Db.QueueEntries.Add(reserved);
            await Db.SaveChangesAsync();
            queueEntryId = reserved.Id;
        }

        return new Seed(patient.Id, slot.Id, appointment.Id, appointmentCode, queueEntryId);
    }

    private async Task CleanupAsync(Seed seed)
    {
        Db.ChangeTracker.Clear();

        var visitIds = await Db.Visits.AsNoTracking()
            .Where(v => v.AppointmentId == seed.AppointmentId || v.PatientId == seed.PatientId)
            .Select(v => v.Id)
            .ToListAsync();
        var queueIds = await Db.QueueEntries.AsNoTracking()
            .Where(q => q.AppointmentId == seed.AppointmentId ||
                        (q.VisitId.HasValue && visitIds.Contains(q.VisitId.Value)))
            .Select(q => q.Id)
            .ToListAsync();
        var paymentIds = await Db.Payments.AsNoTracking()
            .Where(p => p.VisitId.HasValue && visitIds.Contains(p.VisitId.Value))
            .Select(p => p.Id)
            .ToListAsync();

        if (queueIds.Count > 0)
        {
            await Db.PaymentEnrollmentIntents.Where(i => i.QueueEntryId.HasValue && queueIds.Contains(i.QueueEntryId.Value))
                .ExecuteDeleteAsync();
            await Db.ClinicalSessionRecoveryRequests.Where(r => queueIds.Contains(r.QueueEntryId))
                .ExecuteDeleteAsync();
        }

        await Db.PaymentAllocations.Where(a => visitIds.Contains(a.VisitId)).ExecuteDeleteAsync();
        if (paymentIds.Count > 0)
        {
            await Db.PaymentGatewayEvents.Where(e => e.PaymentId.HasValue && paymentIds.Contains(e.PaymentId.Value))
                .ExecuteDeleteAsync();
        }

        await Db.PaymentExceptions.Where(e => e.VisitId.HasValue && visitIds.Contains(e.VisitId.Value))
            .ExecuteDeleteAsync();
        await Db.Payments.Where(p => p.VisitId.HasValue && visitIds.Contains(p.VisitId.Value))
            .ExecuteDeleteAsync();
        await Db.VisitCharges.Where(c => c.VisitId.HasValue && visitIds.Contains(c.VisitId.Value))
            .ExecuteDeleteAsync();
        await Db.QueueEntries.Where(q => q.AppointmentId == seed.AppointmentId ||
                                         (q.VisitId.HasValue && visitIds.Contains(q.VisitId.Value)))
            .ExecuteDeleteAsync();

        var entityIds = visitIds.Select(id => id.ToString())
            .Concat(queueIds.Select(id => id.ToString()))
            .Concat(paymentIds.Select(id => id.ToString()))
            .ToList();
        if (entityIds.Count > 0)
        {
            await Db.AuditLogs.Where(a => a.EntityId != null && entityIds.Contains(a.EntityId))
                .ExecuteDeleteAsync();
        }

        await Db.Visits.Where(v => v.AppointmentId == seed.AppointmentId || v.PatientId == seed.PatientId)
            .ExecuteDeleteAsync();
        await Db.Appointments.Where(a => a.Id == seed.AppointmentId).ExecuteDeleteAsync();
        await Db.ExaminationSlots.Where(s => s.Id == seed.SlotId).ExecuteDeleteAsync();
        await Db.Patients.Where(p => p.Id == seed.PatientId).ExecuteDeleteAsync();
    }

    private sealed record Seed(
        long PatientId,
        long SlotId,
        long AppointmentId,
        string AppointmentCode,
        long QueueEntryId);
}
