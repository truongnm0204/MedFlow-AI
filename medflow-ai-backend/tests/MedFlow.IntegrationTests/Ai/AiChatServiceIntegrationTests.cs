using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using MedFlow.Application.DTOs.Ai;
using MedFlow.Application.DTOs.Policies;
using MedFlow.Application.Interfaces.Persistence;
using MedFlow.Application.Services.Ai;
using MedFlow.Application.Services.Appointments;
using MedFlow.Application.Services.Doctors;
using MedFlow.Application.Services.Policies;
using MedFlow.Application.Services.Services;
using MedFlow.Domain.Entities;
using MedFlow.Domain.Enums;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Storage;
using Microsoft.Extensions.Logging.Abstractions;

namespace MedFlow.IntegrationTests.Ai;

/// <summary>
/// Integration test cho <see cref="AiChatService"/> với ai-service GIẢ (fake HttpMessageHandler
/// trả JSON cố định theo đúng contract snake_case của medflow-ai-service). Pipeline phía dưới là
/// thật: AppointmentSlotService + DoctorCatalogService + ExaminationServiceCatalogService +
/// InMemory EF — nên test bao trọn luồng upstream → trích khoa → suggestions + doctor cards →
/// compose câu trả lời. Giờ pin tại giờ demo 2026-12-22 14:50 (+07) để kiểm demo-time-aware.
/// </summary>
public sealed class AiChatServiceIntegrationTests : IDisposable
{
    private sealed class AiChatTestDbContext : DbContext, IApplicationDbContext
    {
        public AiChatTestDbContext(DbContextOptions<AiChatTestDbContext> options)
            : base(options)
        {
        }

        public DbSet<User> Users => Set<User>();
        public DbSet<Patient> Patients => Set<Patient>();
        public DbSet<Staff> Staff => Set<Staff>();
        public DbSet<Doctor> Doctors => Set<Doctor>();
        public DbSet<DoctorServiceAuthorization> DoctorServiceAuthorizations => Set<DoctorServiceAuthorization>();
        public DbSet<ExaminationSlot> ExaminationSlots => Set<ExaminationSlot>();
        public DbSet<Appointment> Appointments => Set<Appointment>();
        public DbSet<Department> Departments => Set<Department>();
        public DbSet<HospitalRoom> HospitalRooms => Set<HospitalRoom>();
        public DbSet<Specialty> Specialties => Set<Specialty>();
        public DbSet<Service> Services => Set<Service>();
        public DbSet<ServicePrice> ServicePrices => Set<ServicePrice>();
        public DbSet<DoctorServicePrice> DoctorServicePrices => Set<DoctorServicePrice>();
        public DbSet<Visit> Visits => Set<Visit>();
        public DbSet<PatientFamilyLink> PatientFamilyLinks => Set<PatientFamilyLink>();

        public DbSet<Role> Roles => throw NotUsed();
        public DbSet<Permission> Permissions => throw NotUsed();
        public DbSet<UserRole> UserRoles => throw NotUsed();
        public DbSet<RolePermission> RolePermissions => throw NotUsed();
        public DbSet<AuthSession> AuthSessions => throw NotUsed();
        public DbSet<AuthVerificationChallenge> AuthVerificationChallenges => throw NotUsed();
        public DbSet<AuditLog> AuditLogs => throw NotUsed();
        public DbSet<Hospital> Hospitals => throw NotUsed();
        public DbSet<HospitalPolicy> HospitalPolicies => throw NotUsed();
        public DbSet<QueueEntry> QueueEntries => throw NotUsed();
        public DbSet<Payment> Payments => throw NotUsed();

        public Task<IDbContextTransaction> BeginTransactionAsync(CancellationToken ct = default)
            => Database.BeginTransactionAsync(ct);

        protected override void OnModelCreating(ModelBuilder modelBuilder)
        {
            modelBuilder.Ignore<Hospital>();
            modelBuilder.Ignore<Role>();
            modelBuilder.Ignore<Permission>();
            modelBuilder.Ignore<UserRole>();
            modelBuilder.Ignore<RolePermission>();
            modelBuilder.Ignore<AuthSession>();
            modelBuilder.Ignore<AuthVerificationChallenge>();
            modelBuilder.Ignore<AuditLog>();
            modelBuilder.Ignore<HospitalPolicy>();
            modelBuilder.Ignore<QueueEntry>();
            modelBuilder.Ignore<Payment>();
            modelBuilder.Entity<Visit>().HasKey(v => v.Id);

            modelBuilder.Entity<User>().HasKey(u => u.Id);
            modelBuilder.Entity<Patient>(b =>
            {
                b.HasKey(p => p.Id);
                b.HasOne(p => p.User).WithOne(u => u.Patient).HasForeignKey<Patient>(p => p.UserId);
            });
            modelBuilder.Entity<PatientFamilyLink>()
                .HasKey(l => new { l.OwnerPatientId, l.MemberPatientId });
            modelBuilder.Entity<Department>().HasKey(d => d.Id);
            modelBuilder.Entity<HospitalRoom>(b =>
            {
                b.HasKey(r => r.Id);
                b.HasOne(r => r.Department).WithMany(d => d.HospitalRooms).HasForeignKey(r => r.DepartmentId);
            });
            modelBuilder.Entity<Staff>(b =>
            {
                b.HasKey(s => s.Id);
                b.Ignore(s => s.User);
                b.HasOne(s => s.Department).WithMany().HasForeignKey(s => s.DepartmentId);
            });
            modelBuilder.Entity<Specialty>().HasKey(s => s.Id);
            modelBuilder.Entity<Doctor>(b =>
            {
                b.HasKey(d => d.Id);
                b.HasOne(d => d.Staff).WithOne(s => s.Doctor).HasForeignKey<Doctor>(d => d.StaffId);
                b.HasOne(d => d.Specialty).WithMany().HasForeignKey(d => d.SpecialtyId);
            });
            modelBuilder.Entity<Service>(b =>
            {
                b.HasKey(s => s.Id);
                b.HasOne(s => s.Department).WithMany(d => d.Services).HasForeignKey(s => s.DepartmentId);
                b.HasOne(s => s.Specialty).WithMany(sp => sp.Services).HasForeignKey(s => s.SpecialtyId);
            });
            modelBuilder.Entity<ServicePrice>().HasKey(p => p.Id);
            modelBuilder.Entity<DoctorServicePrice>().HasKey(p => p.Id);
            modelBuilder.Entity<DoctorServiceAuthorization>(b =>
            {
                b.HasKey(a => new { a.DoctorId, a.ServiceId });
                b.HasOne(a => a.Doctor).WithMany(d => d.ServiceAuthorizations).HasForeignKey(a => a.DoctorId);
                b.HasOne(a => a.Service).WithMany().HasForeignKey(a => a.ServiceId);
            });
            modelBuilder.Entity<ExaminationSlot>(b =>
            {
                b.HasKey(s => s.Id);
                b.HasOne(s => s.Doctor).WithMany(d => d.ExaminationSlots).HasForeignKey(s => s.DoctorId);
                b.HasOne(s => s.Service).WithMany().HasForeignKey(s => s.ServiceId);
                b.HasOne(s => s.Room).WithMany().HasForeignKey(s => s.RoomId);
            });
            modelBuilder.Entity<Appointment>(b =>
            {
                b.HasKey(a => a.Id);
                b.HasOne(a => a.Slot).WithMany(s => s.Appointments).HasForeignKey(a => a.SlotId);
            });
        }

        private static NotSupportedException NotUsed()
            => new("DbSet này không được dùng trong AiChatServiceIntegrationTests.");
    }

    /// <summary>Fake ai-service: trả JSON cố định, có thể flip sang lỗi/timeout để test fallback.</summary>
    private sealed class FakeAiServiceHandler : HttpMessageHandler
    {
        public object Payload { get; set; } = new
        {
            answer = "Bạn nên khám khoa Tiêu hóa.",
            answer_source = "llm",
            sources = new[] { "department:GI" },
            analysis = new
            {
                safety = new { urgent_warning = false, requires_clarification = false },
                ml = new { predictions = Array.Empty<object>() },
            },
        };

        public bool ThrowConnectionError { get; set; }
        public string? LastRequestBody { get; private set; }

        protected override async Task<HttpResponseMessage> SendAsync(
            HttpRequestMessage request,
            CancellationToken cancellationToken)
        {
            LastRequestBody = request.Content is null
                ? null
                : await request.Content.ReadAsStringAsync(cancellationToken);

            if (ThrowConnectionError)
                throw new HttpRequestException("fake ai-service unreachable");

            var json = JsonSerializer.Serialize(Payload);
            return new HttpResponseMessage(HttpStatusCode.OK)
            {
                Content = new StringContent(json, System.Text.Encoding.UTF8, "application/json"),
            };
        }
    }

    private sealed class StubPolicyService : IAppointmentPolicyService
    {
        public Task<AppointmentPolicyDto> GetEffectiveAsync(long hospitalId, CancellationToken ct = default)
            => Task.FromResult(new AppointmentPolicyDto(
                BookingWindowDays: 30,
                BookingLeadHours: 2,
                MaxActiveBookings: 3,
                RescheduleMinimumHours: 12,
                MaxReschedules: 2,
                CancelMinimumHours: 6,
                NoShowGraceMinutes: 15,
                NoShowMaxCount: 3,
                NoShowLookbackDays: 90,
                NoShowBlockDays: 30,
                LastUpdatedAt: null));

        public Task<AppointmentPolicyDto> GetForAdminAsync(long userId, CancellationToken ct = default)
            => throw new NotSupportedException();

        public Task<AppointmentPolicyDto> UpdateForAdminAsync(
            long userId,
            UpdateAppointmentPolicyRequest request,
            string? ipAddress,
            CancellationToken ct = default)
            => throw new NotSupportedException();
    }

    private sealed class FixedTimeProvider(DateTimeOffset utcNow) : TimeProvider
    {
        public override DateTimeOffset GetUtcNow() => utcNow;
    }

    // Giờ demo pin: 2026-12-22 07:50 UTC = 14:50 giờ VN — ca tối 17:00 đặt được (lead 2h → 16:50).
    private static readonly DateTimeOffset DemoUtcNow = new(2026, 12, 22, 7, 50, 0, TimeSpan.Zero);

    private readonly AiChatTestDbContext _db;
    private readonly FakeAiServiceHandler _upstreamHandler = new();

    public AiChatServiceIntegrationTests()
    {
        var options = new DbContextOptionsBuilder<AiChatTestDbContext>()
            .UseInMemoryDatabase($"AiChatServiceTests_{Guid.NewGuid():N}")
            .Options;

        _db = new AiChatTestDbContext(options);
        SeedBaseData(_db);
    }

    public void Dispose() => _db.Dispose();

    private AiChatService CreateSut()
    {
        var timeProvider = new FixedTimeProvider(DemoUtcNow);
        var httpClient = new HttpClient(_upstreamHandler)
        {
            BaseAddress = new Uri("http://fake-ai-service.test/"),
        };

        var slotService = new AppointmentSlotService(
            _db,
            new DoctorCatalogService(_db, timeProvider),
            new ExaminationServiceCatalogService(_db),
            new StubPolicyService(),
            timeProvider);

        return new AiChatService(
            httpClient,
            _db,
            slotService,
            new StubPolicyService(),
            timeProvider,
            NullLogger<AiChatService>.Instance);
    }

    private static void SeedBaseData(AiChatTestDbContext db)
    {
        db.Departments.AddRange(
            new Department { Id = 1, HospitalId = 1, DepartmentCode = "GI", Name = "Khoa Tiêu hóa", IsActive = true },
            new Department { Id = 2, HospitalId = 1, DepartmentCode = "CARD", Name = "Khoa Tim mạch", IsActive = true });

        db.HospitalRooms.AddRange(
            new HospitalRoom
            {
                Id = 1,
                HospitalId = 1,
                DepartmentId = 1,
                RoomCode = "RM-GI-101",
                Name = "Khám Tiêu hóa 101",
                RoomType = "EXAMINATION",
                Status = "ACTIVE",
            },
            new HospitalRoom
            {
                Id = 2,
                HospitalId = 1,
                DepartmentId = 2,
                RoomCode = "RM-CARD-201",
                Name = "Khám Tim mạch 201",
                RoomType = "EXAMINATION",
                Status = "ACTIVE",
            });

        db.Users.AddRange(
            new User { Id = 101, Email = "d1@test.local", AccountStatus = AccountStatus.ACTIVE },
            new User { Id = 102, Email = "d2@test.local", AccountStatus = AccountStatus.ACTIVE },
            new User { Id = 103, Email = "d3@test.local", AccountStatus = AccountStatus.ACTIVE },
            new User { Id = 1, Email = "patient@test.local", AccountStatus = AccountStatus.ACTIVE });

        db.Staff.AddRange(
            new Staff { Id = 1, UserId = 101, HospitalId = 1, DepartmentId = 1, StaffCode = "STF-001", FullName = "BS Nguyễn Minh Đức", Status = "ACTIVE" },
            new Staff { Id = 2, UserId = 102, HospitalId = 1, DepartmentId = 1, StaffCode = "STF-002", FullName = "BS Võ Văn Hòa", Status = "ACTIVE" },
            new Staff { Id = 3, UserId = 103, HospitalId = 1, DepartmentId = 2, StaffCode = "STF-003", FullName = "BS Trần Thu Hà", Status = "ACTIVE" });

        db.Doctors.AddRange(
            new Doctor { Id = 1, StaffId = 1, HospitalId = 1, DoctorCode = "DOC-001", ProfessionalTitle = "BS.CKI", IsActive = true, DefaultRoomId = 1 },
            new Doctor { Id = 2, StaffId = 2, HospitalId = 1, DoctorCode = "DOC-004", ProfessionalTitle = "BS.CKII", IsActive = true },
            new Doctor { Id = 3, StaffId = 3, HospitalId = 1, DoctorCode = "DOC-002", ProfessionalTitle = "TS.BS", IsActive = true, DefaultRoomId = 2 });

        db.Services.AddRange(
            new Service
            {
                Id = 1,
                HospitalId = 1,
                DepartmentId = 1,
                ServiceCode = "EX-GI-01",
                Name = "Khám chuyên khoa Tiêu hóa",
                ServiceType = "EXAMINATION",
                AllowsOnlineBooking = true,
                IsActive = true,
            },
            new Service
            {
                Id = 2,
                HospitalId = 1,
                DepartmentId = 2,
                ServiceCode = "EX-CARD-01",
                Name = "Khám chuyên khoa Tim mạch",
                ServiceType = "EXAMINATION",
                AllowsOnlineBooking = true,
                IsActive = true,
            });

        db.ServicePrices.AddRange(
            new ServicePrice { Id = 1, ServiceId = 1, PriceAmount = 200_000m, EffectiveFrom = new DateTime(2026, 1, 1) },
            new ServicePrice { Id = 2, ServiceId = 2, PriceAmount = 220_000m, EffectiveFrom = new DateTime(2026, 1, 1) });

        db.DoctorServiceAuthorizations.AddRange(
            new DoctorServiceAuthorization { DoctorId = 1, ServiceId = 1, IsActive = true },
            new DoctorServiceAuthorization { DoctorId = 2, ServiceId = 1, IsActive = true },
            new DoctorServiceAuthorization { DoctorId = 3, ServiceId = 2, IsActive = true });

        // Patient user 1 có hồ sơ bệnh nhân — cần cho pipeline slot service (profiles).
        db.Patients.Add(new Patient
        {
            Id = 1,
            UserId = 1,
            PatientCode = "PAT-0001",
            FullName = "Nguyễn Văn Test",
            DateOfBirth = new DateOnly(1990, 1, 1),
            Gender = "MALE",
            Status = "ACTIVE",
        });

        // Ca tối nay 17:00 (đặt được: sau 16:50) cho cả hai bác sĩ GI + một bác sĩ CARD.
        db.ExaminationSlots.AddRange(
            new ExaminationSlot
            {
                Id = 101,
                DoctorId = 1,
                ServiceId = 1,
                RoomId = 1,
                StartsAt = new DateTime(2026, 12, 22, 17, 0, 0),
                EndsAt = new DateTime(2026, 12, 22, 21, 0, 0),
                Capacity = 3,
                Status = "OPEN",
            },
            new ExaminationSlot
            {
                Id = 102,
                DoctorId = 2,
                ServiceId = 1,
                RoomId = 1,
                StartsAt = new DateTime(2026, 12, 22, 17, 0, 0),
                EndsAt = new DateTime(2026, 12, 22, 21, 0, 0),
                Capacity = 3,
                Status = "OPEN",
            },
            new ExaminationSlot
            {
                Id = 103,
                DoctorId = 3,
                ServiceId = 2,
                RoomId = 2,
                StartsAt = new DateTime(2026, 12, 22, 17, 0, 0),
                EndsAt = new DateTime(2026, 12, 22, 21, 0, 0),
                Capacity = 3,
                Status = "OPEN",
            });

        db.SaveChanges();
    }

    [Fact]
    public async Task ChatAsync_SymptomQuestionWithSuggestedDepartment_ReturnsDoctorCards()
    {
        var sut = CreateSut();

        var response = await sut.ChatAsync(1, "tôi đau bụng thượng vị nên khám khoa nào");

        Assert.False(response.IsUrgent);
        Assert.NotNull(response.Doctors);

        // Hai bác sĩ GI có ca tối nay → cả hai xuất hiện, không có bác sĩ CARD (không thuộc khoa gợi ý).
        Assert.Equal(2, response.Doctors!.Count);
        Assert.All(response.Doctors, card => Assert.Equal("Khoa Tiêu hóa", card.DepartmentName));

        var doc1 = Assert.Single(response.Doctors, c => c.DoctorCode == "DOC-001");
        Assert.Equal("BS Nguyễn Minh Đức", doc1.FullName);
        Assert.Equal("BS.CKI", doc1.Title);
        Assert.Equal("Khám Tiêu hóa 101", doc1.RoomName);
        Assert.Equal("1", doc1.ServiceId);
        Assert.Equal(200_000m, doc1.ExaminationPrice);

        var shift = Assert.Single(doc1.NextShifts);
        Assert.Equal("2026-12-22", shift.Date);
        Assert.Equal("101", shift.ShiftId);
        Assert.Equal("17:00–21:00", shift.Label);
        Assert.Equal(3, shift.Remaining);
    }

    [Fact]
    public async Task ChatAsync_DoctorCardsPresent_AnswerIsFixedTemplateWithoutLlmText()
    {
        var sut = CreateSut();

        var response = await sut.ChatAsync(1, "tôi đau bụng nên khám khoa nào");

        // Văn bản LLM bị loại bỏ hoàn toàn khi có thẻ bác sĩ — answer chỉ còn template dữ kiện
        // cố định + disclaimer, không bao giờ mâu thuẫn với các thẻ.
        Assert.DoesNotContain("Bạn nên khám khoa Tiêu hóa.", response.Answer);
        Assert.StartsWith("Dưới đây là các bác sĩ và ca khám còn chỗ:", response.Answer);
        Assert.Contains("BS Võ Văn Hòa", response.Answer);
        Assert.Contains("17:00–21:00", response.Answer);
        Assert.Contains("Thông tin chỉ để tham khảo, không thay thế ý kiến bác sĩ.", response.Answer);
    }

    [Fact]
    public async Task ChatAsync_LlmDeniesSchedule_DoctorCardsPresent_AnswerNeverContradictsCards()
    {
        // Regression cho bug production: LLM trả văn bản phủ nhận lịch ("không có thông tin về
        // lịch khám") trong khi doctors[] có 3 thẻ thật — answer cuối không được chứa bất kỳ
        // câu phủ nhận nào của LLM.
        _upstreamHandler.Payload = new
        {
            answer = "Mình không có thông tin về lịch khám của các bác sĩ. Bạn vui lòng liên hệ quầy lễ tân.",
            answer_source = "llm",
            sources = new[] { "department:GI" },
            analysis = new
            {
                safety = new { urgent_warning = false, requires_clarification = false },
                ml = new { predictions = Array.Empty<object>() },
            },
        };

        var sut = CreateSut();
        var response = await sut.ChatAsync(1, "bác sĩ tiêu hóa nào còn lịch hôm nay");

        Assert.NotNull(response.Doctors);
        Assert.NotEmpty(response.Doctors!);
        Assert.DoesNotContain("không có thông tin", response.Answer);
        Assert.DoesNotContain("chưa có", response.Answer);
        Assert.DoesNotContain("quầy lễ tân", response.Answer);
        Assert.StartsWith("Dưới đây là các bác sĩ và ca khám còn chỗ:", response.Answer);
    }

    [Fact]
    public async Task ChatAsync_NoDoctorCards_LlmAnswerUsedUnchanged()
    {
        // doctors[] rỗng (upstream không gợi ý khoa, câu hỏi không có intent đặt lịch) → hành vi
        // cũ giữ nguyên: answer là nguyên văn văn bản upstream (LLM), không template.
        _upstreamHandler.Payload = new
        {
            answer = "Bệnh viện mở cửa từ 7h đến 21h hằng ngày.",
            answer_source = "llm",
            sources = Array.Empty<string>(),
            analysis = new
            {
                safety = new { urgent_warning = false, requires_clarification = false },
                ml = new { predictions = Array.Empty<object>() },
            },
        };

        var sut = CreateSut();
        var response = await sut.ChatAsync(1, "xin chào, bệnh viện mở cửa mấy giờ");

        Assert.Null(response.Doctors);
        Assert.Equal("Bệnh viện mở cửa từ 7h đến 21h hằng ngày.", response.Answer);
        Assert.DoesNotContain("Dưới đây là các bác sĩ", response.Answer);
    }

    [Fact]
    public async Task ChatAsync_UpstreamLlmDown_DoctorCardsStillPresent()
    {
        // ai-service trả answer_source=fallback (Ollama lỗi phía service) — thẻ bác sĩ và phần
        // dữ kiện vẫn phải đầy đủ vì không phụ thuộc LLM.
        _upstreamHandler.Payload = new
        {
            answer = "Xin lỗi, mình đang gặp chút trục trặc.",
            answer_source = "fallback",
            sources = new[] { "department:GI" },
            analysis = new
            {
                safety = new { urgent_warning = false, requires_clarification = false },
                ml = new { predictions = Array.Empty<object>() },
            },
        };

        var sut = CreateSut();
        var response = await sut.ChatAsync(1, "tôi đau bụng nên khám khoa nào");

        Assert.Equal("fallback", response.AnswerSource);
        Assert.NotNull(response.Doctors);
        Assert.NotEmpty(response.Doctors!);
        Assert.Contains("Dưới đây là các bác sĩ và ca khám còn chỗ:", response.Answer);
    }

    [Fact]
    public async Task ChatAsync_UrgentWarning_NoDoctorCards()
    {
        _upstreamHandler.Payload = new
        {
            answer = "Triệu chứng có thể nguy hiểm, hãy gọi 115 ngay.",
            answer_source = "llm",
            sources = new[] { "department:CARD" },
            analysis = new
            {
                safety = new { urgent_warning = true, requires_clarification = false },
                ml = new { predictions = Array.Empty<object>() },
            },
        };

        var sut = CreateSut();
        var response = await sut.ChatAsync(1, "tôi đau ngực dữ dội khó thở");

        Assert.True(response.IsUrgent);
        Assert.Equal("safety", response.AnswerSource);
        Assert.Null(response.Doctors);
        Assert.Empty(response.Suggestions);
        // Câu trả lời urgent không được thay bằng template đặt lịch.
        Assert.DoesNotContain("Dưới đây là các bác sĩ", response.Answer);
        Assert.DoesNotContain("còn chỗ", response.Answer);
    }

    [Fact]
    public async Task ChatAsync_MentionedDoctorName_DoctorCardFirstAndPresent()
    {
        var sut = CreateSut();

        // Người dùng nhắc đích danh bác sĩ Võ Văn Hòa (DOC-004, id 2) — có dấu trong câu gốc.
        var response = await sut.ChatAsync(1, "đặt lịch với bác sĩ Võ Văn Hòa");

        Assert.NotNull(response.Doctors);
        Assert.NotEmpty(response.Doctors!);
        Assert.Equal("2", response.Doctors![0].DoctorId);
        Assert.Equal("BS Võ Văn Hòa", response.Doctors![0].FullName);
    }

    [Fact]
    public async Task ChatAsync_DepartmentMentionedInQuestion_CardsEvenWithoutUpstreamSuggestion()
    {
        // ai-service KHÔNG gợi ý khoa nào (sources rỗng), nhưng người dùng hỏi trực tiếp
        // "bác sĩ tim mạch nào còn lịch" → thẻ bác sĩ khoa Tim mạch phải hiện nhờ keyword intent.
        _upstreamHandler.Payload = new
        {
            answer = "Bạn có thể xem các bác sĩ còn lịch bên dưới.",
            answer_source = "llm",
            sources = Array.Empty<string>(),
            analysis = new
            {
                safety = new { urgent_warning = false, requires_clarification = false },
                ml = new { predictions = Array.Empty<object>() },
            },
        };

        var sut = CreateSut();
        var response = await sut.ChatAsync(1, "bác sĩ tim mạch nào còn lịch hôm nay");

        Assert.NotNull(response.Doctors);
        var card = Assert.Single(response.Doctors!);
        Assert.Equal("DOC-002", card.DoctorCode);
        Assert.Equal("Khoa Tim mạch", card.DepartmentName);
    }

    [Fact]
    public async Task ChatAsync_NonBookingQuestionWithoutDepartmentHint_NoDoctorCards()
    {
        _upstreamHandler.Payload = new
        {
            answer = "Mình không thể tư vấn thuốc, bạn hỏi bác sĩ hoặc dược sĩ nhé.",
            answer_source = "llm",
            sources = Array.Empty<string>(),
            analysis = new
            {
                safety = new { urgent_warning = false, requires_clarification = false },
                ml = new { predictions = Array.Empty<object>() },
            },
        };

        var sut = CreateSut();
        var response = await sut.ChatAsync(1, "thuốc đau dạ dày uống gì");

        Assert.Null(response.Doctors);
    }

    [Fact]
    public async Task ChatAsync_ShiftIdsAreSlotPks_UsableAsSlotOrShiftId()
    {
        // Hợp đồng booking: CreateAppointmentRequest.SlotOrShiftId ở mode doctor parse thành
        // examination_slots PK (long). shiftId trong thẻ phải là PK đó dạng chuỗi.
        var sut = CreateSut();
        var response = await sut.ChatAsync(1, "tôi đau bụng nên khám khoa nào");

        Assert.NotNull(response.Doctors);
        foreach (var card in response.Doctors!)
        {
            foreach (var shift in card.NextShifts)
            {
                Assert.True(long.TryParse(shift.ShiftId, out var slotPk) && slotPk > 0);
                var slot = await _db.ExaminationSlots.FindAsync(slotPk);
                Assert.NotNull(slot); // id phải là examination_slots PK thật.
                Assert.Equal(long.Parse(card.DoctorId), slot!.DoctorId);
                Assert.Equal(long.Parse(card.ServiceId), slot.ServiceId);
            }
        }
    }

    [Fact]
    public async Task ChatAsync_ResponseSerializesDoctorsAsCamelCaseContract()
    {
        // Contract với FE: camelCase đúng tên doctorId/doctorCode/fullName/title/departmentName/
        // roomName/serviceId/examinationPrice/nextShifts[].{date,shiftId,label,remaining}.
        var sut = CreateSut();
        var response = await sut.ChatAsync(1, "tôi đau bụng nên khám khoa nào");

        var json = JsonSerializer.Serialize(response, new JsonSerializerOptions
        {
            PropertyNamingPolicy = JsonNamingPolicy.CamelCase,
        });

        using var doc = JsonDocument.Parse(json);
        var doctors = doc.RootElement.GetProperty("doctors");
        var first = doctors[0];

        Assert.True(first.TryGetProperty("doctorId", out _));
        Assert.True(first.TryGetProperty("doctorCode", out _));
        Assert.True(first.TryGetProperty("fullName", out _));
        Assert.True(first.TryGetProperty("title", out _));
        Assert.True(first.TryGetProperty("departmentName", out _));
        Assert.True(first.TryGetProperty("roomName", out _));
        Assert.True(first.TryGetProperty("serviceId", out _));
        Assert.True(first.TryGetProperty("examinationPrice", out _));

        var shift = first.GetProperty("nextShifts")[0];
        Assert.True(shift.TryGetProperty("date", out _));
        Assert.True(shift.TryGetProperty("shiftId", out _));
        Assert.True(shift.TryGetProperty("label", out _));
        Assert.True(shift.TryGetProperty("remaining", out _));
    }
}
