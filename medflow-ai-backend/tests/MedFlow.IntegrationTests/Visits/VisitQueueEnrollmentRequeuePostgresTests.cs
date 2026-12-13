using MedFlow.Application.Common.Time;
using MedFlow.Application.DTOs.Visits;
using MedFlow.Application.Interfaces.Services;
using MedFlow.Application.Services.Payments;
using MedFlow.Domain.Constants;
using MedFlow.Domain.Entities;
using MedFlow.Domain.Enums;
using MedFlow.Domain.Exceptions;
using MedFlow.IntegrationTests.Auth;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;

namespace MedFlow.IntegrationTests.Visits;

[CollectionDefinition("VisitQueueEnrollmentRequeueSerial", DisableParallelization = true)]
public sealed class VisitQueueEnrollmentRequeueSerialCollection
{
}

/// <summary>
/// Đợt 2: xếp lại lượt khám lần đầu (#1002, target EXAMINATION) và vé thuốc cho visit COMPLETED (#1008).
/// Chạy SERIAL trên PostgreSQL; mỗi test dựng bệnh viện riêng và dọn sạch trong <c>finally</c>.
/// </summary>
[Collection("VisitQueueEnrollmentRequeueSerial")]
public sealed class VisitQueueEnrollmentRequeuePostgresTests : AuthTestBase
{
    public VisitQueueEnrollmentRequeuePostgresTests(TestWebAppFactory factory)
        : base(factory)
    {
    }

    private DateTime NowLocal => HospitalClock.GetNow(TimeProvider.System);

    private DateOnly TodayLocal => DateOnly.FromDateTime(NowLocal);

    [Fact]
    public async Task EnrollExamination_ClosedYesterday_IssuesNewTicketKeepsChargeAndVisitStatus()
    {
        var fx = await CreateFixtureAsync();
        try
        {
            var visit = await AddVisitAsync(fx, "CHECKED_IN", checkedInAt: NowLocal.AddDays(-1));
            var examCharge = await AddChargeAsync(fx, visit.Id, VisitChargeTypes.Examination, 200_000m, diagnosticOrderId: null);
            await AddPaidPaymentAsync(visit.Id, examCharge.Id, 200_000m);
            var oldTicket = await AddQueueEntryAsync(visit.Id, "EXAMINATION", "DEFERRED", TodayLocal.AddDays(-1), 7, prescriptionId: null);
            Db.ChangeTracker.Clear();

            var chargeCountBefore = await Db.VisitCharges.AsNoTracking().CountAsync(c => c.VisitId == visit.Id);
            var ticket = await EnrollAsync(
                fx.ReceptionUserId,
                visit.VisitCode!,
                new CreateVisitQueueEnrollmentRequestDto("EXAMINATION", IdempotencyKey: $"reexam-{fx.Tag}"));

            Assert.Equal("EXAMINATION", ticket.QueueType);
            Assert.Equal("WAITING", ticket.Status);
            Assert.True(ticket.QueueNumber > 0);
            Assert.False(ticket.IsClosed);
            Assert.True(ticket.IsToday);
            Assert.False(ticket.IsIdempotentReplay);

            Db.ChangeTracker.Clear();
            var newEntry = await Db.QueueEntries.AsNoTracking().SingleAsync(q => q.Id == ticket.QueueEntryId);
            Assert.Equal(visit.Id, newEntry.VisitId);
            Assert.Equal("EXAMINATION", newEntry.QueueType);
            Assert.Equal(TodayLocal, newEntry.QueueDate);
            Assert.NotEqual(oldTicket.Id, newEntry.Id);

            var oldAfter = await Db.QueueEntries.AsNoTracking().SingleAsync(q => q.Id == oldTicket.Id);
            Assert.Equal("DEFERRED", oldAfter.Status);

            var visitAfter = await Db.Visits.AsNoTracking().SingleAsync(v => v.Id == visit.Id);
            Assert.Equal("CHECKED_IN", visitAfter.Status);
            Assert.Equal(
                chargeCountBefore,
                await Db.VisitCharges.AsNoTracking().CountAsync(c => c.VisitId == visit.Id));

            // Replay cùng idempotency key -> cùng vé, không tạo thêm.
            var replay = await EnrollAsync(
                fx.ReceptionUserId,
                visit.VisitCode!,
                new CreateVisitQueueEnrollmentRequestDto("EXAMINATION", IdempotencyKey: $"reexam-{fx.Tag}"));
            Assert.Equal(ticket.QueueEntryId, replay.QueueEntryId);
            Assert.True(replay.IsIdempotentReplay);

            // Đã có vé khám active hôm nay -> 409 [ACTIVE_QUEUE_EXISTS].
            var conflict = await Assert.ThrowsAsync<ConflictException>(() => EnrollAsync(
                fx.ReceptionUserId,
                visit.VisitCode!,
                new CreateVisitQueueEnrollmentRequestDto("EXAMINATION")));
            Assert.Contains("[ACTIVE_QUEUE_EXISTS]", conflict.Message, StringComparison.Ordinal);
        }
        finally
        {
            await CleanupAsync(fx);
        }
    }

    [Fact]
    public async Task EnrollExamination_SamePriceAuthorizedDoctor_ReassignsAndIssuesTicket()
    {
        var fx = await CreateFixtureAsync();
        try
        {
            var visit = await AddVisitAsync(fx, "CHECKED_IN", checkedInAt: NowLocal.AddDays(-1));
            await AddChargeAsync(fx, visit.Id, VisitChargeTypes.Examination, 200_000m, diagnosticOrderId: null);
            await AddQueueEntryAsync(visit.Id, "EXAMINATION", "DEFERRED", TodayLocal.AddDays(-1), 4, prescriptionId: null);
            Db.ChangeTracker.Clear();

            var ticket = await EnrollAsync(
                fx.ReceptionUserId,
                visit.VisitCode!,
                new CreateVisitQueueEnrollmentRequestDto(
                    "EXAMINATION",
                    IdempotencyKey: $"reexam-sameprice-{fx.Tag}",
                    ReplacementDoctorId: fx.SamePriceDoctorId));

            Assert.Equal("EXAMINATION", ticket.QueueType);
            Assert.Equal("WAITING", ticket.Status);

            Db.ChangeTracker.Clear();
            var visitAfter = await Db.Visits.AsNoTracking().SingleAsync(v => v.Id == visit.Id);
            Assert.Equal(fx.SamePriceDoctorId, visitAfter.AssignedDoctorId);
            Assert.True(await Db.QueueEntries.AsNoTracking()
                .AnyAsync(q => q.Id == ticket.QueueEntryId && q.QueueType == "EXAMINATION" && q.Status == "WAITING"));
        }
        finally
        {
            await CleanupAsync(fx);
        }
    }

    [Fact]
    public async Task EnrollExamination_DifferentPriceDoctor_BlockedByDoctorPriceChangeGuard()
    {
        var fx = await CreateFixtureAsync();
        try
        {
            var visit = await AddVisitAsync(fx, "CHECKED_IN", checkedInAt: NowLocal.AddDays(-1));
            await AddChargeAsync(fx, visit.Id, VisitChargeTypes.Examination, 200_000m, diagnosticOrderId: null);
            await AddQueueEntryAsync(visit.Id, "EXAMINATION", "DEFERRED", TodayLocal.AddDays(-1), 4, prescriptionId: null);
            Db.ChangeTracker.Clear();

            var conflict = await Assert.ThrowsAsync<ConflictException>(() => EnrollAsync(
                fx.ReceptionUserId,
                visit.VisitCode!,
                new CreateVisitQueueEnrollmentRequestDto(
                    "EXAMINATION",
                    IdempotencyKey: $"reexam-diffprice-{fx.Tag}",
                    ReplacementDoctorId: fx.HigherPriceDoctorId)));

            Assert.Contains("[DOCTOR_PRICE_CHANGE_BLOCKED]", conflict.Message, StringComparison.Ordinal);

            Db.ChangeTracker.Clear();
            Assert.False(await Db.QueueEntries.AsNoTracking()
                .AnyAsync(q => q.VisitId == visit.Id && q.Status == "WAITING"));
            var visitAfter = await Db.Visits.AsNoTracking().SingleAsync(v => v.Id == visit.Id);
            Assert.Equal(fx.DoctorId, visitAfter.AssignedDoctorId);
        }
        finally
        {
            await CleanupAsync(fx);
        }
    }

    [Fact]
    public async Task EnrollPharmacy_CompletedVisit_IssuesTicketWithoutReopeningVisitOrDuplicating()
    {
        var fx = await CreateFixtureAsync();
        try
        {
            var visit = await AddVisitAsync(fx, "COMPLETED", checkedInAt: NowLocal.AddDays(-2));
            visit.CompletedAt = NowLocal.AddDays(-1);
            visit.LastPresentDate = TodayLocal.AddDays(-1);
            visit.PresenceState = VisitPresenceStates.Left;
            await Db.SaveChangesAsync();

            var examCharge = await AddChargeAsync(fx, visit.Id, VisitChargeTypes.Examination, 200_000m, diagnosticOrderId: null);
            await AddPaidPaymentAsync(visit.Id, examCharge.Id, 200_000m);

            var prescription = await AddPrescriptionAsync(fx, visit.Id);
            var medicineCharge = await AddChargeAsync(
                fx,
                visit.Id,
                VisitChargeTypes.Medicine,
                100_000m,
                diagnosticOrderId: null,
                prescriptionId: prescription.Id,
                prescriptionItemId: prescription.ItemId,
                medicineId: fx.MedicineId);
            await AddPaidPaymentAsync(visit.Id, medicineCharge.Id, 100_000m);

            var oldTicket = await AddQueueEntryAsync(
                visit.Id,
                "PHARMACY",
                "DEFERRED",
                TodayLocal.AddDays(-1),
                1,
                prescription.Id);
            Db.ChangeTracker.Clear();

            var chargeCountBefore = await Db.VisitCharges.AsNoTracking().CountAsync(c => c.VisitId == visit.Id);
            var ticket = await EnrollAsync(
                fx.ReceptionUserId,
                visit.VisitCode!,
                new CreateVisitQueueEnrollmentRequestDto(
                    "PHARMACY",
                    PrescriptionId: prescription.Id,
                    IdempotencyKey: $"repharm-{fx.Tag}"));

            Assert.Equal("PHARMACY", ticket.QueueType);
            Assert.Equal("WAITING", ticket.Status);
            Assert.True(ticket.IsToday);
            Assert.False(ticket.IsClosed);

            Db.ChangeTracker.Clear();
            var visitAfter = await Db.Visits.AsNoTracking().SingleAsync(v => v.Id == visit.Id);
            Assert.Equal("COMPLETED", visitAfter.Status);

            var prescriptionAfter = await Db.Prescriptions.AsNoTracking().SingleAsync(p => p.Id == prescription.Id);
            Assert.Equal("ISSUED", prescriptionAfter.Status);

            Assert.Equal(
                chargeCountBefore,
                await Db.VisitCharges.AsNoTracking().CountAsync(c => c.VisitId == visit.Id));

            var oldAfter = await Db.QueueEntries.AsNoTracking().SingleAsync(q => q.Id == oldTicket.Id);
            Assert.Equal("DEFERRED", oldAfter.Status);

            var replay = await EnrollAsync(
                fx.ReceptionUserId,
                visit.VisitCode!,
                new CreateVisitQueueEnrollmentRequestDto(
                    "PHARMACY",
                    PrescriptionId: prescription.Id,
                    IdempotencyKey: $"repharm-{fx.Tag}"));
            Assert.Equal(ticket.QueueEntryId, replay.QueueEntryId);
            Assert.True(replay.IsIdempotentReplay);

            Db.ChangeTracker.Clear();
            Assert.Equal(
                1,
                await Db.QueueEntries.AsNoTracking()
                    .CountAsync(q => q.VisitId == visit.Id && q.QueueType == "PHARMACY" && q.Status != "DEFERRED"));

            // Journey phản ánh vé thuốc mới còn hiệu lực hôm nay.
            using var scope = Factory.Services.CreateScope();
            var journeyService = scope.ServiceProvider.GetRequiredService<IVisitJourneyService>();
            var journey = await journeyService.GetJourneyAsync(visitAfter);
            Assert.NotNull(journey);
            // Visit vẫn COMPLETED nhưng còn thuốc chưa lấy -> journey đứng ở bước PHARMACY.
            Assert.Equal(VisitJourneySteps.Pharmacy, journey!.CurrentStep);
            Assert.NotNull(journey.PharmacyQueue);
            Assert.False(journey.PharmacyQueue!.IsClosed);
            Assert.True(journey.PharmacyQueue.IsToday);
            Assert.False(journey.PharmacyQueue.NeedsNewTicket);
            Assert.Equal(ticket.TicketNo, journey.PharmacyQueue.TicketNo);
        }
        finally
        {
            await CleanupAsync(fx);
        }
    }

    private async Task<VisitQueueEnrollmentTicketDto> EnrollAsync(
        long actorUserId,
        string visitCode,
        CreateVisitQueueEnrollmentRequestDto request)
    {
        using var scope = Factory.Services.CreateScope();
        var service = scope.ServiceProvider.GetRequiredService<IVisitQueueEnrollmentService>();
        return await service.EnrollAsync(actorUserId, visitCode, request);
    }

    private async Task<Visit> AddVisitAsync(Fixture fx, string status, DateTime checkedInAt)
    {
        var visit = new Visit
        {
            VisitCode = $"RVQ{fx.Tag}{Guid.NewGuid():N}"[..24],
            PatientId = fx.PatientId,
            Status = status,
            ExaminationRoomId = fx.ExamRoomId,
            AssignedDoctorId = fx.DoctorId,
            CheckedInAt = checkedInAt,
            PresenceState = VisitPresenceStates.Present,
            LastPresentDate = DateOnly.FromDateTime(checkedInAt),
            PresenceSessionNo = 1,
        };
        Db.Visits.Add(visit);
        await Db.SaveChangesAsync();
        return visit;
    }

    private async Task<VisitCharge> AddChargeAsync(
        Fixture fx,
        long visitId,
        string chargeType,
        decimal amount,
        long? diagnosticOrderId,
        long? prescriptionId = null,
        long? prescriptionItemId = null,
        long? medicineId = null)
    {
        var charge = new VisitCharge
        {
            VisitId = visitId,
            ServiceId = chargeType == VisitChargeTypes.Examination ? fx.ExaminationServiceId : null,
            ChargeType = chargeType,
            DiagnosticOrderId = diagnosticOrderId,
            PrescriptionId = prescriptionId,
            PrescriptionItemId = prescriptionItemId,
            MedicineId = medicineId,
            Quantity = medicineId.HasValue ? 10m : null,
            MedicineUnitPrice = medicineId.HasValue ? 10_000m : null,
            UnitPrice = amount,
            PaymentRequirement = "REQUIRED",
            Status = VisitChargeStatuses.Active,
            CreatedAt = NowLocal.AddDays(-1),
        };
        Db.VisitCharges.Add(charge);
        await Db.SaveChangesAsync();
        return charge;
    }

    private async Task AddPaidPaymentAsync(long visitId, long chargeId, decimal amount)
    {
        Db.Payments.Add(new Payment
        {
            PaymentCode = $"RPY{Guid.NewGuid():N}"[..20],
            VisitId = visitId,
            VisitChargeId = chargeId,
            Amount = amount,
            Status = PaymentStatuses.Paid,
            PaymentScope = PaymentScopes.Charge,
            PaymentMethod = PaymentMethods.VietQr,
            PaidAt = NowLocal.AddDays(-1),
            CreatedAt = NowLocal.AddDays(-1),
        });
        await Db.SaveChangesAsync();
    }

    private async Task<(long Id, long ItemId)> AddPrescriptionAsync(Fixture fx, long visitId)
    {
        var prescription = new Prescription
        {
            PrescriptionCode = $"RPX{Guid.NewGuid():N}"[..20],
            VisitId = visitId,
            FulfillmentChoice = "HOSPITAL",
            Status = "ISSUED",
            IssuedAt = NowLocal.AddDays(-1),
            CreatedAt = NowLocal.AddDays(-1),
        };
        Db.Prescriptions.Add(prescription);
        await Db.SaveChangesAsync();

        var item = new PrescriptionItem
        {
            PrescriptionId = prescription.Id,
            MedicineId = fx.MedicineId,
            PrescribedQuantity = 10m,
            SingleDoseQuantity = 1m,
            SingleDoseUnit = "viên",
            Instructions = "Uống theo chỉ dẫn",
        };
        Db.PrescriptionItems.Add(item);
        await Db.SaveChangesAsync();
        return (prescription.Id, item.Id);
    }

    private async Task<QueueEntry> AddQueueEntryAsync(
        long visitId,
        string queueType,
        string status,
        DateOnly queueDate,
        int queueNumber,
        long? prescriptionId)
    {
        var entry = new QueueEntry
        {
            VisitId = visitId,
            QueueType = queueType,
            Status = status,
            QueueDate = queueDate,
            QueueNumber = queueNumber,
            PresenceStatus = "LEFT",
            PrescriptionId = prescriptionId,
            ArrivalClass = "WALK_IN",
            ArrivedAt = NowLocal.AddDays(-1),
            CompletedAt = NowLocal.AddDays(-1),
            StateVersion = 1,
        };
        Db.QueueEntries.Add(entry);
        await Db.SaveChangesAsync();
        return entry;
    }

    private async Task<Fixture> CreateFixtureAsync()
    {
        var tag = Guid.NewGuid().ToString("N")[..8].ToUpperInvariant();
        var hospital = new Hospital
        {
            HospitalCode = $"RQ{tag}",
            Name = $"Bệnh viện Requeue {tag}",
            IsActive = true,
        };
        Db.Hospitals.Add(hospital);
        await Db.SaveChangesAsync();

        var dept = new Department
        {
            HospitalId = hospital.Id,
            DepartmentCode = $"DQ{tag}",
            Name = $"Khoa Requeue {tag}",
            IsActive = true,
        };
        Db.Departments.Add(dept);
        await Db.SaveChangesAsync();

        var examService = new Service
        {
            HospitalId = hospital.Id,
            DepartmentId = dept.Id,
            ServiceCode = $"EQ{tag}",
            Name = $"Khám Requeue {tag}",
            ServiceType = "EXAMINATION",
            IsActive = true,
        };
        Db.Services.Add(examService);
        await Db.SaveChangesAsync();

        var examRoom = new HospitalRoom
        {
            HospitalId = hospital.Id,
            DepartmentId = dept.Id,
            RoomCode = $"ERQ{tag}",
            Name = $"Phòng khám Requeue {tag}",
            RoomType = "EXAMINATION",
            Location = "Tầng 1",
            Capacity = 2,
            Status = "ACTIVE",
        };
        var pharmacyRoom = new HospitalRoom
        {
            HospitalId = hospital.Id,
            DepartmentId = dept.Id,
            RoomCode = $"PRQ{tag}",
            Name = $"Nhà thuốc Requeue {tag}",
            RoomType = "PHARMACY",
            Location = "Tầng 1",
            Capacity = 2,
            Status = "ACTIVE",
        };
        Db.HospitalRooms.AddRange(examRoom, pharmacyRoom);
        await Db.SaveChangesAsync();

        var doctorStaff = await AddStaffAsync($"docq-{tag}", $"DRQ{tag}", dept.Id, hospital.Id, RoleNames.Doctor);
        var doctor = new Doctor
        {
            StaffId = doctorStaff.StaffId,
            HospitalId = hospital.Id,
            DoctorCode = $"DOCQ{tag}",
            IsActive = true,
        };
        Db.Doctors.Add(doctor);
        await Db.SaveChangesAsync();

        var samePriceStaff = await AddStaffAsync($"docq2-{tag}", $"DRQ2{tag}", dept.Id, hospital.Id, RoleNames.Doctor);
        var samePriceDoctor = new Doctor
        {
            StaffId = samePriceStaff.StaffId,
            HospitalId = hospital.Id,
            DoctorCode = $"DOCQ2{tag}",
            IsActive = true,
        };
        var higherPriceStaff = await AddStaffAsync($"docq3-{tag}", $"DRQ3{tag}", dept.Id, hospital.Id, RoleNames.Doctor);
        var higherPriceDoctor = new Doctor
        {
            StaffId = higherPriceStaff.StaffId,
            HospitalId = hospital.Id,
            DoctorCode = $"DOCQ3{tag}",
            IsActive = true,
        };
        Db.Doctors.AddRange(samePriceDoctor, higherPriceDoctor);
        await Db.SaveChangesAsync();

        // Giá mặc định dịch vụ = 200.000đ (áp dụng cho bác sĩ không có giá riêng).
        Db.ServicePrices.Add(new ServicePrice
        {
            ServiceId = examService.Id,
            PriceAmount = 200_000m,
            EffectiveFrom = NowLocal.AddYears(-1),
        });
        // Bác sĩ giá cao hơn -> chênh giá, phải bị chặn.
        Db.DoctorServicePrices.Add(new DoctorServicePrice
        {
            DoctorId = higherPriceDoctor.Id,
            ServiceId = examService.Id,
            PriceAmount = 250_000m,
            EffectiveFrom = NowLocal.AddYears(-1),
            CreatedAt = NowLocal.AddYears(-1),
        });
        Db.DoctorServiceAuthorizations.AddRange(
            new DoctorServiceAuthorization { DoctorId = doctor.Id, ServiceId = examService.Id, IsActive = true },
            new DoctorServiceAuthorization { DoctorId = samePriceDoctor.Id, ServiceId = examService.Id, IsActive = true },
            new DoctorServiceAuthorization { DoctorId = higherPriceDoctor.Id, ServiceId = examService.Id, IsActive = true });
        await Db.SaveChangesAsync();

        Db.QueueServicePoints.AddRange(
            new QueueServicePoint
            {
                HospitalId = hospital.Id,
                RoomId = examRoom.Id,
                DoctorId = doctor.Id,
                PointType = "DOCTOR",
                Name = $"Điểm khám Requeue {tag}",
                IsActive = true,
            },
            new QueueServicePoint
            {
                HospitalId = hospital.Id,
                RoomId = pharmacyRoom.Id,
                PointType = "PHARMACY",
                Name = $"Quầy thuốc Requeue {tag}",
                IsActive = true,
            });
        await Db.SaveChangesAsync();

        var reception = await AddStaffAsync($"recq-{tag}", $"RCQ{tag}", dept.Id, hospital.Id, RoleNames.Reception);
        var patient = await AddPatientAsync($"paq-{tag}", $"PATQ{tag}");

        var medicine = new Medicine
        {
            HospitalId = hospital.Id,
            MedicineCode = $"MEDQ{tag}",
            Name = $"Thuốc Requeue {tag}",
            DispensingUnit = "viên",
            IsActive = true,
        };
        Db.Medicines.Add(medicine);
        await Db.SaveChangesAsync();

        return new Fixture(
            tag,
            hospital.Id,
            dept.Id,
            patient.PatientId,
            doctor.Id,
            examRoom.Id,
            examService.Id,
            medicine.Id,
            reception.UserId,
            samePriceDoctor.Id,
            higherPriceDoctor.Id);
    }

    private async Task<(long UserId, long StaffId)> AddStaffAsync(
        string emailPrefix,
        string staffCode,
        long departmentId,
        long hospitalId,
        string roleCode)
    {
        var role = await Db.Roles.AsNoTracking().FirstAsync(r => r.Code == roleCode);
        var user = new User
        {
            Email = $"{emailPrefix}@medflow.test",
            AccountStatus = AccountStatus.ACTIVE,
        };
        Db.Users.Add(user);
        await Db.SaveChangesAsync();
        Db.UserRoles.Add(new UserRole { UserId = user.Id, RoleId = role.Id });
        var staff = new Staff
        {
            UserId = user.Id,
            HospitalId = hospitalId,
            DepartmentId = departmentId,
            StaffCode = staffCode,
            FullName = $"Nhân sự {staffCode}",
            Status = "ACTIVE",
        };
        Db.Staff.Add(staff);
        await Db.SaveChangesAsync();
        return (user.Id, staff.Id);
    }

    private async Task<(long UserId, long PatientId)> AddPatientAsync(string emailPrefix, string patientCode)
    {
        var user = new User
        {
            Email = $"{emailPrefix}@medflow.test",
            AccountStatus = AccountStatus.ACTIVE,
        };
        Db.Users.Add(user);
        await Db.SaveChangesAsync();
        var patient = new Patient
        {
            UserId = user.Id,
            PatientCode = patientCode,
            FullName = $"Bệnh nhân {patientCode}",
            DateOfBirth = new DateOnly(1990, 1, 1),
            Gender = "MALE",
            Status = "ACTIVE",
        };
        Db.Patients.Add(patient);
        await Db.SaveChangesAsync();
        return (user.Id, patient.Id);
    }

    private async Task CleanupAsync(Fixture fx)
    {
        Db.ChangeTracker.Clear();
        var visitIds = await Db.Visits.AsNoTracking()
            .Where(v => v.PatientId == fx.PatientId)
            .Select(v => v.Id)
            .ToListAsync();
        var prescriptionIds = await Db.Prescriptions.AsNoTracking()
            .Where(p => p.VisitId != null && visitIds.Contains(p.VisitId.Value))
            .Select(p => p.Id)
            .ToListAsync();

        await Db.AuditLogs.Where(a => a.HospitalId == fx.HospitalId).ExecuteDeleteAsync();
        if (visitIds.Count > 0)
        {
            await Db.QueueEntries.Where(q => q.VisitId != null && visitIds.Contains(q.VisitId.Value)).ExecuteDeleteAsync();
            await Db.PaymentAllocations.Where(a => visitIds.Contains(a.VisitId)).ExecuteDeleteAsync();
            await Db.Payments.Where(p => p.VisitId != null && visitIds.Contains(p.VisitId.Value)).ExecuteDeleteAsync();
            await Db.VisitCharges.Where(c => c.VisitId != null && visitIds.Contains(c.VisitId.Value)).ExecuteDeleteAsync();
            await Db.MedicationDispenses
                .Where(d => d.PrescriptionId != null && prescriptionIds.Contains(d.PrescriptionId.Value))
                .ExecuteDeleteAsync();
            await Db.PrescriptionItems
                .Where(i => i.PrescriptionId != null && prescriptionIds.Contains(i.PrescriptionId.Value))
                .ExecuteDeleteAsync();
            await Db.Prescriptions.Where(p => p.VisitId != null && visitIds.Contains(p.VisitId.Value)).ExecuteDeleteAsync();
            await Db.MedicalRecords.Where(m => m.VisitId != null && visitIds.Contains(m.VisitId.Value)).ExecuteDeleteAsync();
            await Db.Visits.Where(v => visitIds.Contains(v.Id)).ExecuteDeleteAsync();
        }

        await Db.Medicines.Where(m => m.HospitalId == fx.HospitalId).ExecuteDeleteAsync();
        await Db.QueueServicePoints.Where(sp => sp.HospitalId == fx.HospitalId).ExecuteDeleteAsync();

        var hospitalDoctorIds = await Db.Doctors.AsNoTracking()
            .Where(d => d.HospitalId == fx.HospitalId)
            .Select(d => d.Id)
            .ToListAsync();
        var hospitalServiceIds = await Db.Services.AsNoTracking()
            .Where(s => s.HospitalId == fx.HospitalId)
            .Select(s => s.Id)
            .ToListAsync();
        await Db.DoctorServicePrices
            .Where(p => hospitalDoctorIds.Contains(p.DoctorId) || hospitalServiceIds.Contains(p.ServiceId))
            .ExecuteDeleteAsync();
        await Db.DoctorServiceAuthorizations
            .Where(a => hospitalDoctorIds.Contains(a.DoctorId) || hospitalServiceIds.Contains(a.ServiceId))
            .ExecuteDeleteAsync();
        await Db.ServicePrices
            .Where(p => p.ServiceId.HasValue && hospitalServiceIds.Contains(p.ServiceId.Value))
            .ExecuteDeleteAsync();

        var userIds = await Db.Staff.AsNoTracking()
            .Where(s => s.HospitalId == fx.HospitalId)
            .Select(s => s.UserId!.Value)
            .ToListAsync();
        var patientUserIds = await Db.Patients.AsNoTracking()
            .Where(p => userIds.Contains(p.UserId ?? 0))
            .Select(p => p.UserId!.Value)
            .ToListAsync();
        var allUserIds = userIds.Concat(patientUserIds).Distinct().ToList();

        await Db.Doctors.Where(d => d.HospitalId == fx.HospitalId).ExecuteDeleteAsync();
        await Db.Staff.Where(s => s.HospitalId == fx.HospitalId).ExecuteDeleteAsync();
        await Db.Patients.Where(p => allUserIds.Contains(p.UserId ?? 0)).ExecuteDeleteAsync();
        if (allUserIds.Count > 0)
        {
            await Db.UserRoles.Where(ur => allUserIds.Contains(ur.UserId)).ExecuteDeleteAsync();
            await Db.Users.Where(u => allUserIds.Contains(u.Id)).ExecuteDeleteAsync();
        }

        await Db.HospitalRooms.Where(r => r.HospitalId == fx.HospitalId).ExecuteDeleteAsync();
        await Db.Services.Where(s => s.HospitalId == fx.HospitalId).ExecuteDeleteAsync();
        await Db.Departments.Where(d => d.HospitalId == fx.HospitalId).ExecuteDeleteAsync();
        await Db.Hospitals.Where(h => h.Id == fx.HospitalId).ExecuteDeleteAsync();
    }

    private sealed record Fixture(
        string Tag,
        long HospitalId,
        long DepartmentId,
        long PatientId,
        long DoctorId,
        long ExamRoomId,
        long ExaminationServiceId,
        long MedicineId,
        long ReceptionUserId,
        long SamePriceDoctorId,
        long HigherPriceDoctorId);
}
