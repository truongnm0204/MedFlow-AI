using MedFlow.Application.DTOs.Appointments;
using MedFlow.Application.Services.Appointments;
using MedFlow.Domain.Entities;
using MedFlow.Domain.Exceptions;

namespace MedFlow.UnitTests.Appointments;

public sealed class AppointmentQuickSlotServiceTests : IDisposable
{
    private readonly AppointmentReadTestDb.Context _db;
    private readonly AppointmentQuickSlotService _service;

    public AppointmentQuickSlotServiceTests()
    {
        _db = AppointmentReadTestDb.CreateSeeded();
        _service = new AppointmentQuickSlotService(
            _db,
            new AppointmentReadTestDb.FixedTimeProvider(AppointmentReadTestDb.DefaultUtcNow));
    }

    public void Dispose() => _db.Dispose();

    [Fact]
    public async Task SearchQuickSlots_Tomorrow_ComputesSeatsAndMapsDisplayFields()
    {
        await AddSlotAsync(200, new DateTime(2026, 11, 3, 10, 0, 0), capacity: 5);
        await AddAppointmentForSlotAsync(9001, 200, "BOOKED");
        await AddAppointmentForSlotAsync(9002, 200, "CANCELLED");

        var result = await _service.SearchQuickSlotsAsync(1, new QuickSlotSearchRequest
        {
            SpecialtyId = "1",
            DoctorId = "1",
            DateOption = "tomorrow",
        });

        var item = Assert.Single(result);
        Assert.Equal("200", item.Id);
        Assert.Equal("10:00 - 10:30", item.TimeRange);
        Assert.Equal("BS.CKI Nguyễn Minh Đức", item.DoctorName);
        Assert.Equal("Tiêu hóa", item.SpecialtyName);
        Assert.Equal("Khám Tiêu hóa 101", item.RoomName);
        Assert.Equal("290.000 VNĐ", item.FeeLabel);
        Assert.Equal(4, item.AvailableSeats);
    }

    [Fact]
    public async Task SearchQuickSlots_NonNumericOrAllFilters_AreAppliedLax()
    {
        await AddSlotAsync(201, new DateTime(2026, 11, 3, 11, 0, 0), capacity: 3);

        var slugSpecialty = await _service.SearchQuickSlotsAsync(1, new QuickSlotSearchRequest
        {
            SpecialtyId = "gastro",
            DoctorId = "all",
            DateOption = "tomorrow",
        });
        var emptyFilters = await _service.SearchQuickSlotsAsync(1, new QuickSlotSearchRequest
        {
            SpecialtyId = "",
            DoctorId = "",
            DateOption = "tomorrow",
        });

        Assert.Contains(slugSpecialty, s => s.Id == "201");
        Assert.Contains(emptyFilters, s => s.Id == "201");
    }

    [Fact]
    public async Task SearchQuickSlots_NumericFiltersExcludeNonMatchingResources()
    {
        await AddSlotAsync(202, new DateTime(2026, 11, 3, 12, 0, 0), capacity: 3);

        var matching = await _service.SearchQuickSlotsAsync(1, new QuickSlotSearchRequest
        {
            SpecialtyId = "1",
            DoctorId = "1",
            DateOption = "tomorrow",
        });
        var otherSpecialty = await _service.SearchQuickSlotsAsync(1, new QuickSlotSearchRequest
        {
            SpecialtyId = "2",
            DoctorId = "1",
            DateOption = "tomorrow",
        });
        var otherDoctor = await _service.SearchQuickSlotsAsync(1, new QuickSlotSearchRequest
        {
            SpecialtyId = "1",
            DoctorId = "2",
            DateOption = "tomorrow",
        });

        Assert.Contains(matching, s => s.Id == "202");
        Assert.Empty(otherSpecialty);
        Assert.Empty(otherDoctor);
    }

    [Fact]
    public async Task SearchQuickSlots_Weekend_ReturnsOnlySaturdayAndSunday()
    {
        await AddSlotAsync(210, new DateTime(2026, 11, 6, 9, 0, 0), capacity: 2);
        await AddSlotAsync(211, new DateTime(2026, 11, 7, 9, 0, 0), capacity: 2);
        await AddSlotAsync(212, new DateTime(2026, 11, 8, 9, 0, 0), capacity: 2);

        var result = await _service.SearchQuickSlotsAsync(1, new QuickSlotSearchRequest { DateOption = "weekend" });

        Assert.Equal(["211", "212"], result.Select(s => s.Id));
    }

    [Fact]
    public async Task SearchQuickSlots_TodayAndTomorrowDoNotIncludeLaterDays()
    {
        await AddSlotAsync(220, new DateTime(2026, 11, 3, 9, 0, 0), capacity: 2);
        await AddSlotAsync(221, new DateTime(2026, 11, 5, 9, 0, 0), capacity: 2);

        var tomorrow = await _service.SearchQuickSlotsAsync(1, new QuickSlotSearchRequest { DateOption = "tomorrow" });
        var today = await _service.SearchQuickSlotsAsync(1, new QuickSlotSearchRequest { DateOption = "today" });

        Assert.DoesNotContain(tomorrow, s => s.Id == "221");
        Assert.DoesNotContain(today, s => s.Id == "220");
    }

    [Fact]
    public async Task SearchQuickSlots_ExcludesClosedPastFullAndInactiveResources()
    {
        await AddSlotAsync(230, new DateTime(2026, 11, 2, 7, 0, 0), capacity: 2);
        await AddSlotAsync(231, new DateTime(2026, 11, 3, 8, 0, 0), capacity: 2, status: "BLOCKED");
        await AddSlotAsync(232, new DateTime(2026, 11, 3, 8, 30, 0), capacity: 1);
        await AddAppointmentForSlotAsync(9010, 232, "BOOKED");

        _db.Services.Add(new Service
        {
            Id = 3,
            HospitalId = 1,
            DepartmentId = 2,
            SpecialtyId = 1,
            ServiceCode = "EX-OFF",
            Name = "Không online",
            ServiceType = "EXAMINATION",
            AllowsOnlineBooking = false,
            IsActive = true,
        });
        await _db.SaveChangesAsync();
        await AddSlotAsync(233, new DateTime(2026, 11, 3, 14, 0, 0), capacity: 2, serviceId: 3);

        _db.Staff.Add(new Staff { Id = 9, UserId = 99, HospitalId = 1, DepartmentId = 2, StaffCode = "STF-9", FullName = "BS Khóa", Status = "ACTIVE" });
        _db.Doctors.Add(new Doctor { Id = 9, StaffId = 9, HospitalId = 1, SpecialtyId = 1, DoctorCode = "DOC-009", IsActive = false });
        _db.HospitalRooms.Add(new HospitalRoom { Id = 9, HospitalId = 1, DepartmentId = 2, RoomCode = "RM-009", Name = "Phòng khóa", RoomType = "EXAMINATION", Status = "INACTIVE" });
        await _db.SaveChangesAsync();
        await AddSlotAsync(234, new DateTime(2026, 11, 3, 15, 0, 0), capacity: 2, doctorId: 9);
        await AddSlotAsync(235, new DateTime(2026, 11, 3, 16, 0, 0), capacity: 2, roomId: 9);

        var result = await _service.SearchQuickSlotsAsync(1, new QuickSlotSearchRequest { DateOption = "tomorrow" });

        Assert.Empty(result);
    }

    [Fact]
    public async Task SearchQuickSlots_ServiceWithoutPrice_ReturnsEmptyFeeLabel()
    {
        _db.Services.Add(new Service
        {
            Id = 4,
            HospitalId = 1,
            DepartmentId = 2,
            SpecialtyId = 1,
            ServiceCode = "EX-NOPRICE",
            Name = "Chưa niêm yết",
            ServiceType = "EXAMINATION",
            AllowsOnlineBooking = true,
            IsActive = true,
        });
        await _db.SaveChangesAsync();
        await AddSlotAsync(240, new DateTime(2026, 11, 3, 17, 0, 0), capacity: 1, serviceId: 4);

        var result = await _service.SearchQuickSlotsAsync(1, new QuickSlotSearchRequest { DateOption = "tomorrow" });

        var item = Assert.Single(result);
        Assert.Equal(string.Empty, item.FeeLabel);
        Assert.Equal(1, item.AvailableSeats);
    }

    [Fact]
    public async Task SearchQuickSlots_CapsResultsAtTwenty()
    {
        for (var i = 0; i < 25; i++)
        {
            await AddSlotAsync(300 + i, new DateTime(2026, 11, 3, 7, 0, 0).AddMinutes(i * 5), capacity: 1);
        }

        var result = await _service.SearchQuickSlotsAsync(1, new QuickSlotSearchRequest { DateOption = "tomorrow" });

        Assert.Equal(AppointmentQuickSlotService.MaxResults, result.Count);
    }

    [Fact]
    public async Task SearchQuickSlots_InvalidDateOption_ThrowsValidation()
    {
        await Assert.ThrowsAsync<ValidationException>(() => _service.SearchQuickSlotsAsync(
            1,
            new QuickSlotSearchRequest { DateOption = "next-month" }));
    }

    [Fact]
    public async Task SearchQuickSlots_NonPositiveUser_ThrowsUnauthorized()
    {
        await Assert.ThrowsAsync<UnauthorizedAccessException>(() => _service.SearchQuickSlotsAsync(
            0,
            new QuickSlotSearchRequest { DateOption = "today" }));
    }

    [Fact]
    public void ParseOptionalId_HandlesNumericAllEmptyAndSlug()
    {
        Assert.Equal(12L, AppointmentQuickSlotService.ParseOptionalId("12"));
        Assert.Null(AppointmentQuickSlotService.ParseOptionalId("all"));
        Assert.Null(AppointmentQuickSlotService.ParseOptionalId(""));
        Assert.Null(AppointmentQuickSlotService.ParseOptionalId("gastro"));
        Assert.Null(AppointmentQuickSlotService.ParseOptionalId("0"));
        Assert.Null(AppointmentQuickSlotService.ParseOptionalId("-3"));
    }

    private async Task AddSlotAsync(
        long id,
        DateTime startsAt,
        int capacity,
        long serviceId = 1,
        long doctorId = 1,
        long roomId = 1,
        string status = "OPEN")
    {
        _db.ExaminationSlots.Add(new ExaminationSlot
        {
            Id = id,
            ServiceId = serviceId,
            DoctorId = doctorId,
            RoomId = roomId,
            StartsAt = startsAt,
            EndsAt = startsAt.AddMinutes(30),
            Capacity = capacity,
            Status = status,
        });
        await _db.SaveChangesAsync();
    }

    private async Task AddAppointmentForSlotAsync(long appointmentId, long slotId, string status)
    {
        _db.Appointments.Add(new Appointment
        {
            Id = appointmentId,
            PatientId = 1,
            SlotId = slotId,
            AppointmentCode = $"APT-{appointmentId}",
            Status = status,
        });
        await _db.SaveChangesAsync();
    }
}
