using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using MedFlow.Application.DTOs.Reception;
using MedFlow.Application.Interfaces.Services;
using MedFlow.Application.Services.Appointments;
using MedFlow.Application.Services.Reception;
using MedFlow.Domain.Entities;
using MedFlow.IntegrationTests.Auth;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;

namespace MedFlow.IntegrationTests.Reception;

/// <summary>
/// 3 endpoint lễ tân đổi ca / huỷ tại quầy — real PostgreSQL (medflow_test).
/// Mỗi test tự tạo dữ liệu unique và dọn sạch trong finally; không hard-code id nghiệp vụ.
/// </summary>
public sealed class ReceptionAppointmentReassignEndpointTests : AuthTestBase
{
    private const string Route = "/api/v1/reception/appointments";
    private const long ReceptionUserId = 5;
    private const string ReceptionEmail = "reception01@medflow.test";

    private readonly List<long> _appointmentIds = [];
    private readonly List<long> _slotIds = [];
    private readonly List<long> _patientIds = [];
    private readonly List<long> _doctorIds = [];
    private readonly List<long> _staffIds = [];
    private readonly List<long> _hospitalIds = [];
    private readonly List<long> _serviceIds = [];

    public ReceptionAppointmentReassignEndpointTests(TestWebAppFactory factory)
        : base(factory)
    {
    }

    // =========================================================================
    // alternative-slots
    // =========================================================================

    [Fact]
    public async Task AlternativeSlots_ReturnsSameServiceSameDayOtherDoctor_AndExcludesInactiveOrFull()
    {
        if (!await DatabaseAvailableAsync())
        {
            return;
        }

        try
        {
            var seed = await ResolveSeedAsync();
            var patientId = await CreatePatientAsync();
            var day = FutureDay();
            var start = day.AddHours(13);

            var sourceSlotId = await CreateSlotAsync(
                seed.ServiceId, seed.Doctor1Id, seed.Room1Id, start, capacity: 5);
            var sourceAppointmentId = await CreateAppointmentAsync(
                patientId, sourceSlotId, "BOOKED", appointmentCode: UniqueCode("APT-REAS"));

            var targetSlotId = await CreateSlotAsync(
                seed.ServiceId, seed.Doctor2Id, seed.Room2Id, start.AddMinutes(30), capacity: 2);

            var fullSlotId = await CreateSlotAsync(
                seed.ServiceId, seed.Doctor2Id, seed.Room2Id, start.AddMinutes(60), capacity: 1);
            await CreateAppointmentAsync(
                patientId, fullSlotId, "BOOKED", appointmentCode: UniqueCode("APT-REAS"));

            var otherServiceSlotId = await CreateSlotAsync(
                seed.OtherServiceId, seed.Doctor2Id, seed.Room2Id, start.AddMinutes(90), capacity: 3);

            var inactiveDoctorId = await CreateInactiveDoctorAsync(seed);
            var inactiveSlotId = await CreateSlotAsync(
                seed.ServiceId, inactiveDoctorId, seed.Room2Id, start.AddMinutes(120), capacity: 3);

            using var request = AuthedGet($"{Route}/{sourceAppointmentId}/alternative-slots");
            var response = await Client.SendAsync(request);
            Assert.Equal(HttpStatusCode.OK, response.StatusCode);

            var slots = await response.Content.ReadFromJsonAsync<List<ReceptionAlternativeSlotDto>>();
            Assert.NotNull(slots);
            var target = Assert.Single(slots!, s => s.SlotId == targetSlotId);
            Assert.Equal(seed.Doctor2Id, target.DoctorId);
            Assert.Equal(2, target.RemainingSlots);
            Assert.DoesNotContain(slots!, s => s.SlotId == fullSlotId);
            Assert.DoesNotContain(slots!, s => s.SlotId == otherServiceSlotId);
            Assert.DoesNotContain(slots!, s => s.SlotId == inactiveSlotId);
            Assert.DoesNotContain(slots!, s => s.DoctorId == seed.Doctor1Id);
            Assert.DoesNotContain(slots!, s => s.DoctorId == inactiveDoctorId);
        }
        finally
        {
            await CleanupAsync();
        }
    }

    // =========================================================================
    // reassign-slot
    // =========================================================================

    [Fact]
    public async Task ReassignSlot_HappyPath_MovesBookingClearsMarkerAndAudits()
    {
        if (!await DatabaseAvailableAsync())
        {
            return;
        }

        try
        {
            var seed = await ResolveSeedAsync();
            var patientId = await CreatePatientAsync();
            var day = FutureDay();
            var start = day.AddHours(13);

            var sourceSlotId = await CreateSlotAsync(
                seed.ServiceId, seed.Doctor1Id, seed.Room1Id, start, capacity: 5);
            var sourceAppointmentId = await CreateAppointmentAsync(
                patientId,
                sourceSlotId,
                "BOOKED",
                appointmentCode: UniqueCode("APT-REAS"),
                receptionNote: "Ghi chú cũ | [RESCHEDULE_REQUIRED] Khung giờ đã đóng — cần dời lịch.");

            var targetSlotId = await CreateSlotAsync(
                seed.ServiceId, seed.Doctor2Id, seed.Room2Id, start.AddMinutes(30), capacity: 1);

            using var request = AuthedPost(
                $"{Route}/{sourceAppointmentId}/reassign-slot",
                new { targetSlotId = targetSlotId, reason = "Bác sĩ Đức nghỉ đột xuất" });
            var response = await Client.SendAsync(request);
            Assert.Equal(HttpStatusCode.OK, response.StatusCode);

            var dto = await response.Content.ReadFromJsonAsync<ReceptionReassignSlotResponseDto>();
            Assert.NotNull(dto);
            Assert.Equal(sourceAppointmentId, dto!.AppointmentId);
            Assert.Equal(targetSlotId, dto.NewSlotId);
            Assert.Equal(seed.Doctor2Id, dto.DoctorId);
            Assert.NotEqual(0, dto.NewAppointmentId);
            Assert.StartsWith("APT-", dto.NewAppointmentCode);

            var source = await Db.Appointments.AsNoTracking().SingleAsync(a => a.Id == sourceAppointmentId);
            Assert.Equal("CANCELLED", source.Status);
            Assert.Equal("Bác sĩ Đức nghỉ đột xuất", source.CancellationReason);
            Assert.Equal("Ghi chú cũ", source.ReceptionNote);
            Assert.DoesNotContain("[RESCHEDULE_REQUIRED]", source.ReceptionNote, StringComparison.OrdinalIgnoreCase);

            var replacement = await Db.Appointments.AsNoTracking().SingleAsync(a => a.Id == dto.NewAppointmentId);
            Assert.Equal(targetSlotId, replacement.SlotId);
            Assert.Equal(sourceAppointmentId, replacement.RescheduledFromAppointmentId);
            Assert.Equal("BOOKED", replacement.Status);

            var audit = await Db.AuditLogs.AsNoTracking().SingleAsync(a =>
                a.Action == ReceptionAppointmentReassignService.ReassignedAtReceptionAuditAction &&
                a.EntityType == "APPOINTMENT" &&
                a.EntityId == sourceAppointmentId.ToString());
            Assert.Equal(ReceptionUserId, audit.ActorUserId);
            Assert.Contains("Bác sĩ Đức nghỉ đột xuất", audit.Reason);

            var notification = await Db.Notifications.AsNoTracking().SingleAsync(n =>
                n.NotificationType == Notification.TypeAppointmentRescheduled &&
                n.AppointmentId == dto.NewAppointmentId);
            Assert.Contains(dto.NewAppointmentCode, notification.Subject);
        }
        finally
        {
            await CleanupAsync();
        }
    }

    [Fact]
    public async Task ReassignSlot_FullTargetSlot_Returns409()
    {
        if (!await DatabaseAvailableAsync())
        {
            return;
        }

        try
        {
            var seed = await ResolveSeedAsync();
            var patientId = await CreatePatientAsync();
            var day = FutureDay();
            var start = day.AddHours(13);

            var sourceSlotId = await CreateSlotAsync(
                seed.ServiceId, seed.Doctor1Id, seed.Room1Id, start, capacity: 5);
            var sourceAppointmentId = await CreateAppointmentAsync(
                patientId, sourceSlotId, "BOOKED", appointmentCode: UniqueCode("APT-REAS"));

            var fullSlotId = await CreateSlotAsync(
                seed.ServiceId, seed.Doctor2Id, seed.Room2Id, start.AddMinutes(30), capacity: 1);
            await CreateAppointmentAsync(
                patientId, fullSlotId, "BOOKED", appointmentCode: UniqueCode("APT-REAS"));

            using var request = AuthedPost(
                $"{Route}/{sourceAppointmentId}/reassign-slot",
                new { targetSlotId = fullSlotId, reason = "Bác sĩ nghỉ, chuyển ca" });
            var response = await Client.SendAsync(request);
            Assert.Equal(HttpStatusCode.Conflict, response.StatusCode);

            var problem = await response.Content.ReadFromJsonAsync<ProblemDetails>();
            Assert.Contains("đủ chỗ", problem!.Detail, StringComparison.Ordinal);
            Assert.Equal("REASSIGN_SLOT_FULL", problem.Extensions["code"]!.ToString());
            var source = await Db.Appointments.AsNoTracking().SingleAsync(a => a.Id == sourceAppointmentId);
            Assert.Equal("BOOKED", source.Status);
        }
        finally
        {
            await CleanupAsync();
        }
    }

    [Fact]
    public async Task ReassignSlot_DifferentService_Returns400()
    {
        if (!await DatabaseAvailableAsync())
        {
            return;
        }

        try
        {
            var seed = await ResolveSeedAsync();
            var patientId = await CreatePatientAsync();
            var day = FutureDay();
            var start = day.AddHours(13);

            var sourceSlotId = await CreateSlotAsync(
                seed.ServiceId, seed.Doctor1Id, seed.Room1Id, start, capacity: 5);
            var sourceAppointmentId = await CreateAppointmentAsync(
                patientId, sourceSlotId, "BOOKED", appointmentCode: UniqueCode("APT-REAS"));

            var otherServiceSlotId = await CreateSlotAsync(
                seed.OtherServiceId, seed.Doctor2Id, seed.Room2Id, start.AddMinutes(30), capacity: 3);

            using var request = AuthedPost(
                $"{Route}/{sourceAppointmentId}/reassign-slot",
                new { targetSlotId = otherServiceSlotId, reason = "Bác sĩ nghỉ, chuyển ca" });
            var response = await Client.SendAsync(request);
            Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);

            var problem = await response.Content.ReadFromJsonAsync<ProblemDetails>();
            Assert.Contains("cùng dịch vụ", problem!.Detail, StringComparison.Ordinal);
            Assert.Equal("REASSIGN_DIFFERENT_SERVICE", problem.Extensions["code"]!.ToString());
        }
        finally
        {
            await CleanupAsync();
        }
    }

    [Fact]
    public async Task ReassignSlot_DifferentDay_Returns400()
    {
        if (!await DatabaseAvailableAsync())
        {
            return;
        }

        try
        {
            var seed = await ResolveSeedAsync();
            var patientId = await CreatePatientAsync();
            var day = FutureDay();
            var start = day.AddHours(13);

            var sourceSlotId = await CreateSlotAsync(
                seed.ServiceId, seed.Doctor1Id, seed.Room1Id, start, capacity: 5);
            var sourceAppointmentId = await CreateAppointmentAsync(
                patientId, sourceSlotId, "BOOKED", appointmentCode: UniqueCode("APT-REAS"));

            var nextDaySlotId = await CreateSlotAsync(
                seed.ServiceId, seed.Doctor2Id, seed.Room2Id, start.AddDays(1), capacity: 3);

            using var request = AuthedPost(
                $"{Route}/{sourceAppointmentId}/reassign-slot",
                new { targetSlotId = nextDaySlotId, reason = "Bác sĩ nghỉ, chuyển ca" });
            var response = await Client.SendAsync(request);
            Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);

            var problem = await response.Content.ReadFromJsonAsync<ProblemDetails>();
            Assert.Contains("cùng ngày", problem!.Detail, StringComparison.Ordinal);
            Assert.Equal("REASSIGN_DIFFERENT_DAY", problem.Extensions["code"]!.ToString());
        }
        finally
        {
            await CleanupAsync();
        }
    }

    // =========================================================================
    // cancel
    // =========================================================================

    [Fact]
    public async Task CancelAtReception_HappyPath_ReleasesSlotAuditsAndNotifies()
    {
        if (!await DatabaseAvailableAsync())
        {
            return;
        }

        try
        {
            var seed = await ResolveSeedAsync();
            var patientId = await CreatePatientAsync();
            var day = FutureDay();
            var start = day.AddHours(13);

            var slotId = await CreateSlotAsync(
                seed.ServiceId, seed.Doctor1Id, seed.Room1Id, start, capacity: 5);
            var appointmentId = await CreateAppointmentAsync(
                patientId, slotId, "BOOKED", appointmentCode: UniqueCode("APT-REAS"));

            using var request = AuthedPost(
                $"{Route}/{appointmentId}/cancel",
                new ReceptionCancelAppointmentRequest("Bệnh nhân không đồng ý ca thay thế"));
            var response = await Client.SendAsync(request);
            Assert.Equal(HttpStatusCode.OK, response.StatusCode);

            var dto = await response.Content.ReadFromJsonAsync<ReceptionCancelAppointmentResponseDto>();
            Assert.NotNull(dto);
            Assert.Equal(appointmentId, dto!.AppointmentId);
            Assert.Equal("CANCELLED", dto.Status);
            Assert.Equal("Bệnh nhân không đồng ý ca thay thế", dto.Reason);

            var stored = await Db.Appointments.AsNoTracking().SingleAsync(a => a.Id == appointmentId);
            Assert.Equal("CANCELLED", stored.Status);
            Assert.Equal("Bệnh nhân không đồng ý ca thay thế", stored.CancellationReason);
            Assert.Equal(ReceptionUserId, stored.CancelledByUserId);

            var audit = await Db.AuditLogs.AsNoTracking().SingleAsync(a =>
                a.Action == AppointmentCancelService.CancelledAtReceptionAuditAction &&
                a.EntityType == "APPOINTMENT" &&
                a.EntityId == appointmentId.ToString());
            Assert.Equal(ReceptionUserId, audit.ActorUserId);

            Assert.Single(await Db.Notifications.AsNoTracking().Where(n =>
                n.NotificationType == Notification.TypeAppointmentCancelled &&
                n.AppointmentId == appointmentId).ToListAsync());
        }
        finally
        {
            await CleanupAsync();
        }
    }

    [Fact]
    public async Task CancelAtReception_CheckedInAppointment_Returns409()
    {
        if (!await DatabaseAvailableAsync())
        {
            return;
        }

        try
        {
            var seed = await ResolveSeedAsync();
            var patientId = await CreatePatientAsync();
            var day = FutureDay();

            var slotId = await CreateSlotAsync(
                seed.ServiceId, seed.Doctor1Id, seed.Room1Id, day.AddHours(13), capacity: 5);
            var appointmentId = await CreateAppointmentAsync(
                patientId, slotId, "CHECKED_IN", appointmentCode: UniqueCode("APT-REAS"));

            using var request = AuthedPost(
                $"{Route}/{appointmentId}/cancel",
                new ReceptionCancelAppointmentRequest("Bệnh nhân không đồng ý ca thay thế"));
            var response = await Client.SendAsync(request);
            Assert.Equal(HttpStatusCode.Conflict, response.StatusCode);

            var problem = await response.Content.ReadFromJsonAsync<ProblemDetails>();
            Assert.Equal("CANCEL_CHECKED_IN", problem!.Extensions["code"]!.ToString());
        }
        finally
        {
            await CleanupAsync();
        }
    }

    [Fact]
    public async Task CancelAtReception_MissingReason_Returns400()
    {
        if (!await DatabaseAvailableAsync())
        {
            return;
        }

        try
        {
            var seed = await ResolveSeedAsync();
            var patientId = await CreatePatientAsync();
            var day = FutureDay();

            var slotId = await CreateSlotAsync(
                seed.ServiceId, seed.Doctor1Id, seed.Room1Id, day.AddHours(13), capacity: 5);
            var appointmentId = await CreateAppointmentAsync(
                patientId, slotId, "BOOKED", appointmentCode: UniqueCode("APT-REAS"));

            using var request = AuthedPost($"{Route}/{appointmentId}/cancel", new { });
            var response = await Client.SendAsync(request);
            Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);

            var problem = await response.Content.ReadFromJsonAsync<ProblemDetails>();
            Assert.Equal("CANCEL_REASON_REQUIRED", problem!.Extensions["code"]!.ToString());
        }
        finally
        {
            await CleanupAsync();
        }
    }

    // =========================================================================
    // no-leak cross hospital
    // =========================================================================

    [Fact]
    public async Task CrossHospitalAppointment_Returns404ForAlternativesAndCancel()
    {
        if (!await DatabaseAvailableAsync())
        {
            return;
        }

        try
        {
            var otherHospital = new Hospital
            {
                HospitalCode = UniqueCode("HOSP-REAS"),
                Name = "Cơ sở khác (test)",
                IsActive = true,
            };
            Db.Hospitals.Add(otherHospital);
            await Db.SaveChangesAsync();
            _hospitalIds.Add(otherHospital.Id);

            var otherService = new Service
            {
                HospitalId = otherHospital.Id,
                ServiceCode = UniqueCode("EX-REAS"),
                Name = "Dịch vụ cơ sở khác",
                ServiceType = "EXAMINATION",
                IsActive = true,
            };
            Db.Services.Add(otherService);
            await Db.SaveChangesAsync();
            _serviceIds.Add(otherService.Id);

            var patientId = await CreatePatientAsync();
            // One FutureDay() call: two calls can land on different random days and yield ends_at < starts_at.
            var crossHospitalStart = FutureDay().AddHours(13);
            var slot = new ExaminationSlot
            {
                ServiceId = otherService.Id,
                StartsAt = crossHospitalStart,
                EndsAt = crossHospitalStart.AddMinutes(30),
                Capacity = 5,
                Status = "OPEN",
            };
            Db.ExaminationSlots.Add(slot);
            await Db.SaveChangesAsync();
            _slotIds.Add(slot.Id);

            var appointmentId = await CreateAppointmentAsync(
                patientId, slot.Id, "BOOKED", appointmentCode: UniqueCode("APT-REAS"));

            using var altRequest = AuthedGet($"{Route}/{appointmentId}/alternative-slots");
            var altResponse = await Client.SendAsync(altRequest);
            Assert.Equal(HttpStatusCode.NotFound, altResponse.StatusCode);
            var altProblem = await altResponse.Content.ReadFromJsonAsync<ProblemDetails>();
            Assert.Equal("APPOINTMENT_NOT_FOUND", altProblem!.Extensions["code"]!.ToString());

            using var cancelRequest = AuthedPost(
                $"{Route}/{appointmentId}/cancel",
                new ReceptionCancelAppointmentRequest("Bệnh nhân không đồng ý ca thay thế"));
            var cancelResponse = await Client.SendAsync(cancelRequest);
            Assert.Equal(HttpStatusCode.NotFound, cancelResponse.StatusCode);
            var cancelProblem = await cancelResponse.Content.ReadFromJsonAsync<ProblemDetails>();
            Assert.Equal("APPOINTMENT_NOT_FOUND", cancelProblem!.Extensions["code"]!.ToString());
        }
        finally
        {
            await CleanupAsync();
        }
    }

    // =========================================================================
    // Helpers
    // =========================================================================

    private sealed record SeedIds(
        long ServiceId,
        long OtherServiceId,
        long Doctor1Id,
        long Doctor2Id,
        long Room1Id,
        long Room2Id,
        long HospitalId);

    private async Task<bool> DatabaseAvailableAsync()
    {
        try
        {
            return await Db.Database.CanConnectAsync();
        }
        catch
        {
            return false;
        }
    }

    private async Task<SeedIds> ResolveSeedAsync()
    {
        var staff = await Db.Staff.AsNoTracking().SingleAsync(s => s.UserId == ReceptionUserId);
        var hospitalId = staff.HospitalId!.Value;

        var doctor1Id = await Db.Doctors.AsNoTracking()
            .Where(d => d.DoctorCode == "DOC-001")
            .Select(d => d.Id)
            .SingleAsync();
        var doctor2Id = await Db.Doctors.AsNoTracking()
            .Where(d => d.DoctorCode == "DOC-003")
            .Select(d => d.Id)
            .SingleAsync();

        var serviceId = await Db.Services.AsNoTracking()
            .Where(s => s.ServiceCode == "EX-GI-01" && s.HospitalId == hospitalId)
            .Select(s => s.Id)
            .SingleAsync();
        var otherServiceId = await Db.Services.AsNoTracking()
            .Where(s => s.ServiceCode == "EX-GI-02" && s.HospitalId == hospitalId)
            .Select(s => s.Id)
            .SingleAsync();

        var room1Id = await Db.HospitalRooms.AsNoTracking()
            .Where(r => r.RoomCode == "RM-001" && r.HospitalId == hospitalId)
            .Select(r => r.Id)
            .SingleAsync();
        var room2Id = await Db.HospitalRooms.AsNoTracking()
            .Where(r => r.RoomCode == "RM-002" && r.HospitalId == hospitalId)
            .Select(r => r.Id)
            .SingleAsync();

        return new SeedIds(serviceId, otherServiceId, doctor1Id, doctor2Id, room1Id, room2Id, hospitalId);
    }

    private static DateTime FutureDay()
        => DateOnly.FromDateTime(AppointmentBookingRules.GetVietnamNow(TimeProvider.System))
            .AddDays(2 + Random.Shared.Next(0, 20))
            .ToDateTime(TimeOnly.MinValue);

    private static string UniqueCode(string prefix)
        => $"{prefix}-{Guid.NewGuid():N}".Substring(0, Math.Min(40, prefix.Length + 25))
            .ToUpperInvariant();

    private async Task<long> CreatePatientAsync()
    {
        var patient = new Patient
        {
            PatientCode = UniqueCode("PAT-REAS"),
            FullName = "Bệnh nhân Reassign",
            DateOfBirth = new DateOnly(1985, 3, 3),
            Gender = "MALE",
            Email = $"reassign-{Guid.NewGuid():N}@medflow.test",
            Status = "ACTIVE",
        };
        Db.Patients.Add(patient);
        await Db.SaveChangesAsync();
        _patientIds.Add(patient.Id);
        return patient.Id;
    }

    private async Task<long> CreateSlotAsync(
        long serviceId,
        long? doctorId,
        long roomId,
        DateTime startsAt,
        int capacity)
    {
        // The unique indexes are (doctor_id, starts_at) and (room_id, starts_at) with status <> 'CLOSED'.
        // 50 whole seconds of entropy collided across parallel test classes sharing the seed doctors/rooms;
        // sub-minute ticks keep the 30-minute spacing used by assertions while making a clash negligible.
        var uniqueStart = startsAt.AddTicks(Random.Shared.NextInt64(0, TimeSpan.TicksPerMinute));
        var slot = new ExaminationSlot
        {
            ServiceId = serviceId,
            DoctorId = doctorId,
            RoomId = roomId,
            StartsAt = uniqueStart,
            EndsAt = uniqueStart.AddMinutes(30),
            Capacity = capacity,
            Status = "OPEN",
        };
        Db.ExaminationSlots.Add(slot);
        await Db.SaveChangesAsync();
        _slotIds.Add(slot.Id);
        return slot.Id;
    }

    private async Task<long> CreateAppointmentAsync(
        long patientId,
        long slotId,
        string status,
        string appointmentCode,
        string? receptionNote = null)
    {
        var appointment = new Appointment
        {
            AppointmentCode = appointmentCode,
            PatientId = patientId,
            SlotId = slotId,
            BookingChannel = "ONLINE",
            Status = status,
            BookedByUserId = ReceptionUserId,
            BookedAt = AppointmentBookingRules.GetVietnamNow(TimeProvider.System).AddDays(-1),
            ReceptionNote = receptionNote,
        };
        Db.Appointments.Add(appointment);
        await Db.SaveChangesAsync();
        _appointmentIds.Add(appointment.Id);
        return appointment.Id;
    }

    private async Task<long> CreateInactiveDoctorAsync(SeedIds seed)
    {
        var staff = new Staff
        {
            HospitalId = seed.HospitalId,
            DepartmentId = null,
            StaffCode = UniqueCode("STF-REAS"),
            FullName = "BS Ngưng Hoạt Động",
            Status = "ACTIVE",
        };
        Db.Staff.Add(staff);
        await Db.SaveChangesAsync();
        _staffIds.Add(staff.Id);

        var doctor = new Doctor
        {
            StaffId = staff.Id,
            HospitalId = seed.HospitalId,
            DoctorCode = UniqueCode("DOC-REAS"),
            IsActive = false,
        };
        Db.Doctors.Add(doctor);
        await Db.SaveChangesAsync();
        _doctorIds.Add(doctor.Id);

        Db.DoctorServiceAuthorizations.Add(new DoctorServiceAuthorization
        {
            DoctorId = doctor.Id,
            ServiceId = seed.ServiceId,
            IsActive = true,
        });
        await Db.SaveChangesAsync();
        return doctor.Id;
    }

    private string GenerateToken(long userId, string email, string role)
    {
        using var scope = Factory.Services.CreateScope();
        var jwtService = scope.ServiceProvider.GetRequiredService<IJwtTokenService>();
        var user = new User { Id = userId, Email = email };
        return jwtService.GenerateAccessToken(user, [role]).AccessToken;
    }

    private HttpRequestMessage AuthedGet(string url)
    {
        var request = new HttpRequestMessage(HttpMethod.Get, url);
        request.Headers.Authorization = new AuthenticationHeaderValue(
            "Bearer", GenerateToken(ReceptionUserId, ReceptionEmail, "RECEPTION"));
        return request;
    }

    private HttpRequestMessage AuthedPost(string url, object payload)
    {
        var request = new HttpRequestMessage(HttpMethod.Post, url)
        {
            Content = JsonContent.Create(payload),
        };
        request.Headers.Authorization = new AuthenticationHeaderValue(
            "Bearer", GenerateToken(ReceptionUserId, ReceptionEmail, "RECEPTION"));
        return request;
    }

    private async Task CleanupAsync()
    {
        using var scope = Factory.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<MedFlow.Infrastructure.Persistence.MedFlowDbContext>();

        var appointmentIds = _appointmentIds.Distinct().ToList();
        if (appointmentIds.Count > 0)
        {
            var replacementIds = await db.Appointments
                .Where(a => a.RescheduledFromAppointmentId != null &&
                            appointmentIds.Contains(a.RescheduledFromAppointmentId.Value))
                .Select(a => a.Id)
                .ToListAsync();
            appointmentIds.AddRange(replacementIds);
            appointmentIds = appointmentIds.Distinct().ToList();
        }

        var appointmentIdStrings = appointmentIds.Select(id => id.ToString()).ToList();

        if (appointmentIds.Count > 0)
        {
            await db.Notifications.Where(n => n.AppointmentId != null && appointmentIds.Contains(n.AppointmentId.Value))
                .ExecuteDeleteAsync();
            await db.QueueEntries.Where(q => q.AppointmentId != null && appointmentIds.Contains(q.AppointmentId.Value))
                .ExecuteDeleteAsync();
            await db.Visits.Where(v => v.AppointmentId != null && appointmentIds.Contains(v.AppointmentId.Value))
                .ExecuteDeleteAsync();
            await db.AuditLogs.Where(a =>
                    a.EntityType == "APPOINTMENT" && a.EntityId != null && appointmentIdStrings.Contains(a.EntityId))
                .ExecuteDeleteAsync();
            await db.Appointments.Where(a => appointmentIds.Contains(a.Id)).ExecuteDeleteAsync();
        }

        if (_slotIds.Count > 0)
        {
            await db.ExaminationSlots.Where(s => _slotIds.Contains(s.Id)).ExecuteDeleteAsync();
        }

        if (_doctorIds.Count > 0)
        {
            await db.DoctorServiceAuthorizations.Where(a => _doctorIds.Contains(a.DoctorId)).ExecuteDeleteAsync();
            await db.Doctors.Where(d => _doctorIds.Contains(d.Id)).ExecuteDeleteAsync();
        }

        if (_staffIds.Count > 0)
        {
            await db.Staff.Where(s => _staffIds.Contains(s.Id)).ExecuteDeleteAsync();
        }

        if (_serviceIds.Count > 0)
        {
            await db.Services.Where(s => _serviceIds.Contains(s.Id)).ExecuteDeleteAsync();
        }

        if (_hospitalIds.Count > 0)
        {
            await db.Hospitals.Where(h => _hospitalIds.Contains(h.Id)).ExecuteDeleteAsync();
        }

        if (_patientIds.Count > 0)
        {
            await db.Patients.Where(p => _patientIds.Contains(p.Id)).ExecuteDeleteAsync();
        }
    }
}
