using MedFlow.Application.DTOs.Policies;
using MedFlow.Application.Interfaces.Persistence;
using MedFlow.Application.Services.Ai;
using MedFlow.Application.Services.Policies;
using MedFlow.Domain.Entities;
using MedFlow.Domain.Enums;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Storage;

namespace MedFlow.UnitTests.Ai;

/// <summary>
/// Unit test cho <see cref="AiChatDoctorCardBuilder"/>: lọc bác sĩ hết ca, giới hạn 3 bác sĩ/khoa
/// và 3 ca/bác sĩ, giá theo cấu hình bác sĩ, demo-time-aware (lead-time 2h theo giờ pin),
/// nhận diện tên/ý định không dấu. InMemory EF — các rule window/lead/resource đều chạy in-memory
/// giống production vì pipeline filter của booking đã là in-memory sau query.
/// </summary>
public sealed class AiChatDoctorCardBuilderTests : IDisposable
{
    private sealed class DoctorCardTestDbContext : DbContext, IApplicationDbContext
    {
        public DoctorCardTestDbContext(DbContextOptions<DoctorCardTestDbContext> options)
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
            modelBuilder.Entity<Patient>().HasKey(p => p.Id);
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
            => new("DbSet này không được dùng trong AiChatDoctorCardBuilderTests.");
    }

    private sealed class StubPolicyService : IAppointmentPolicyService
    {
        private readonly int _bookingWindowDays;
        private readonly int _bookingLeadHours;

        public StubPolicyService(int bookingWindowDays = 30, int bookingLeadHours = 2)
        {
            _bookingWindowDays = bookingWindowDays;
            _bookingLeadHours = bookingLeadHours;
        }

        public Task<AppointmentPolicyDto> GetEffectiveAsync(long hospitalId, CancellationToken ct = default)
            => Task.FromResult(new AppointmentPolicyDto(
                BookingWindowDays: _bookingWindowDays,
                BookingLeadHours: _bookingLeadHours,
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

    // Demo time pin: 2026-12-22 07:50:00 UTC = 2026-12-22 14:50:00 giờ VN — đúng giờ demo.
    private static readonly DateTimeOffset DemoUtcNow = new(2026, 12, 22, 7, 50, 0, TimeSpan.Zero);

    private readonly DoctorCardTestDbContext _db;

    public AiChatDoctorCardBuilderTests()
    {
        var options = new DbContextOptionsBuilder<DoctorCardTestDbContext>()
            .UseInMemoryDatabase($"DoctorCardTests_{Guid.NewGuid():N}")
            .Options;

        _db = new DoctorCardTestDbContext(options);
        SeedBaseData(_db);
    }

    public void Dispose() => _db.Dispose();

    private static void SeedBaseData(DoctorCardTestDbContext db)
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
            new User { Id = 104, Email = "d4@test.local", AccountStatus = AccountStatus.ACTIVE },
            new User { Id = 105, Email = "d5@test.local", AccountStatus = AccountStatus.ACTIVE },
            new User { Id = 106, Email = "d6@test.local", AccountStatus = AccountStatus.ACTIVE });

        // 4 bác sĩ khoa GI (đủ để test giới hạn 3/khoa), 2 bác sĩ khoa CARD.
        db.Staff.AddRange(
            new Staff { Id = 1, UserId = 101, HospitalId = 1, DepartmentId = 1, StaffCode = "STF-001", FullName = "BS Nguyễn Minh Đức", Status = "ACTIVE" },
            new Staff { Id = 2, UserId = 102, HospitalId = 1, DepartmentId = 1, StaffCode = "STF-002", FullName = "BS Võ Văn Hòa", Status = "ACTIVE" },
            new Staff { Id = 3, UserId = 103, HospitalId = 1, DepartmentId = 1, StaffCode = "STF-003", FullName = "BS Tô Minh Long", Status = "ACTIVE" },
            new Staff { Id = 4, UserId = 104, HospitalId = 1, DepartmentId = 1, StaffCode = "STF-004", FullName = "BS Lê Hoàng Nam", Status = "ACTIVE" },
            new Staff { Id = 5, UserId = 105, HospitalId = 1, DepartmentId = 2, StaffCode = "STF-005", FullName = "BS Trần Thu Hà", Status = "ACTIVE" },
            new Staff { Id = 6, UserId = 106, HospitalId = 1, DepartmentId = 2, StaffCode = "STF-006", FullName = "BS Huỳnh Phương Nhi", Status = "ACTIVE" });

        db.Doctors.AddRange(
            new Doctor { Id = 1, StaffId = 1, HospitalId = 1, DoctorCode = "DOC-001", ProfessionalTitle = "BS.CKI", IsActive = true, DefaultRoomId = 1 },
            new Doctor { Id = 2, StaffId = 2, HospitalId = 1, DoctorCode = "DOC-004", ProfessionalTitle = "BS.CKII", IsActive = true },
            new Doctor { Id = 3, StaffId = 3, HospitalId = 1, DoctorCode = "DOC-005", ProfessionalTitle = "BS", IsActive = true },
            new Doctor { Id = 4, StaffId = 4, HospitalId = 1, DoctorCode = "DOC-003", ProfessionalTitle = "BS.CKI", IsActive = true, DefaultRoomId = 1 },
            new Doctor { Id = 5, StaffId = 5, HospitalId = 1, DoctorCode = "DOC-002", ProfessionalTitle = "TS.BS", IsActive = true, DefaultRoomId = 2 },
            new Doctor { Id = 6, StaffId = 6, HospitalId = 1, DoctorCode = "DOC-006", ProfessionalTitle = "BS.CKI", IsActive = true, DefaultRoomId = 2 });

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

        // Giá riêng theo bác sĩ cho DOC-004: 240k (đang hiệu lực tại giờ demo).
        db.DoctorServicePrices.Add(new DoctorServicePrice
        {
            Id = 1,
            DoctorId = 2,
            ServiceId = 1,
            PriceAmount = 240_000m,
            EffectiveFrom = new DateTime(2026, 1, 1),
            EffectiveTo = null,
        });

        // Tất cả bác sĩ được authorize dịch vụ khám lần đầu của khoa mình.
        foreach (var (doctorId, serviceId) in new[] { (1, 1), (2, 1), (3, 1), (4, 1), (5, 2), (6, 2) })
        {
            db.DoctorServiceAuthorizations.Add(new DoctorServiceAuthorization
            {
                DoctorId = doctorId,
                ServiceId = serviceId,
                IsActive = true,
            });
        }

        db.SaveChanges();
    }

    private static ExaminationSlot Slot(long id, long doctorId, long serviceId, long roomId, DateTime startsAt, int capacity = 3)
        => new()
        {
            Id = id,
            DoctorId = doctorId,
            ServiceId = serviceId,
            RoomId = roomId,
            StartsAt = startsAt,
            EndsAt = startsAt.AddHours(4),
            Capacity = capacity,
            Status = "OPEN",
        };

    private Task<IReadOnlyList<MedFlow.Application.DTOs.Ai.AiChatDoctorCardDto>> BuildAsync(
        IReadOnlyList<string> departmentCodes,
        string message = "",
        int leadHours = 2)
    {
        var timeProvider = new FixedTimeProvider(DemoUtcNow);
        return AiChatDoctorCardBuilder.BuildAsync(
            _db,
            new StubPolicyService(bookingLeadHours: leadHours),
            timeProvider,
            new AiChatDoctorCardBuilder.Request(departmentCodes, VietnameseUnaccented.StripLower(message)),
            CancellationToken.None);
    }

    // Giờ demo VN = 2026-12-22 14:50 → lead 2h đẩy min start lên 16:50 cùng ngày.
    private static DateTime DemoToday(int hour, int minute = 0) => new(2026, 12, 22, hour, minute, 0);
    private static DateTime DemoNextDay(int hour, int minute = 0) => new(2026, 12, 23, hour, minute, 0);

    [Fact]
    public async Task BuildAsync_DoctorWithEveningShift_AppearsWithCorrectCardShape()
    {
        _db.ExaminationSlots.Add(Slot(101, 2, 1, 1, DemoToday(17, 0)));
        await _db.SaveChangesAsync();

        var cards = await BuildAsync(["GI"], "bac si tieu hoa nao con lich hom nay");

        var card = Assert.Single(cards);
        Assert.Equal("2", card.DoctorId);
        Assert.Equal("DOC-004", card.DoctorCode);
        Assert.Equal("BS Võ Văn Hòa", card.FullName);
        Assert.Equal("BS.CKII", card.Title);
        Assert.Equal("Khoa Tiêu hóa", card.DepartmentName);
        Assert.Null(card.RoomName); // DOC-004 không có default room trong seed test.
        Assert.Equal("1", card.ServiceId);
        Assert.Equal(240_000m, card.ExaminationPrice); // giá riêng của bác sĩ thắng giá dịch vụ.

        var shift = Assert.Single(card.NextShifts);
        Assert.Equal("2026-12-22", shift.Date);
        Assert.Equal("101", shift.ShiftId); // examination_slots PK dạng chuỗi — truyền thẳng vào SlotOrShiftId.
        Assert.Equal("17:00–21:00", shift.Label);
        Assert.Equal(3, shift.Remaining);
    }

    [Fact]
    public async Task BuildAsync_ShiftInsideLeadTime_IsExcluded()
    {
        // Ca 15:30 < 16:50 (now 14:50 + 2h) → không đặt được, bác sĩ bị loại khỏi danh sách.
        _db.ExaminationSlots.Add(Slot(101, 2, 1, 1, DemoToday(15, 30)));
        await _db.SaveChangesAsync();

        var cards = await BuildAsync(["GI"], "bac si nao con lich");

        Assert.Empty(cards);
    }

    [Fact]
    public async Task BuildAsync_DoctorWithoutOpenShifts_IsExcluded()
    {
        // Bác sĩ 1 có ca nhưng đã FULL hết chỗ (capacity - booked = 0); bác sĩ 2 không có ca nào.
        _db.ExaminationSlots.Add(Slot(101, 1, 1, 1, DemoToday(17, 0), capacity: 2));
        _db.Appointments.AddRange(
            new Appointment { Id = 1, SlotId = 101, PatientId = 1, Status = "BOOKED" },
            new Appointment { Id = 2, SlotId = 101, PatientId = 2, Status = "BOOKED" });
        await _db.SaveChangesAsync();

        var cards = await BuildAsync(["GI"], "bac si nao con lich");

        Assert.Empty(cards);
    }

    [Fact]
    public async Task BuildAsync_CancelledAndNoShowBookings_DoNotConsumeCapacity()
    {
        _db.ExaminationSlots.Add(Slot(101, 1, 1, 1, DemoToday(17, 0), capacity: 3));
        _db.Appointments.AddRange(
            new Appointment { Id = 1, SlotId = 101, PatientId = 1, Status = "CANCELLED" },
            new Appointment { Id = 2, SlotId = 101, PatientId = 2, Status = "NO_SHOW" },
            new Appointment { Id = 3, SlotId = 101, PatientId = 3, Status = "BOOKED" });
        await _db.SaveChangesAsync();

        var cards = await BuildAsync(["GI"], "dat lich kham");

        var card = Assert.Single(cards);
        Assert.Equal(2, Assert.Single(card.NextShifts).Remaining);
    }

    [Fact]
    public async Task BuildAsync_MaxThreeDoctorsPerDepartment()
    {
        // Cả 4 bác sĩ GI đều có ca tối nay → chỉ 3 bác sĩ đầu (theo Id) xuất hiện.
        long slotId = 100;
        foreach (var doctorId in new[] { 1L, 2L, 3L, 4L })
        {
            _db.ExaminationSlots.Add(Slot(slotId++, doctorId, 1, 1, DemoToday(17, 0)));
        }
        await _db.SaveChangesAsync();

        var cards = await BuildAsync(["GI"], "dat lich kham tieu hoa");

        Assert.Equal(3, cards.Count);
        Assert.DoesNotContain(cards, c => c.DoctorId == "4"); // bác sĩ Id lớn nhất bị cắt theo quota.
    }

    [Fact]
    public async Task BuildAsync_MaxThreeShiftsPerDoctor_NearestFirst()
    {
        _db.ExaminationSlots.AddRange(
            Slot(101, 2, 1, 1, DemoToday(17, 0)),
            Slot(102, 2, 1, 1, DemoNextDay(8, 0)),
            Slot(103, 2, 1, 1, DemoNextDay(13, 30)),
            Slot(104, 2, 1, 1, DemoNextDay(17, 0))); // ca thứ 4 — phải bị cắt.
        await _db.SaveChangesAsync();

        var cards = await BuildAsync(["GI"], "dat lich");

        var card = Assert.Single(cards);
        Assert.Equal(3, card.NextShifts.Count);
        Assert.Equal("101", card.NextShifts[0].ShiftId);
        Assert.Equal("102", card.NextShifts[1].ShiftId);
        Assert.Equal("103", card.NextShifts[2].ShiftId);
        // Thứ tự thời gian tăng dần — ca gần nhất trước.
        Assert.True(string.CompareOrdinal(card.NextShifts[0].Date, card.NextShifts[1].Date) <= 0);
    }

    [Fact]
    public async Task BuildAsync_MentionedDoctorNameUnaccented_GoesFirst()
    {
        // Cả 4 bác sĩ GI có ca; bác sĩ 4 (Lê Hoàng Nam) đáng lẽ bị cắt theo quota nhưng được
        // nhắc tên trong câu hỏi → đứng đầu danh sách.
        long slotId = 100;
        foreach (var doctorId in new[] { 1L, 2L, 3L, 4L })
        {
            _db.ExaminationSlots.Add(Slot(slotId++, doctorId, 1, 1, DemoToday(17, 0)));
        }
        await _db.SaveChangesAsync();

        var cards = await BuildAsync(["GI"], "dat lich voi bac si le hoang nam");

        Assert.NotEmpty(cards);
        Assert.Equal("4", cards[0].DoctorId);
        Assert.Equal("BS Lê Hoàng Nam", cards[0].FullName);
    }

    [Fact]
    public async Task BuildAsync_MentionedDoctorWithAccents_MatchesUnaccentedDbName()
    {
        // Người dùng gõ có dấu "Võ Văn Hòa" — StripLower trong service xử lý; ở đây test trực tiếp
        // qua message đã strip (builder nhận unaccented). Test mức intent thực ở file service tests.
        _db.ExaminationSlots.Add(Slot(101, 2, 1, 1, DemoToday(17, 0)));
        await _db.SaveChangesAsync();

        // Không truyền department nào — chỉ dựa vào tên bác sĩ trong câu hỏi.
        var cards = await BuildAsync([], "toi muon kham bac si vo van hoa");

        var card = Assert.Single(cards);
        Assert.Equal("DOC-004", card.DoctorCode);
    }

    [Fact]
    public async Task BuildAsync_MentionedDoctorOutsideSuggestedDepartment_StillAppears()
    {
        // Bác sĩ khoa CARD (Trần Thu Hà) được nhắc tên trong khi khoa gợi ý là GI.
        _db.ExaminationSlots.AddRange(
            Slot(101, 1, 1, 1, DemoToday(17, 0)),
            Slot(102, 5, 2, 2, DemoToday(17, 0)));
        await _db.SaveChangesAsync();

        var cards = await BuildAsync(["GI"], "dat lich voi bac si tran thu ha");

        Assert.Equal(2, cards.Count);
        Assert.Equal("5", cards[0].DoctorId); // bác sĩ được nhắc tên đứng đầu.
        Assert.Equal("Khoa Tim mạch", cards[0].DepartmentName);
    }

    [Fact]
    public async Task BuildAsync_NoDepartmentAndNoMention_ReturnsEmpty()
    {
        _db.ExaminationSlots.Add(Slot(101, 1, 1, 1, DemoToday(17, 0)));
        await _db.SaveChangesAsync();

        var cards = await BuildAsync([], "toi bi dau bung");

        Assert.Empty(cards);
    }

    [Fact]
    public async Task BuildAsync_PriceFallsBackToServiceDefault_WhenNoDoctorPrice()
    {
        _db.ExaminationSlots.Add(Slot(101, 1, 1, 1, DemoToday(17, 0)));
        await _db.SaveChangesAsync();

        var cards = await BuildAsync(["GI"], "dat lich");

        var card = Assert.Single(cards, c => c.DoctorId == "1");
        Assert.Equal(200_000m, card.ExaminationPrice); // giá mặc định của EX-GI-01.
    }

    [Fact]
    public async Task BuildAsync_ExpiredDoctorPrice_FallsBackToServiceDefault()
    {
        // Giá bác sĩ hết hiệu lực trước giờ demo → phải dùng giá dịch vụ.
        _db.DoctorServicePrices.Add(new DoctorServicePrice
        {
            Id = 99,
            DoctorId = 1,
            ServiceId = 1,
            PriceAmount = 999_000m,
            EffectiveFrom = new DateTime(2026, 1, 1),
            EffectiveTo = new DateTime(2026, 6, 1), // đã hết hiệu lực trước 22/12.
        });
        _db.ExaminationSlots.Add(Slot(101, 1, 1, 1, DemoToday(17, 0)));
        await _db.SaveChangesAsync();

        var cards = await BuildAsync(["GI"], "dat lich");

        var card = Assert.Single(cards, c => c.DoctorId == "1");
        Assert.Equal(200_000m, card.ExaminationPrice);
    }

    [Fact]
    public async Task BuildAsync_InactiveDoctor_IsExcluded()
    {
        var doctor = await _db.Doctors.FindAsync(1L);
        doctor!.IsActive = false;
        _db.ExaminationSlots.Add(Slot(101, 1, 1, 1, DemoToday(17, 0)));
        _db.ExaminationSlots.Add(Slot(102, 2, 1, 1, DemoToday(17, 0)));
        await _db.SaveChangesAsync();

        var cards = await BuildAsync(["GI"], "dat lich");

        Assert.DoesNotContain(cards, c => c.DoctorId == "1");
        Assert.Contains(cards, c => c.DoctorId == "2");
    }

    [Fact]
    public async Task BuildAsync_InactiveStaff_IsExcluded()
    {
        var staff = await _db.Staff.FindAsync(1L);
        staff!.Status = "INACTIVE";
        _db.ExaminationSlots.Add(Slot(101, 1, 1, 1, DemoToday(17, 0)));
        await _db.SaveChangesAsync();

        var cards = await BuildAsync(["GI"], "dat lich");

        Assert.DoesNotContain(cards, c => c.DoctorId == "1");
    }

    [Fact]
    public async Task BuildAsync_ServiceNotOnlineBookable_DoctorExcluded()
    {
        var service = await _db.Services.FindAsync(1L);
        service!.AllowsOnlineBooking = false;
        _db.ExaminationSlots.Add(Slot(101, 1, 1, 1, DemoToday(17, 0)));
        await _db.SaveChangesAsync();

        var cards = await BuildAsync(["GI"], "dat lich");

        Assert.Empty(cards);
    }

    [Fact]
    public async Task BuildAsync_SlotBeyondBookingWindow_IsExcluded()
    {
        // Window 30 ngày từ 22/12 → tối đa 21/01/2027. Slot 25/01/2027 ngoài window.
        _db.ExaminationSlots.Add(Slot(101, 1, 1, 1, new DateTime(2027, 1, 25, 8, 0, 0)));
        await _db.SaveChangesAsync();

        var cards = await BuildAsync(["GI"], "dat lich");

        Assert.Empty(cards);
    }

    [Fact]
    public async Task BuildAsync_RoomNameFromDefaultRoom()
    {
        _db.ExaminationSlots.Add(Slot(101, 1, 1, 1, DemoToday(17, 0)));
        await _db.SaveChangesAsync();

        var cards = await BuildAsync(["GI"], "dat lich");

        var card = Assert.Single(cards, c => c.DoctorId == "1");
        Assert.Equal("Khám Tiêu hóa 101", card.RoomName);
    }

    [Fact]
    public void VietnameseUnaccented_StripsDiacritics()
    {
        Assert.Equal("dat lich voi bac si vo van hoa", VietnameseUnaccented.StripLower("đặt lịch với bác sĩ Võ Văn Hòa"));
        Assert.Equal("tieu hoa", VietnameseUnaccented.StripLower("Tiêu hoá"));
        Assert.Equal("duong", VietnameseUnaccented.StripLower("Đường"));
    }

    [Fact]
    public void DoctorBookingIntent_DetectsBookingAndDoctorKeywords()
    {
        Assert.True(DoctorBookingIntent.HasDoctorOrBookingIntent("bac si tieu hoa nao con lich"));
        Assert.True(DoctorBookingIntent.HasDoctorOrBookingIntent("toi muon dat lich kham"));
        Assert.True(DoctorBookingIntent.HasDoctorOrBookingIntent("lich con trong khong"));
        Assert.True(DoctorBookingIntent.HasDoctorOrBookingIntent("kham khoa tieu hoa o dau"));
        Assert.False(DoctorBookingIntent.HasDoctorOrBookingIntent("toi bi dau bung tren ron"));
        Assert.False(DoctorBookingIntent.HasDoctorOrBookingIntent("thuoc dau da day uong gi"));
    }

    [Fact]
    public void IndexOfMentionedName_StripsTitlePrefixesAndWordBounds()
    {
        Assert.True(AiChatDoctorCardBuilder.IndexOfMentionedName("dat lich voi bac si vo van hoa", "BS Võ Văn Hòa") >= 0);
        Assert.True(AiChatDoctorCardBuilder.IndexOfMentionedName("kham vo van hoa", "BS Võ Văn Hòa") >= 0);
        // Không khớp khi câu hỏi không hề nhắc tên bác sĩ.
        Assert.Equal(-1, AiChatDoctorCardBuilder.IndexOfMentionedName("toi bi dau bung", "BS Võ Văn Hòa"));
        Assert.Equal(-1, AiChatDoctorCardBuilder.IndexOfMentionedName("nha thuong tien xet nghiem", "BS Trần Thu Hà"));
    }

    [Fact]
    public void IndexOfMentionedName_WordBoundaryPreventsPartialNameMatch()
    {
        // "le hoang nam" khớp đúng; nhưng một tên ngắn không được khớp substring giữa từ khác.
        // Ví dụ tên "Nam" (sau strip) không được khớp trong "nam dinh" — ở đây kiểm tra bác sĩ
        // "BS Lê Hoàng Nam" KHÔNG khớp câu chỉ chứa một phần tên bị dính vào từ khác.
        Assert.Equal(-1, AiChatDoctorCardBuilder.IndexOfMentionedName("le hoang namdinh xin loi", "BS Lê Hoàng Nam"));
        Assert.True(AiChatDoctorCardBuilder.IndexOfMentionedName("dat lich bac si le hoang nam giup toi", "BS Lê Hoàng Nam") >= 0);
    }
}
