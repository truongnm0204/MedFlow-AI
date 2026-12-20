using MedFlow.Application.DTOs.Appointments;
using MedFlow.Application.DTOs.Visits;
using MedFlow.Application.Services.Appointments;
using MedFlow.Application.Services.Policies;
using MedFlow.Application.Services.Visits.Journey;
using MedFlow.Domain.Entities;
using MedFlow.Domain.Exceptions;
namespace MedFlow.UnitTests.Appointments;

public sealed class AppointmentListServiceTests : IDisposable
{
    private readonly AppointmentReadTestDb.Context _db;

    public AppointmentListServiceTests()
    {
        _db = AppointmentReadTestDb.CreateSeeded();
    }

    public void Dispose() => _db.Dispose();

    private AppointmentListService CreateSut()
        => new(
            _db,
            new AppointmentReadTestDb.FixedTimeProvider(AppointmentReadTestDb.DefaultUtcNow),
            new VisitJourneyService(_db, new AppointmentReadTestDb.FixedTimeProvider(AppointmentReadTestDb.DefaultUtcNow)));

    [Fact]
    public async Task GetMyAppointmentsAsync_ReturnsOnlySelfAndActiveMember_WithCorrectMemberCounts()
    {
        var sut = CreateSut();

        var result = await sut.GetMyAppointmentsAsync(1, new GetMyAppointmentsRequest());

        Assert.Equal(4, result.Total);
        Assert.Equal(4, result.TotalAllMembersCount);
        Assert.DoesNotContain(result.Items, i => i.AppointmentCode == "APT-REVOKED-0105");
        Assert.DoesNotContain(result.Items, i => i.AppointmentCode == "APT-OTHER-0106");

        Assert.Equal(2, result.MemberCounts.Count);
        Assert.Equal("1", result.MemberCounts[0].Id);
        Assert.Equal("PAT-0001", result.MemberCounts[0].PatientCode);
        Assert.Equal("Bản thân", result.MemberCounts[0].RelationshipLabel);
        Assert.Equal("36 tuổi", result.MemberCounts[0].AgeLabel);
        Assert.Equal(3, result.MemberCounts[0].AppointmentCount);

        Assert.Equal("3", result.MemberCounts[1].Id);
        Assert.Equal("PAT-0003", result.MemberCounts[1].PatientCode);
        Assert.Equal("Con", result.MemberCounts[1].RelationshipLabel);
        Assert.Equal("8 tuổi", result.MemberCounts[1].AgeLabel);
        Assert.Equal(1, result.MemberCounts[1].AppointmentCount);
    }

    [Fact]
    public async Task GetMyAppointmentsAsync_MemberOwnershipAndFormatValidation_ThrowsExpectedExceptions()
    {
        var sut = CreateSut();

        await Assert.ThrowsAsync<ForbiddenException>(() =>
            sut.GetMyAppointmentsAsync(1, new GetMyAppointmentsRequest { MemberId = "2" }));

        await Assert.ThrowsAsync<ForbiddenException>(() =>
            sut.GetMyAppointmentsAsync(1, new GetMyAppointmentsRequest { MemberId = "4" }));

        await Assert.ThrowsAsync<ValidationException>(() =>
            sut.GetMyAppointmentsAsync(1, new GetMyAppointmentsRequest { MemberId = "abc" }));
    }

    [Fact]
    public async Task GetMyAppointmentsAsync_CheckedInWithCompletedVisit_MapsToCompletedAndPreTabCounts()
    {
        var sut = CreateSut();

        var result = await sut.GetMyAppointmentsAsync(1, new GetMyAppointmentsRequest { Tab = "COMPLETED" });

        var item = Assert.Single(result.Items);
        Assert.Equal("APT-202610-0101", item.AppointmentCode);
        Assert.Equal("COMPLETED", item.Status);
        Assert.Equal("ĐÃ HOÀN TẤT KHÁM", item.StatusBannerLabel);
        Assert.Equal("Đau thượng vị kéo dài", item.ReasonForVisit);

        // TabCounts tính trước khi lọc tab
        Assert.Equal(4, result.TabCounts.All);
        Assert.Equal(2, result.TabCounts.Upcoming);
        Assert.Equal(1, result.TabCounts.Completed);
        Assert.Equal(1, result.TabCounts.Cancelled);
    }

    [Fact]
    public async Task GetMyAppointmentsAsync_MapsPaymentStatusesCorrectly()
    {
        var sut = CreateSut();

        var result = await sut.GetMyAppointmentsAsync(1, new GetMyAppointmentsRequest());

        var completed = Assert.Single(result.Items, i => i.AppointmentCode == "APT-202610-0101");
        Assert.Equal("PAID_VIETQR", completed.PaymentStatus);
        Assert.Equal("Đã thanh toán 290.000 VNĐ qua VietQR", completed.PaymentStatusLabel);
        Assert.Equal("VIETQR", completed.PaymentMethod);
        Assert.Equal("VietQR", completed.PaymentMethodLabel);
        Assert.Null(completed.PaymentSubNote);
        Assert.NotNull(completed.Journey);
        Assert.Equal(VisitJourneySteps.Completed, completed.Journey!.CurrentStep);
        Assert.Equal("VIS-202610-0101", completed.Journey.VisitCode);

        var cancelled = Assert.Single(result.Items, i => i.AppointmentCode == "APT-202610-0104");
        Assert.Equal("REFUNDED_OR_FREE", cancelled.PaymentStatus);
        Assert.Equal("Không phát sinh chi phí", cancelled.PaymentStatusLabel);
        Assert.Null(cancelled.PaymentMethod);
        Assert.Null(cancelled.PaymentMethodLabel);
        Assert.Null(cancelled.PaymentSubNote);

        var upcoming = Assert.Single(result.Items, i => i.AppointmentCode == "APT-202611-0102");
        Assert.Null(upcoming.Journey);
        Assert.Equal("UNPAID_AT_COUNTER", upcoming.PaymentStatus);
        Assert.Equal("Chờ thanh toán tại quầy", upcoming.PaymentStatusLabel);
        Assert.Null(upcoming.PaymentMethod);
        Assert.Null(upcoming.PaymentMethodLabel);
        Assert.Equal("Hoặc quét VietQR tự động khi check-in tại viện.", upcoming.PaymentSubNote);
    }

    [Fact]
    public async Task GetMyAppointmentsAsync_CashPayment_LabelsTienMatNotVietQr()
    {
        var payment = _db.Payments.Single(p => p.Id == 701);
        payment.PaymentMethod = "CASH";
        await _db.SaveChangesAsync();
        _db.ChangeTracker.Clear();

        var sut = CreateSut();

        var result = await sut.GetMyAppointmentsAsync(1, new GetMyAppointmentsRequest());

        var completed = Assert.Single(result.Items, i => i.AppointmentCode == "APT-202610-0101");
        Assert.Equal("PAID_VIETQR", completed.PaymentStatus); // legacy key, xem TODO(fe-contract)
        Assert.Equal("Đã thanh toán 290.000 VNĐ qua tiền mặt", completed.PaymentStatusLabel);
        Assert.Equal("CASH", completed.PaymentMethod);
        Assert.Equal("tiền mặt", completed.PaymentMethodLabel);
    }

    [Fact]
    public async Task GetMyAppointmentsAsync_LegacyPaymentWithoutMethod_LabelsWithoutMethodSuffix()
    {
        var payment = _db.Payments.Single(p => p.Id == 701);
        payment.PaymentMethod = null;
        await _db.SaveChangesAsync();
        _db.ChangeTracker.Clear();

        var sut = CreateSut();

        var result = await sut.GetMyAppointmentsAsync(1, new GetMyAppointmentsRequest());

        var completed = Assert.Single(result.Items, i => i.AppointmentCode == "APT-202610-0101");
        Assert.Equal("PAID_VIETQR", completed.PaymentStatus);
        Assert.Equal("Đã thanh toán 290.000 VNĐ", completed.PaymentStatusLabel);
        Assert.Null(completed.PaymentMethod);
        Assert.Null(completed.PaymentMethodLabel);
    }

    [Fact]
    public async Task GetMyAppointmentsAsync_UpcomingTab_SortsAscending_Paginates_AndFormatsQueueNumber()
    {
        var sut = CreateSut();

        var fullUpcoming = await sut.GetMyAppointmentsAsync(1, new GetMyAppointmentsRequest
        {
            Tab = "UPCOMING",
        });

        Assert.Equal(2, fullUpcoming.Items.Count);
        Assert.Equal("APT-202611-0102", fullUpcoming.Items[0].AppointmentCode);
        Assert.Equal("A007", fullUpcoming.Items[0].QueueNumber);
        Assert.Equal("08:45", fullUpcoming.Items[0].CheckInDeadlineTime);
        Assert.Equal("Ngày mai, 03/11/2026", fullUpcoming.Items[0].ScheduledDateBadge);
        Assert.Equal("APT-202611-0103", fullUpcoming.Items[1].AppointmentCode);

        var page2 = await sut.GetMyAppointmentsAsync(1, new GetMyAppointmentsRequest
        {
            Tab = "UPCOMING",
            PageSize = 1,
            Page = 2,
        });

        Assert.Equal(2, page2.Total);
        Assert.Equal(2, page2.TotalPages);
        Assert.Equal(2, page2.Page);
        var pagedItem = Assert.Single(page2.Items);
        Assert.Equal("APT-202611-0103", pagedItem.AppointmentCode);
    }

    [Fact]
    public async Task GetMyAppointmentsAsync_KeywordWithHashAndDateRange_FiltersCorrectly()
    {
        var sut = CreateSut();

        var result = await sut.GetMyAppointmentsAsync(1, new GetMyAppointmentsRequest
        {
            Keyword = "  #APT-202611-0102 ",
            DateFrom = "2026-11-01",
            DateTo = "2026-11-05",
        });

        var item = Assert.Single(result.Items);
        Assert.Equal("APT-202611-0102", item.AppointmentCode);
        Assert.Equal(1, result.TabCounts.All);
        // MemberCounts vẫn phản ánh tổng toàn bộ lịch của gia đình
        Assert.Equal(4, result.TotalAllMembersCount);
    }

    [Fact]
    public async Task GetMyAppointmentsAsync_InvalidFilterInputs_ThrowsValidationException()
    {
        var sut = CreateSut();

        await Assert.ThrowsAsync<ValidationException>(() =>
            sut.GetMyAppointmentsAsync(1, new GetMyAppointmentsRequest
            {
                DateFrom = "2026-11-10",
                DateTo = "2026-11-01",
            }));

        await Assert.ThrowsAsync<ValidationException>(() =>
            sut.GetMyAppointmentsAsync(1, new GetMyAppointmentsRequest
            {
                PageSize = 51,
            }));

        await Assert.ThrowsAsync<ValidationException>(() =>
            sut.GetMyAppointmentsAsync(1, new GetMyAppointmentsRequest
            {
                Keyword = new string('a', 101),
            }));

        await Assert.ThrowsAsync<ValidationException>(() =>
            sut.GetMyAppointmentsAsync(1, new GetMyAppointmentsRequest
            {
                Tab = "FOO",
            }));
    }

    [Fact]
    public async Task GetMyAppointmentsAsync_WithSlot_MapsScheduledAtSlotEndsAtAndLateAfterFromQueuePolicy()
    {
        _db.HospitalPolicies.Add(new HospitalPolicy
        {
            Id = 9001,
            HospitalId = 1,
            PolicyType = QueuePolicyKeys.PolicyType,
            PolicyKey = QueuePolicyKeys.GraceMinutes,
            PolicyValue = "{\"minutes\":7}",
            PolicyVersion = 2,
            EffectiveFrom = new DateTime(2026, 1, 1),
        });
        await _db.SaveChangesAsync();

        var sut = CreateSut();
        var result = await sut.GetMyAppointmentsAsync(1, new GetMyAppointmentsRequest());

        var upcoming = Assert.Single(result.Items, i => i.AppointmentCode == "APT-202611-0102");
        Assert.Equal(new DateTime(2026, 11, 3, 9, 0, 0), upcoming.ScheduledAt);
        Assert.Equal(new DateTime(2026, 11, 3, 9, 30, 0), upcoming.SlotEndsAt);
        Assert.Equal(new DateTime(2026, 11, 3, 9, 7, 0), upcoming.LateAfter);

        var completed = Assert.Single(result.Items, i => i.AppointmentCode == "APT-202610-0101");
        Assert.Equal(new DateTime(2026, 10, 20, 8, 0, 0), completed.ScheduledAt);
        Assert.Equal(new DateTime(2026, 10, 20, 8, 30, 0), completed.SlotEndsAt);
        Assert.Equal(new DateTime(2026, 10, 20, 8, 7, 0), completed.LateAfter);
    }

    [Fact]
    public async Task GetMyAppointmentsAsync_CheckInOpensAt_UsesCheckinEarlyPolicyAndReactsToPolicyChange()
    {
        var sut = CreateSut();

        var before = await sut.GetMyAppointmentsAsync(1, new GetMyAppointmentsRequest());
        var defaultPolicy = Assert.Single(before.Items, i => i.AppointmentCode == "APT-202611-0102");
        Assert.Equal(new DateTime(2026, 11, 3, 9, 0, 0), defaultPolicy.ScheduledAt);
        Assert.Equal(new DateTime(2026, 11, 3, 7, 0, 0), defaultPolicy.CheckInOpensAt);

        _db.HospitalPolicies.Add(new HospitalPolicy
        {
            Id = 9101,
            HospitalId = 1,
            PolicyType = "APPOINTMENT",
            PolicyKey = "checkin_early_minutes",
            PolicyValue = "{\"minutes\":45}",
            PolicyVersion = 2,
            EffectiveFrom = new DateTime(2026, 1, 1),
        });
        await _db.SaveChangesAsync();

        var changed = await sut.GetMyAppointmentsAsync(1, new GetMyAppointmentsRequest());
        var item = Assert.Single(changed.Items, i => i.AppointmentCode == "APT-202611-0102");
        Assert.Equal(new DateTime(2026, 11, 3, 8, 15, 0), item.CheckInOpensAt);
    }

    [Fact]
    public async Task GetMyAppointmentsAsync_WithSlotButUnknownHospital_KeepsTimesAndNullLateAfter()
    {
        _db.ExaminationSlots.Add(new ExaminationSlot
        {
            Id = 20,
            ServiceId = null,
            DoctorId = null,
            RoomId = null,
            StartsAt = new DateTime(2026, 11, 5, 10, 0, 0),
            EndsAt = new DateTime(2026, 11, 5, 10, 30, 0),
            Capacity = 1,
            Status = "OPEN",
        });
        _db.Appointments.Add(new Appointment
        {
            Id = 200,
            AppointmentCode = "APT-202611-0200",
            PatientId = 1,
            SlotId = 20,
            BookingChannel = "ONLINE",
            Status = "BOOKED",
            BookedAt = new DateTime(2026, 11, 1, 9, 0, 0),
        });
        await _db.SaveChangesAsync();

        var sut = CreateSut();
        var result = await sut.GetMyAppointmentsAsync(1, new GetMyAppointmentsRequest());

        var item = Assert.Single(result.Items, i => i.AppointmentCode == "APT-202611-0200");
        Assert.Equal(new DateTime(2026, 11, 5, 10, 0, 0), item.ScheduledAt);
        Assert.Equal(new DateTime(2026, 11, 5, 10, 30, 0), item.SlotEndsAt);
        Assert.Null(item.LateAfter);
        Assert.Null(item.CheckInOpensAt);
    }

    [Fact]
    public async Task GetMyAppointmentsAsync_LegacyFamilyMemberUnpaidVisit_LocksQrWithReasonWhileStaffMemberAllowsQr()
    {
        _db.Patients.Add(new Patient
        {
            Id = 5,
            PatientCode = "PAT-0005",
            FullName = "Người thân Legacy",
            DateOfBirth = new DateOnly(2016, 4, 10),
            Gender = "FEMALE",
            Status = "ACTIVE",
        });
        _db.PatientFamilyLinks.Add(new PatientFamilyLink
        {
            OwnerPatientId = 1,
            MemberPatientId = 5,
            Relationship = "CHILD",
            VerificationStatus = "VERIFIED",
            VerificationMethod = "LEGACY",
            LegacyAccessUntil = new DateTime(2026, 11, 20, 0, 0, 0),
        });
        _db.Appointments.AddRange(
            new Appointment
            {
                Id = 250,
                AppointmentCode = "APT-202611-0250",
                PatientId = 5,
                SlotId = 11,
                BookingChannel = "ONLINE",
                Status = "CHECKED_IN",
                BookedAt = new DateTime(2026, 11, 1, 9, 0, 0),
            },
            new Appointment
            {
                Id = 251,
                AppointmentCode = "APT-202611-0251",
                PatientId = 3,
                SlotId = 11,
                BookingChannel = "ONLINE",
                Status = "CHECKED_IN",
                BookedAt = new DateTime(2026, 11, 1, 9, 5, 0),
            });
        _db.Visits.AddRange(
            new Visit { Id = 250, VisitCode = "VIS-LEG-250", AppointmentId = 250, PatientId = 5, Status = "CHECKED_IN" },
            new Visit { Id = 251, VisitCode = "VIS-STF-251", AppointmentId = 251, PatientId = 3, Status = "CHECKED_IN" });
        _db.VisitCharges.AddRange(
            new VisitCharge { Id = 2501, VisitId = 250, ChargeType = "EXAMINATION", UnitPrice = 200_000m, PaymentRequirement = "REQUIRED", Status = "ACTIVE" },
            new VisitCharge { Id = 2511, VisitId = 251, ChargeType = "EXAMINATION", UnitPrice = 200_000m, PaymentRequirement = "REQUIRED", Status = "ACTIVE" });
        await _db.SaveChangesAsync();

        var sut = CreateSut();
        var result = await sut.GetMyAppointmentsAsync(1, new GetMyAppointmentsRequest());

        var legacyItem = Assert.Single(result.Items, i => i.AppointmentCode == "APT-202611-0250");
        Assert.NotNull(legacyItem.Journey?.Payment);
        Assert.Equal(200_000m, legacyItem.Journey!.Payment!.OutstandingAmount);
        Assert.False(legacyItem.Journey.Payment.QrAvailable);
        Assert.All(legacyItem.Journey.Payment.Charges, c => Assert.False(c.CanPayByQr));
        Assert.Equal(VisitJourneyService.NonPhiFamilyQrDisabledReason, legacyItem.Journey.Payment.Reason);

        var staffItem = Assert.Single(result.Items, i => i.AppointmentCode == "APT-202611-0251");
        Assert.NotNull(staffItem.Journey?.Payment);
        Assert.True(staffItem.Journey!.Payment!.QrAvailable);
        Assert.All(staffItem.Journey.Payment.Charges, c => Assert.True(c.CanPayByQr));
    }
}
