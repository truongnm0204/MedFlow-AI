using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.Json;
using MedFlow.Application.DTOs.Reception;
using MedFlow.Application.DTOs.Scan;
using MedFlow.Application.Interfaces.Persistence;
using MedFlow.Application.Interfaces.Services;
using MedFlow.Application.Services.Appointments;
using MedFlow.Application.Services.Reception;
using MedFlow.Domain.Constants;
using MedFlow.Domain.Entities;
using MedFlow.Infrastructure.Persistence;
using MedFlow.IntegrationTests.Auth;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;

namespace MedFlow.IntegrationTests.Reception;

/// <summary>
/// GET /api/v1/reception/appointments/{idOrCode} — real PostgreSQL (medflow_test).
/// Mỗi test tự tạo/cụm dữ liệu riêng và dọn sạch trong finally; không dựa vào demo rows.
/// </summary>
public sealed class ReceptionAppointmentDetailEndpointTests : AuthTestBase
{
    private const string ReceptionEmail = "reception01@medflow.test";
    private const string Route = "/api/v1/reception/appointments";
    private static int _nextAfternoonSlotOffset;

    public ReceptionAppointmentDetailEndpointTests(TestWebAppFactory factory)
        : base(factory)
    {
    }

    // =========================================================================
    // Authz
    // =========================================================================

    [Fact]
    public async Task GetAppointmentDetail_NoToken_Returns401()
    {
        var response = await Client.GetAsync($"{Route}/APT-DOES-NOT-EXIST");
        Assert.Equal(HttpStatusCode.Unauthorized, response.StatusCode);
    }

    [Theory]
    [InlineData("PATIENT", 1L, "patient01@medflow.test")]
    [InlineData("DOCTOR", 3L, "doctor01@medflow.test")]
    [InlineData("DIAGNOSTIC_STAFF", 7L, "diagnostic_staff01@medflow.test")]
    [InlineData("PHARMACY_STAFF", 9L, "pharmacy_staff01@medflow.test")]
    public async Task GetAppointmentDetail_UnauthorizedRole_Returns403(
        string role,
        long userId,
        string email)
    {
        using var request = AuthedGet(
            $"{Route}/APT-DOES-NOT-EXIST",
            userId,
            email,
            role);
        var response = await Client.SendAsync(request);

        Assert.Equal(HttpStatusCode.Forbidden, response.StatusCode);
    }

    [Fact]
    public async Task GetAppointmentDetail_MissingPatientCheckinPermission_Returns403()
    {
        if (!await DatabaseAvailableAsync())
        {
            return;
        }

        var receptionRoleId = await Db.Roles.AsNoTracking()
            .Where(r => r.Code == RoleNames.Reception)
            .Select(r => r.Id)
            .SingleAsync();
        var permissionId = await Db.Permissions.AsNoTracking()
            .Where(p => p.Code == PermissionCodes.PatientCheckin)
            .Select(p => p.Id)
            .SingleAsync();

        await Db.Database.ExecuteSqlInterpolatedAsync(
            $"DELETE FROM \"role_permissions\" WHERE \"role_id\" = {receptionRoleId} AND \"permission_id\" = {permissionId}");
        try
        {
            using var request = AuthedGet($"{Route}/APT-DOES-NOT-EXIST");
            var response = await Client.SendAsync(request);
            Assert.Equal(HttpStatusCode.Forbidden, response.StatusCode);

            var problem = await response.Content.ReadFromJsonAsync<ProblemDetails>();
            Assert.NotNull(problem);
            Assert.Equal(403, problem.Status);
            Assert.Contains("chưa được cấp quyền tiếp nhận bệnh nhân", problem.Detail, StringComparison.Ordinal);
        }
        finally
        {
            await Db.Database.ExecuteSqlInterpolatedAsync(
                $"INSERT INTO \"role_permissions\" (\"role_id\", \"permission_id\") VALUES ({receptionRoleId}, {permissionId}) ON CONFLICT DO NOTHING");
        }
    }

    // =========================================================================
    // Happy path + masking + audit
    // =========================================================================

    [Fact]
    public async Task GetAppointmentDetail_ReceptionOwnHospital_Returns200WithCheckInFieldsAndLast4Identity()
    {
        if (!await DatabaseAvailableAsync())
        {
            return;
        }

        Fixture? fixture = null;
        try
        {
            fixture = await CreateFixtureAsync(identityVerified: true);

            using var request = AuthedGet($"{Route}/{fixture.AppointmentCode}");
            var response = await Client.SendAsync(request);

            Assert.Equal(HttpStatusCode.OK, response.StatusCode);
            var dto = await response.Content.ReadFromJsonAsync<ReceptionAppointmentDetailDto>();
            Assert.NotNull(dto);

            Assert.Equal(fixture.AppointmentId, dto.AppointmentId);
            Assert.Equal(fixture.AppointmentCode, dto.AppointmentCode);
            Assert.Equal(fixture.PatientCode, dto.PatientCode);
            Assert.Equal("Bệnh nhân Reception Detail", dto.PatientName);
            Assert.Equal("MALE", dto.Gender);
            Assert.Equal(1988, dto.BirthYear);
            Assert.Equal(new DateOnly(1988, 4, 12), dto.DateOfBirth);
            Assert.Equal("********2345", dto.IdentityCard);
            Assert.Equal("Đau thượng vị", dto.Reason);
            Assert.Equal("0909888777", dto.PhoneNumber);
            Assert.Equal("BS Nguyễn Minh Đức", dto.DoctorName);
            Assert.Equal("Khoa Tiêu hóa", dto.Department);
            Assert.Equal("Khám Tiêu hóa 101", dto.RoomName);
            Assert.NotNull(dto.ScheduledAt);
            Assert.Matches(@"^\d{2}:\d{2} - \d{2}:\d{2}$", dto.TimeRange);
            Assert.Equal(DateOnly.FromDateTime(dto.ScheduledAt!.Value), dto.AppointmentDate);
            Assert.Equal("BOOKED", dto.Status);
            Assert.False(dto.RescheduleRequired);
            // Default policy 120 phút: mở check-in trước giờ hẹn 2 tiếng.
            Assert.Equal(fixture.SlotStartsAt!.Value.AddMinutes(-120), dto.CheckInOpensAt);

            // Alias: id số cũng resolve đúng lịch hẹn.
            using var byIdRequest = AuthedGet($"{Route}/{fixture.AppointmentId}");
            var byIdResponse = await Client.SendAsync(byIdRequest);
            Assert.Equal(HttpStatusCode.OK, byIdResponse.StatusCode);

            var audits = await Db.AuditLogs.AsNoTracking()
                .Where(a => a.Action == ReceptionAppointmentDetailService.ViewedAction
                    && a.EntityType == "APPOINTMENT"
                    && a.EntityId == fixture.AppointmentId.ToString())
                .ToListAsync();
            Assert.Equal(2, audits.Count);
            Assert.All(audits, a =>
            {
                Assert.Equal(5L, a.ActorUserId);
                Assert.Equal(1L, a.HospitalId);
            });
        }
        finally
        {
            if (fixture is not null)
            {
                await CleanupFixtureAsync(fixture, visitId: null, scanCode: null);
            }
        }
    }

    [Fact]
    public async Task GetAppointmentDetail_ReturnsLateAfterFromQueuePolicyAndSlotEndsAt()
    {
        if (!await DatabaseAvailableAsync())
        {
            return;
        }

        Fixture? fixture = null;
        try
        {
            fixture = await CreateFixtureAsync(identityVerified: true, queueGraceMinutes: 7);
            Assert.True(fixture.CreatedPolicyId.HasValue);
            Assert.NotNull(fixture.SlotStartsAt);

            using var request = AuthedGet($"{Route}/{fixture.AppointmentCode}");
            var response = await Client.SendAsync(request);
            Assert.Equal(HttpStatusCode.OK, response.StatusCode);
            var json = await response.Content.ReadAsStringAsync();
            using (var document = JsonDocument.Parse(json))
            {
                // Contract cho FE: camelCase đúng tên field mới.
                Assert.True(document.RootElement.TryGetProperty("lateAfter", out _));
                Assert.True(document.RootElement.TryGetProperty("slotEndsAt", out _));
            }

            var dto = JsonSerializer.Deserialize<ReceptionAppointmentDetailDto>(
                json,
                new JsonSerializerOptions(JsonSerializerDefaults.Web));
            Assert.NotNull(dto);
            Assert.Equal(fixture.SlotStartsAt.Value.AddMinutes(7), dto.LateAfter);
            Assert.Equal(fixture.SlotEndsAt, dto.SlotEndsAt);

            // Grace đổi trong policy → LateAfter đổi theo, không hard-code 15.
            var policy = await Db.HospitalPolicies
                .SingleAsync(p => p.Id == fixture.CreatedPolicyId.Value);
            policy.PolicyValue = """{"minutes":23}""";
            policy.PolicyVersion = (policy.PolicyVersion ?? 0) + 1;
            await Db.SaveChangesAsync();

            using var changedRequest = AuthedGet($"{Route}/{fixture.AppointmentCode}");
            var changedResponse = await Client.SendAsync(changedRequest);
            Assert.Equal(HttpStatusCode.OK, changedResponse.StatusCode);
            var changed = await changedResponse.Content.ReadFromJsonAsync<ReceptionAppointmentDetailDto>();
            Assert.NotNull(changed);
            Assert.Equal(fixture.SlotStartsAt.Value.AddMinutes(23), changed.LateAfter);
            Assert.Equal(fixture.SlotEndsAt, changed.SlotEndsAt);
        }
        finally
        {
            if (fixture is not null)
            {
                await CleanupFixtureAsync(fixture, visitId: null, scanCode: null);
            }
        }
    }

    [Fact]
    public async Task GetAppointmentDetail_ReturnsCheckInOpensAtFromPolicyAndTracksPolicyChange()
    {
        if (!await DatabaseAvailableAsync())
        {
            return;
        }

        Fixture? fixture = null;
        try
        {
            fixture = await CreateFixtureAsync(identityVerified: true, checkinEarlyMinutes: 90);
            Assert.NotNull(fixture.SlotStartsAt);
            long? policyId = fixture.CreatedCheckinPolicyId;
            Assert.True(policyId.HasValue);

            using var request = AuthedGet($"{Route}/{fixture.AppointmentCode}");
            var response = await Client.SendAsync(request);
            Assert.Equal(HttpStatusCode.OK, response.StatusCode);
            var json = await response.Content.ReadAsStringAsync();
            using (var document = JsonDocument.Parse(json))
            {
                // Contract cho FE: camelCase đúng tên field.
                Assert.True(document.RootElement.TryGetProperty("checkInOpensAt", out _));
            }

            var dto = JsonSerializer.Deserialize<ReceptionAppointmentDetailDto>(
                json,
                new JsonSerializerOptions(JsonSerializerDefaults.Web));
            Assert.NotNull(dto);
            Assert.Equal(fixture.SlotStartsAt.Value.AddMinutes(-90), dto.CheckInOpensAt);

            // Đổi policy N=90 → 30: cùng slot, checkInOpensAt lùi sát giờ hẹn hơn.
            var policy = await Db.HospitalPolicies
                .SingleAsync(p => p.Id == policyId!.Value);
            policy.PolicyValue = """{"minutes":30}""";
            policy.PolicyVersion = (policy.PolicyVersion ?? 0) + 1;
            await Db.SaveChangesAsync();

            using var changedRequest = AuthedGet($"{Route}/{fixture.AppointmentCode}");
            var changedResponse = await Client.SendAsync(changedRequest);
            Assert.Equal(HttpStatusCode.OK, changedResponse.StatusCode);
            var changed = await changedResponse.Content.ReadFromJsonAsync<ReceptionAppointmentDetailDto>();
            Assert.NotNull(changed);
            Assert.Equal(fixture.SlotStartsAt.Value.AddMinutes(-30), changed.CheckInOpensAt);
        }
        finally
        {
            if (fixture is not null)
            {
                await CleanupFixtureAsync(fixture, visitId: null, scanCode: null);
            }
        }
    }

    [Fact]
    public async Task GetAppointmentDetail_SlotWithoutStartsAt_ReturnsNullLateAfterButSlotEndsAt()
    {
        if (!await DatabaseAvailableAsync())
        {
            return;
        }

        Fixture? fixture = null;
        try
        {
            fixture = await CreateFixtureAsync(identityVerified: true, nullSlotStartsAt: true);

            using var request = AuthedGet($"{Route}/{fixture.AppointmentCode}");
            var response = await Client.SendAsync(request);
            Assert.Equal(HttpStatusCode.OK, response.StatusCode);
            var dto = await response.Content.ReadFromJsonAsync<ReceptionAppointmentDetailDto>();
            Assert.NotNull(dto);
            Assert.Null(dto.ScheduledAt);
            Assert.Null(dto.LateAfter);
            Assert.Equal(fixture.SlotEndsAt, dto.SlotEndsAt);
        }
        finally
        {
            if (fixture is not null)
            {
                await CleanupFixtureAsync(fixture, visitId: null, scanCode: null);
            }
        }
    }

    [Fact]
    public async Task GetAppointmentDetail_RescheduleRequiredNote_ReturnsRescheduleRequiredFlag()
    {
        if (!await DatabaseAvailableAsync())
        {
            return;
        }

        Fixture? fixture = null;
        try
        {
            fixture = await CreateFixtureAsync(identityVerified: true, rescheduleRequired: true);

            using var request = AuthedGet($"{Route}/{fixture.AppointmentCode}");
            var response = await Client.SendAsync(request);

            Assert.Equal(HttpStatusCode.OK, response.StatusCode);
            var dto = await response.Content.ReadFromJsonAsync<ReceptionAppointmentDetailDto>();
            Assert.NotNull(dto);
            Assert.True(dto.RescheduleRequired);
        }
        finally
        {
            if (fixture is not null)
            {
                await CleanupFixtureAsync(fixture, visitId: null, scanCode: null);
            }
        }
    }

    [Fact]
    public async Task GetAppointmentDetail_UnverifiedPatient_ReturnsNullIdentityCard()
    {
        if (!await DatabaseAvailableAsync())
        {
            return;
        }

        Fixture? fixture = null;
        try
        {
            fixture = await CreateFixtureAsync(identityVerified: false);

            using var request = AuthedGet($"{Route}/{fixture.AppointmentCode}");
            var response = await Client.SendAsync(request);

            Assert.Equal(HttpStatusCode.OK, response.StatusCode);
            var dto = await response.Content.ReadFromJsonAsync<ReceptionAppointmentDetailDto>();
            Assert.NotNull(dto);
            Assert.Null(dto.IdentityCard);
            Assert.Equal(new DateOnly(1988, 4, 12), dto.DateOfBirth);
            Assert.Equal("Đau thượng vị", dto.Reason);
        }
        finally
        {
            if (fixture is not null)
            {
                await CleanupFixtureAsync(fixture, visitId: null, scanCode: null);
            }
        }
    }

    [Fact]
    public async Task GetAppointmentDetail_OtherHospitalOrUnknown_Returns404()
    {
        if (!await DatabaseAvailableAsync())
        {
            return;
        }

        Fixture? fixture = null;
        try
        {
            fixture = await CreateFixtureAsync(otherHospital: true);

            using var crossHospitalRequest = AuthedGet($"{Route}/{fixture.AppointmentCode}");
            var crossHospitalResponse = await Client.SendAsync(crossHospitalRequest);
            Assert.Equal(HttpStatusCode.NotFound, crossHospitalResponse.StatusCode);

            using var unknownRequest = AuthedGet(
                $"{Route}/APT-NOT-FOUND-{Guid.NewGuid().ToString("N")[..6].ToUpperInvariant()}");
            var unknownResponse = await Client.SendAsync(unknownRequest);
            Assert.Equal(HttpStatusCode.NotFound, unknownResponse.StatusCode);
        }
        finally
        {
            if (fixture is not null)
            {
                await CleanupFixtureAsync(fixture, visitId: null, scanCode: null);
            }
        }
    }

    // =========================================================================
    // E2E tinh thần DEMO-10: quét AP → GET detail → POST check-in
    // =========================================================================

    [Fact]
    public async Task GetAppointmentDetail_EndToEndScanResolveThenCheckIn_Returns200()
    {
        if (!await DatabaseAvailableAsync())
        {
            return;
        }

        Fixture? fixture = null;
        long? visitId = null;
        try
        {
            fixture = await CreateFixtureAsync(identityVerified: true, forCheckIn: true);

            // 1. Quét mã AP → resolve trả appointmentId/appointmentCode (không PII).
            using var resolveRequest = AuthedGet(
                $"/api/v1/scan/resolve?code={Uri.EscapeDataString(fixture.ScanCode!)}");
            var resolveResponse = await Client.SendAsync(resolveRequest);
            Assert.Equal(HttpStatusCode.OK, resolveResponse.StatusCode);
            var resolved = await resolveResponse.Content.ReadFromJsonAsync<ScanResolveResponseDto>();
            Assert.NotNull(resolved?.Target);
            Assert.Equal(fixture.AppointmentId, resolved.Target!.AppointmentId);
            Assert.Equal(fixture.AppointmentCode, resolved.Target.AppointmentCode);

            // 2. Resolve chỉ trả target tối thiểu → GET detail để lấy đủ dữ liệu check-in.
            using var detailRequest = AuthedGet($"{Route}/{resolved.Target.AppointmentId}");
            var detailResponse = await Client.SendAsync(detailRequest);
            Assert.Equal(HttpStatusCode.OK, detailResponse.StatusCode);
            var detail = await detailResponse.Content.ReadFromJsonAsync<ReceptionAppointmentDetailDto>();
            Assert.NotNull(detail);
            Assert.Equal(fixture.AppointmentId, detail.AppointmentId);
            Assert.Equal("Bệnh nhân Reception Detail", detail.PatientName);
            Assert.Equal("********2345", detail.IdentityCard);

            // 3. Build payload check-in từ detail rồi POST check-in.
            var payload = new CheckInScheduledPatientRequest(
                ReasonForVisit: "Khám tổng quát",
                IsIdentityVerified: true,
                AppointmentId: detail.AppointmentId);
            using var checkInRequest = AuthedPost(
                $"{Route}/{detail.AppointmentId}/check-in",
                payload);
            var checkInResponse = await Client.SendAsync(checkInRequest);
            Assert.Equal(HttpStatusCode.OK, checkInResponse.StatusCode);

            var checkIn = await checkInResponse.Content.ReadFromJsonAsync<CheckInScheduledPatientResponseDto>();
            Assert.NotNull(checkIn);
            visitId = checkIn.VisitId;
            Assert.Equal(fixture.AppointmentId, checkIn.AppointmentId);
            Assert.Equal("CHECKED_IN", checkIn.AppointmentStatus);
        }
        finally
        {
            if (fixture is not null)
            {
                await CleanupFixtureAsync(fixture, visitId, fixture.ScanCode);
            }
        }
    }

    // =========================================================================
    // Helpers
    // =========================================================================

    private sealed record Fixture(
        long PatientId,
        long SlotId,
        long AppointmentId,
        string AppointmentCode,
        string PatientCode,
        DateTime? SlotStartsAt,
        DateTime SlotEndsAt,
        long? CreatedServiceId,
        long? CreatedHospitalId,
        long? CreatedPolicyId,
        long? CreatedCheckinPolicyId,
        string? ScanCode);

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

    private string GenerateToken(long userId, string email, params string[] roles)
    {
        using var scope = Factory.Services.CreateScope();
        var jwtService = scope.ServiceProvider.GetRequiredService<IJwtTokenService>();
        var user = new User { Id = userId, Email = email };
        return jwtService.GenerateAccessToken(user, roles).AccessToken;
    }

    private HttpRequestMessage AuthedGet(
        string url,
        long userId = 5,
        string email = ReceptionEmail,
        string role = "RECEPTION")
    {
        var token = GenerateToken(userId, email, role);
        var request = new HttpRequestMessage(HttpMethod.Get, url);
        request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", token);
        return request;
    }

    private HttpRequestMessage AuthedPost(string url, CheckInScheduledPatientRequest payload)
    {
        var token = GenerateToken(5, ReceptionEmail, "RECEPTION");
        var request = new HttpRequestMessage(HttpMethod.Post, url)
        {
            Content = JsonContent.Create(payload),
        };
        request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", token);
        return request;
    }

    private async Task<Fixture> CreateFixtureAsync(
        bool identityVerified = true,
        bool otherHospital = false,
        bool forCheckIn = false,
        bool rescheduleRequired = false,
        int? queueGraceMinutes = null,
        int? checkinEarlyMinutes = null,
        bool nullSlotStartsAt = false)
    {
        var nowLocal = AppointmentBookingRules.GetVietnamNow(TimeProvider.System);
        var today = DateOnly.FromDateTime(nowLocal);
        var appointmentCode = $"APT-REC-{Guid.NewGuid().ToString("N")[..10].ToUpperInvariant()}";
        var patientCode = $"PAT-REC-{Guid.NewGuid().ToString("N")[..8].ToUpperInvariant()}";

        long? createdServiceId = null;
        long? createdHospitalId = null;
        DateTime? slotStartsAt;
        if (nullSlotStartsAt)
        {
            slotStartsAt = null;
        }
        else if (forCheckIn)
        {
            var extraSeconds = Random.Shared.Next(0, 50);
            var candidateStart = nowLocal.AddMinutes(10).AddSeconds(extraSeconds);
            if (DateOnly.FromDateTime(candidateStart) > today)
            {
                candidateStart = today.ToDateTime(new TimeOnly(23, 45, 0), DateTimeKind.Unspecified).AddSeconds(extraSeconds);
            }
            slotStartsAt = candidateStart;
        }
        else
        {
            var uniqueSeconds = (Interlocked.Increment(ref _nextAfternoonSlotOffset) * 17 % 3500) + Random.Shared.Next(0, 16);
            slotStartsAt = today.ToDateTime(new TimeOnly(15, 0)).AddSeconds(uniqueSeconds);
        }

        var slotEndsAt = nullSlotStartsAt
            ? today.ToDateTime(new TimeOnly(15, 30))
            : slotStartsAt!.Value.AddMinutes(30);

        using var scope = Factory.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<IApplicationDbContext>();

        if (!otherHospital && slotStartsAt.HasValue)
        {
            while (await db.ExaminationSlots.AsNoTracking().AnyAsync(s =>
                s.Status != "CLOSED" &&
                s.StartsAt == slotStartsAt.Value &&
                (s.DoctorId == 1 || s.RoomId == 1)))
            {
                var nextStart = slotStartsAt.Value.AddSeconds(1);
                if (forCheckIn && DateOnly.FromDateTime(nextStart) > today)
                {
                    nextStart = today.ToDateTime(new TimeOnly(23, 30, 0), DateTimeKind.Unspecified)
                        .AddSeconds(Random.Shared.Next(0, 500));
                }
                slotStartsAt = nextStart;
            }
            slotEndsAt = slotStartsAt.Value.AddMinutes(30);
        }

        long serviceId = 1;
        if (otherHospital)
        {
            var otherHospitalRow = new Hospital
            {
                HospitalCode = $"HOSP-REC-{Guid.NewGuid().ToString("N")[..8].ToUpperInvariant()}",
                Name = "Cơ sở y tế khác (test)",
                IsActive = true,
            };
            db.Hospitals.Add(otherHospitalRow);
            await db.SaveChangesAsync();
            createdHospitalId = otherHospitalRow.Id;

            var service = new Service
            {
                HospitalId = otherHospitalRow.Id,
                ServiceCode = $"EX-REC-{Guid.NewGuid().ToString("N")[..8].ToUpperInvariant()}",
                Name = "Dịch vụ cơ sở khác",
                ServiceType = "EXAMINATION",
                IsActive = true,
            };
            db.Services.Add(service);
            await db.SaveChangesAsync();
            createdServiceId = service.Id;
            serviceId = service.Id;
        }

        var patient = new Patient
        {
            PatientCode = patientCode,
            FullName = "Bệnh nhân Reception Detail",
            DateOfBirth = new DateOnly(1988, 4, 12),
            Gender = "MALE",
            Phone = "0909888777",
            Email = "reception-detail@medflow.test",
            Address = "1 Đường Kiểm Thử",
            IdentificationHash = identityVerified
                ? $"hash-{Guid.NewGuid():N}"
                : null,
            IdentificationLast4 = identityVerified ? "2345" : null,
            Status = "ACTIVE",
        };
        db.Patients.Add(patient);
        await db.SaveChangesAsync();

        var slot = new ExaminationSlot
        {
            ServiceId = serviceId,
            DoctorId = otherHospital ? null : 1,
            RoomId = otherHospital ? null : 1,
            StartsAt = slotStartsAt,
            EndsAt = slotEndsAt,
            Capacity = 5,
            Status = "OPEN",
        };
        db.ExaminationSlots.Add(slot);
        await db.SaveChangesAsync();

        var appointment = new Appointment
        {
            AppointmentCode = appointmentCode,
            PatientId = patient.Id,
            SlotId = slot.Id,
            BookingChannel = "ONLINE",
            ReasonForVisit = "Đau thượng vị",
            Status = "BOOKED",
            BookedByUserId = 5,
            BookedAt = nowLocal.AddDays(-1),
            ReceptionNote = rescheduleRequired
                ? "[RESCHEDULE_REQUIRED] Khung giờ đã đóng — cần liên hệ bệnh nhân dời lịch."
                : null,
        };
        db.Appointments.Add(appointment);
        await db.SaveChangesAsync();

        long? createdPolicyId = null;
        if (queueGraceMinutes.HasValue)
        {
            var maxVersion = await db.HospitalPolicies
                .Where(p => p.HospitalId == 1
                    && p.PolicyType == "QUEUE"
                    && p.PolicyKey == "grace_minutes"
                    && p.QueueServicePointId == null)
                .MaxAsync(p => (int?)p.PolicyVersion) ?? 0;
            var policy = new HospitalPolicy
            {
                HospitalId = 1,
                QueueServicePointId = null,
                PolicyType = "QUEUE",
                PolicyKey = "grace_minutes",
                PolicyValue = $$"""{"minutes":{{queueGraceMinutes.Value}}}""",
                PolicyVersion = maxVersion + 1000,
            };
            db.HospitalPolicies.Add(policy);
            await db.SaveChangesAsync();
            createdPolicyId = policy.Id;
        }

        long? createdCheckinPolicyId = null;
        if (checkinEarlyMinutes.HasValue)
        {
            var maxVersion = await db.HospitalPolicies
                .Where(p => p.HospitalId == 1
                    && p.PolicyType == "APPOINTMENT"
                    && p.PolicyKey == "checkin_early_minutes"
                    && p.QueueServicePointId == null)
                .MaxAsync(p => (int?)p.PolicyVersion) ?? 0;
            var policy = new HospitalPolicy
            {
                HospitalId = 1,
                QueueServicePointId = null,
                PolicyType = "APPOINTMENT",
                PolicyKey = "checkin_early_minutes",
                PolicyValue = $$"""{"minutes":{{checkinEarlyMinutes.Value}}}""",
                PolicyVersion = maxVersion + 1000,
                EffectiveFrom = DateTime.UtcNow.AddHours(-1),
            };
            db.HospitalPolicies.Add(policy);
            await db.SaveChangesAsync();
            createdCheckinPolicyId = policy.Id;
        }

        string? scanCodeValue = null;
        if (forCheckIn)
        {
            db.QueueEntries.Add(new QueueEntry
            {
                AppointmentId = appointment.Id,
                ServicePointId = 1,
                CurrentServicePointId = 1,
                QueueDate = today,
                QueueNumber = Random.Shared.Next(600, 950),
                QueueType = "EXAMINATION",
                Status = "RESERVED",
                ScheduledAt = slotStartsAt,
                PresenceStatus = "NOT_ARRIVED",
                ManualPriority = "NORMAL",
                StateVersion = 1,
            });
            await db.SaveChangesAsync();

            scanCodeValue = MedFlow.Application.Services.Scan.ScanCodeFormat.Generate(
                ScanCodePrefixes.Appointment);
            db.ScanCodes.Add(new ScanCode
            {
                Code = scanCodeValue,
                TargetType = ScanCodeTargetTypes.Appointment,
                TargetId = appointment.Id,
                HospitalId = 1,
                CreatedAt = nowLocal,
                CreatedByUserId = 5,
            });
            await db.SaveChangesAsync();
        }

        return new Fixture(
            PatientId: patient.Id,
            SlotId: slot.Id,
            AppointmentId: appointment.Id,
            AppointmentCode: appointmentCode,
            PatientCode: patientCode,
            SlotStartsAt: slot.StartsAt,
            SlotEndsAt: slotEndsAt,
            CreatedServiceId: createdServiceId,
            CreatedHospitalId: createdHospitalId,
            CreatedPolicyId: createdPolicyId,
            CreatedCheckinPolicyId: createdCheckinPolicyId,
            ScanCode: scanCodeValue);
    }

    private async Task CleanupFixtureAsync(Fixture fixture, long? visitId, string? scanCode)
    {
        using var scope = Factory.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<IApplicationDbContext>();

        var appointmentIdStr = fixture.AppointmentId.ToString(System.Globalization.CultureInfo.InvariantCulture);

        var visits = await db.Visits
            .Where(v => v.AppointmentId == fixture.AppointmentId)
            .ToListAsync();
        var visitIds = visits.Select(v => v.Id).ToList();
        if (visitId.HasValue && !visitIds.Contains(visitId.Value))
        {
            visitIds.Add(visitId.Value);
        }

        var queueEntries = await db.QueueEntries
            .Where(q => q.AppointmentId == fixture.AppointmentId
                || (q.VisitId.HasValue && visitIds.Contains(q.VisitId.Value)))
            .ToListAsync();
        if (queueEntries.Count > 0)
        {
            var queueIds = queueEntries.Select(q => q.Id).ToList();
            await db.PaymentEnrollmentIntents
                .Where(i => i.QueueEntryId.HasValue && queueIds.Contains(i.QueueEntryId.Value))
                .ExecuteDeleteAsync();
            await db.ClinicalSessionRecoveryRequests
                .Where(r => queueIds.Contains(r.QueueEntryId))
                .ExecuteDeleteAsync();
            db.QueueEntries.RemoveRange(queueEntries);
            await db.SaveChangesAsync();
        }

        if (visitIds.Count > 0)
        {
            await db.VisitCharges
                .Where(c => c.VisitId.HasValue && visitIds.Contains(c.VisitId.Value))
                .ExecuteDeleteAsync();
            db.Visits.RemoveRange(visits);
            await db.SaveChangesAsync();
        }

        var auditVisitIds = visitIds.Select(v => v.ToString(System.Globalization.CultureInfo.InvariantCulture)).ToList();
        var audits = await db.AuditLogs
            .Where(a =>
                (a.EntityType == "APPOINTMENT" && a.EntityId == appointmentIdStr)
                || (a.EntityType == "VISIT" && a.EntityId != null && auditVisitIds.Contains(a.EntityId))
                || (a.EntityType == "SCAN_CODE" && a.EntityId == fixture.AppointmentId.ToString()))
            .ToListAsync();
        if (scanCode is not null)
        {
            var scanCodeId = await db.ScanCodes
                .Where(s => s.Code == scanCode)
                .Select(s => s.Id)
                .FirstOrDefaultAsync();
            var scanAudits = await db.AuditLogs
                .Where(a => a.EntityType == "SCAN_CODE"
                    && a.EntityId == scanCodeId.ToString(System.Globalization.CultureInfo.InvariantCulture))
                .ToListAsync();
            audits.AddRange(scanAudits);
        }

        if (audits.Count > 0)
        {
            db.AuditLogs.RemoveRange(audits);
            await db.SaveChangesAsync();
        }

        if (scanCode is not null)
        {
            await db.ScanCodes.Where(s => s.Code == scanCode).ExecuteDeleteAsync();
        }

        var appointment = await db.Appointments
            .FirstOrDefaultAsync(a => a.Id == fixture.AppointmentId);
        if (appointment is not null)
        {
            db.Appointments.Remove(appointment);
            await db.SaveChangesAsync();
        }

        var slot = await db.ExaminationSlots
            .FirstOrDefaultAsync(s => s.Id == fixture.SlotId);
        if (slot is not null)
        {
            db.ExaminationSlots.Remove(slot);
            await db.SaveChangesAsync();
        }

        if (fixture.CreatedPolicyId.HasValue)
        {
            await db.HospitalPolicies
                .Where(p => p.Id == fixture.CreatedPolicyId.Value)
                .ExecuteDeleteAsync();
        }

        if (fixture.CreatedCheckinPolicyId.HasValue)
        {
            await db.HospitalPolicies
                .Where(p => p.Id == fixture.CreatedCheckinPolicyId.Value)
                .ExecuteDeleteAsync();
        }

        if (fixture.CreatedServiceId.HasValue)
        {
            await db.Services
                .Where(s => s.Id == fixture.CreatedServiceId.Value)
                .ExecuteDeleteAsync();
        }

        if (fixture.CreatedHospitalId.HasValue)
        {
            await db.Hospitals
                .Where(h => h.Id == fixture.CreatedHospitalId.Value)
                .ExecuteDeleteAsync();
        }

        var patient = await db.Patients
            .FirstOrDefaultAsync(p => p.Id == fixture.PatientId);
        if (patient is not null)
        {
            db.Patients.Remove(patient);
            await db.SaveChangesAsync();
        }
    }
}
