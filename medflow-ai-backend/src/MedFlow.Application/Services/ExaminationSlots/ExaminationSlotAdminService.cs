using System.Globalization;
using System.Net;
using System.Text.Json;
using MedFlow.Application.Common.Time;
using MedFlow.Application.DTOs.ExaminationSlots;
using MedFlow.Application.Interfaces.Persistence;
using MedFlow.Application.Interfaces.Services;
using MedFlow.Application.Services.Appointments;
using MedFlow.Application.Services.Notifications;
using MedFlow.Application.Services.Visits;
using MedFlow.Domain.Constants;
using MedFlow.Domain.Entities;
using MedFlow.Domain.Enums;
using MedFlow.Domain.Exceptions;
using Microsoft.EntityFrameworkCore;

namespace MedFlow.Application.Services.ExaminationSlots;

public sealed class ExaminationSlotAdminService : IExaminationSlotAdminService
{
    public const string SlotClosedAuditAction = "EXAMINATION_SLOT_CLOSED";
    public const string SlotReopenedAuditAction = "EXAMINATION_SLOT_REOPENED";
    public const string SlotAuditEntityType = "ExaminationSlot";

    public const string ActionKeepExisting = "KEEP_EXISTING";
    public const string ActionRescheduleRequired = "RESCHEDULE_REQUIRED";
    public const string AppointmentBulkCancelledAuditAction = "APPOINTMENT_BULK_CANCELLED";
    public const string AppointmentBulkRescheduledAuditAction = "APPOINTMENT_BULK_RESCHEDULED";

    private const string UnknownFacilityFallback = "Chưa cập nhật";
    private const int MinOtherNoteLength = 5;
    private const int MinBulkReasonLength = 10;
    private const int MaxNoteLength = 500;
    private const int MaxBulkItems = 50;

    private static readonly string[] AllowedSlotAdminPermissions =
    [
        PermissionCodes.HospitalConfig,
        PermissionCodes.VisitAssign,
        PermissionCodes.QueueManage,
    ];

    private static readonly IReadOnlyDictionary<string, string> CloseReasonLabels =
        new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase)
        {
            ["DOCTOR_UNAVAILABLE"] = "Bác sĩ bận đột xuất / công tác / hội chẩn chuyên môn",
            ["EQUIPMENT_MAINTENANCE"] = "Bảo trì buồng khám / trang thiết bị chuyên dụng",
            ["SCHEDULE_ADJUSTMENT"] = "Điều chỉnh phân bổ lịch hoạt động của khoa / phòng",
            ["EMERGENCY"] = "Sự cố vận hành khẩn cấp / bất khả kháng",
            ["OTHER"] = "Lý do khác (ghi rõ lý do)",
        };

    private readonly IApplicationDbContext _db;
    private readonly TimeProvider _timeProvider;
    public ExaminationSlotAdminService(IApplicationDbContext db, TimeProvider? timeProvider = null)
    {
        _db = db;
        _timeProvider = timeProvider ?? TimeProvider.System;
    }

    public async Task<ExaminationSlotAdminListResponseDto> GetExaminationSlotListAsync(
        long actorUserId,
        GetExaminationSlotListRequest request,
        CancellationToken ct = default)
    {
        ArgumentNullException.ThrowIfNull(request);

        if (request.Page < 1)
        {
            throw new ArgumentException("Trang yêu cầu phải lớn hơn hoặc bằng 1.", nameof(request.Page));
        }

        if (request.PageSize < 1 || request.PageSize > 100)
        {
            throw new ArgumentException("Số lượng bản ghi trên một trang phải từ 1 đến 100.", nameof(request.PageSize));
        }

        var nowUtc = HospitalClock.GetUtcNow(_timeProvider);
        var (isSystemAdmin, actorHospitalId) = await EnsureAdminAccessAsync(actorUserId, nowUtc, ct);

        var baseQuery = _db.ExaminationSlots.AsNoTracking();
        if (!isSystemAdmin && actorHospitalId.HasValue)
        {
            var scopedHospitalId = actorHospitalId.Value;
            baseQuery = baseQuery.Where(s =>
                (s.Room != null && (s.Room.HospitalId == scopedHospitalId || (s.Room.Department != null && s.Room.Department.HospitalId == scopedHospitalId))) ||
                (s.Doctor != null && (s.Doctor.HospitalId == scopedHospitalId || (s.Doctor.Staff != null && s.Doctor.Staff.HospitalId == scopedHospitalId))) ||
                (s.Service != null && (s.Service.HospitalId == scopedHospitalId || (s.Service.Department != null && s.Service.Department.HospitalId == scopedHospitalId))));
        }

        // 1. Calculate overall metrics across all examination slots
        var nowLocal = HospitalClock.GetNow(_timeProvider);
        var today = nowLocal.Date;
        var in7Days = today.AddDays(8); // next 7 full days

        var allSlotsForMetrics = await baseQuery
            .Select(s => new
            {
                s.Id,
                s.Status,
                s.StartsAt,
                s.Capacity,
                s.DoctorId,
                s.ServiceId,
                s.RoomId
            })
            .ToListAsync(ct);

        var allActiveAppointments = await _db.Appointments.AsNoTracking()
            .Where(a => a.SlotId != null &&
                        (a.Status == null ||
                         (a.Status.ToUpper() != "CANCELLED" && a.Status.ToUpper() != AppointmentBookingRules.NoShowStatus)))
            .Select(a => a.SlotId!.Value)
            .ToListAsync(ct);

        var appointmentCountMap = allActiveAppointments
            .GroupBy(slotId => slotId)
            .ToDictionary(g => g.Key, g => g.Count());

        var totalAll = allSlotsForMetrics.Count;
        var openCount = allSlotsForMetrics.Count(s =>
            string.Equals(s.Status, "OPEN", StringComparison.OrdinalIgnoreCase) ||
            string.Equals(s.Status, "FULL", StringComparison.OrdinalIgnoreCase));
        var bookedCount = allSlotsForMetrics.Count(s => appointmentCountMap.ContainsKey(s.Id) && appointmentCountMap[s.Id] > 0);
        var upcomingCount = allSlotsForMetrics.Count(s => s.StartsAt.HasValue && s.StartsAt.Value >= today && s.StartsAt.Value < in7Days);
        var reviewCount = allSlotsForMetrics.Count(s =>
            string.Equals(s.Status, "CLOSED", StringComparison.OrdinalIgnoreCase) ||
            s.DoctorId == null ||
            s.ServiceId == null ||
            s.RoomId == null ||
            (s.Capacity.HasValue && s.Capacity.Value > 0 && appointmentCountMap.TryGetValue(s.Id, out var count) && count > s.Capacity.Value));

        var metrics = new ExaminationSlotMetricsDto(
            Total: totalAll,
            OpenCount: openCount,
            BookedCount: bookedCount,
            UpcomingCount: upcomingCount,
            ReviewCount: reviewCount
        );

        // 2. Build filtered query with navigations
        var filteredQuery = baseQuery
            .Include(s => s.Doctor)
                .ThenInclude(d => d!.Staff)
            .Include(s => s.Doctor)
                .ThenInclude(d => d!.Specialty)
            .Include(s => s.Service)
                .ThenInclude(srv => srv!.Specialty)
            .Include(s => s.Service)
                .ThenInclude(srv => srv!.Department)
            .Include(s => s.Room)
                .ThenInclude(r => r!.Department)
            .AsQueryable();

        // Keyword filter
        if (!string.IsNullOrWhiteSpace(request.Keyword))
        {
            var kw = request.Keyword.Trim().ToLowerInvariant();

            long? keywordSlotId = null;
            if (kw.StartsWith("slt-", StringComparison.OrdinalIgnoreCase))
            {
                var rawNum = kw["slt-".Length..].TrimStart('0');
                if (long.TryParse(string.IsNullOrEmpty(rawNum) ? "0" : rawNum, NumberStyles.Integer, CultureInfo.InvariantCulture, out var parsedId))
                {
                    keywordSlotId = parsedId;
                }
            }
            else if (long.TryParse(kw, NumberStyles.Integer, CultureInfo.InvariantCulture, out var parsedId))
            {
                keywordSlotId = parsedId;
            }

            filteredQuery = filteredQuery.Where(s =>
                (keywordSlotId.HasValue && s.Id == keywordSlotId.Value) ||
                (s.Doctor != null && s.Doctor.Staff != null && s.Doctor.Staff.FullName.ToLower().Contains(kw)) ||
                (s.Doctor != null && s.Doctor.DoctorCode.ToLower().Contains(kw)) ||
                (s.Service != null && s.Service.Name.ToLower().Contains(kw)) ||
                (s.Service != null && s.Service.ServiceCode.ToLower().Contains(kw)) ||
                (s.Doctor != null && s.Doctor.Specialty != null && s.Doctor.Specialty.Name.ToLower().Contains(kw)) ||
                (s.Service != null && s.Service.Specialty != null && s.Service.Specialty.Name.ToLower().Contains(kw)) ||
                (s.Room != null && s.Room.RoomCode.ToLower().Contains(kw)) ||
                (s.Room != null && s.Room.Name.ToLower().Contains(kw)));
        }

        // Exact Date filter (yyyy-MM-dd)
        if (!string.IsNullOrWhiteSpace(request.Date))
        {
            if (DateTime.TryParseExact(request.Date.Trim(), "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None, out var parsedDate)
                || DateTime.TryParse(request.Date.Trim(), CultureInfo.InvariantCulture, DateTimeStyles.None, out parsedDate))
            {
                var dayStart = parsedDate.Date;
                var dayEnd = dayStart.AddDays(1);
                filteredQuery = filteredQuery.Where(s => s.StartsAt.HasValue && s.StartsAt.Value >= dayStart && s.StartsAt.Value < dayEnd);
            }
        }

        // Date range filters
        if (!string.IsNullOrWhiteSpace(request.FromDate))
        {
            if (DateTime.TryParse(request.FromDate.Trim(), CultureInfo.InvariantCulture, DateTimeStyles.None, out var fromDate))
            {
                var fromStart = fromDate.Date;
                filteredQuery = filteredQuery.Where(s => s.StartsAt.HasValue && s.StartsAt.Value >= fromStart);
            }
        }

        if (!string.IsNullOrWhiteSpace(request.ToDate))
        {
            if (DateTime.TryParse(request.ToDate.Trim(), CultureInfo.InvariantCulture, DateTimeStyles.None, out var toDate))
            {
                var toEnd = toDate.Date.AddDays(1);
                filteredQuery = filteredQuery.Where(s => s.StartsAt.HasValue && s.StartsAt.Value < toEnd);
            }
        }

        // Doctor filter
        if (request.DoctorId.HasValue)
        {
            filteredQuery = filteredQuery.Where(s => s.DoctorId == request.DoctorId.Value);
        }

        // Service filter
        if (request.ServiceId.HasValue)
        {
            filteredQuery = filteredQuery.Where(s => s.ServiceId == request.ServiceId.Value);
        }

        // Room filter
        if (request.RoomId.HasValue)
        {
            filteredQuery = filteredQuery.Where(s => s.RoomId == request.RoomId.Value);
        }

        // Specialty ID filter
        if (request.SpecialtyId.HasValue)
        {
            filteredQuery = filteredQuery.Where(s =>
                (s.Doctor != null && s.Doctor.SpecialtyId == request.SpecialtyId.Value) ||
                (s.Service != null && s.Service.SpecialtyId == request.SpecialtyId.Value));
        }

        // Specialty Name filter
        if (!string.IsNullOrWhiteSpace(request.Specialty))
        {
            var spec = request.Specialty.Trim().ToLowerInvariant();
            filteredQuery = filteredQuery.Where(s =>
                (s.Doctor != null && s.Doctor.Specialty != null && s.Doctor.Specialty.Name.ToLower().Contains(spec)) ||
                (s.Service != null && s.Service.Specialty != null && s.Service.Specialty.Name.ToLower().Contains(spec)));
        }

        // Status filter
        if (!string.IsNullOrWhiteSpace(request.Status) && !string.Equals(request.Status, "ALL", StringComparison.OrdinalIgnoreCase))
        {
            var st = request.Status.Trim().ToUpperInvariant();
            if (st == "CLOSED")
            {
                filteredQuery = filteredQuery.Where(s => s.Status.ToUpper() == "CLOSED");
            }
            else if (st == "OPEN")
            {
                // ADR 0081: OPEN nghĩa là "admin đang mở" — bao gồm cả stored FULL legacy
                // (FULL là derived, không còn là trạng thái lưu trữ riêng).
                filteredQuery = filteredQuery.Where(s => s.Status.ToUpper() == "OPEN" || s.Status.ToUpper() == "FULL");
            }
            else if (st == "FULL")
            {
                filteredQuery = filteredQuery.Where(s => s.Status.ToUpper() == "FULL");
            }
        }

        // 3. Count total matching rows and calculate total pages
        var totalFiltered = await filteredQuery.CountAsync(ct);
        var totalPages = totalFiltered == 0 ? 1 : (int)Math.Ceiling((double)totalFiltered / request.PageSize);

        // 4. Fetch page slice
        var pageEntities = await filteredQuery
            .OrderBy(s => s.StartsAt)
            .ThenBy(s => s.Id)
            .Skip((request.Page - 1) * request.PageSize)
            .Take(request.PageSize)
            .ToListAsync(ct);

        // 5. Query active appointment counts for the page slice
        var pageSlotIds = pageEntities.Select(s => s.Id).ToList();
        var pageAppointments = await _db.Appointments.AsNoTracking()
            .Where(a => a.SlotId != null &&
                        pageSlotIds.Contains(a.SlotId.Value) &&
                        (a.Status == null ||
                         (a.Status.ToUpper() != "CANCELLED" && a.Status.ToUpper() != AppointmentBookingRules.NoShowStatus)))
            .GroupBy(a => a.SlotId!.Value)
            .Select(g => new { SlotId = g.Key, Count = g.Count() })
            .ToDictionaryAsync(x => x.SlotId, x => x.Count, ct);
        var closedSlotIds = pageEntities
            .Where(s => string.Equals(s.Status?.Trim(), "CLOSED", StringComparison.OrdinalIgnoreCase))
            .Select(s => s.Id)
            .ToList();

        var closureMetadataMap = closedSlotIds.Count > 0
            ? await TryLoadClosureMetadataMapAsync(closedSlotIds, ct)
            : new Dictionary<long, SlotClosureMetadata>();

        var hospitalsById = await LoadHospitalsByIdAsync(pageEntities, ct);

        // 6. Map to DTOs
        var items = pageEntities.Select(slot =>
        {
            var booked = pageAppointments.TryGetValue(slot.Id, out var count) ? count : 0;
            closureMetadataMap.TryGetValue(slot.Id, out var closureMeta);
            return MapSlotToItemDto(slot, booked, closureMeta, hospitalsById);
        }).ToList();

        return new ExaminationSlotAdminListResponseDto(
            Data: items,
            Total: totalFiltered,
            Page: request.Page,
            PageSize: request.PageSize,
            TotalPages: totalPages,
            Metrics: metrics
        );
    }

    public async Task<ExaminationSlotAdminItemDto> CreateExaminationSlotAsync(
        long actorUserId,
        CreateExaminationSlotRequest request,
        CancellationToken ct = default,
        string? ipAddress = null)
    {
        ArgumentNullException.ThrowIfNull(request);

        // 1. Resolve & validate time window
        DateTime start;
        DateTime end;

        if (request.StartsAt.HasValue && request.EndsAt.HasValue)
        {
            start = request.StartsAt.Value;
            end = request.EndsAt.Value;
        }
        else if (!string.IsNullOrWhiteSpace(request.Date) &&
                 !string.IsNullOrWhiteSpace(request.StartTime) &&
                 !string.IsNullOrWhiteSpace(request.EndTime))
        {
            if (!DateTime.TryParseExact(request.Date.Trim(), "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None, out var parsedDate)
                && !DateTime.TryParse(request.Date.Trim(), CultureInfo.InvariantCulture, DateTimeStyles.None, out parsedDate))
            {
                throw new ArgumentException("Định dạng ngày không hợp lệ (YYYY-MM-DD).", nameof(request.Date));
            }

            if (!TimeOnly.TryParseExact(request.StartTime.Trim(), "HH:mm", CultureInfo.InvariantCulture, DateTimeStyles.None, out var startTime)
                && !TimeOnly.TryParse(request.StartTime.Trim(), CultureInfo.InvariantCulture, DateTimeStyles.None, out startTime))
            {
                throw new ArgumentException("Định dạng giờ bắt đầu không hợp lệ (HH:mm).", nameof(request.StartTime));
            }

            if (!TimeOnly.TryParseExact(request.EndTime.Trim(), "HH:mm", CultureInfo.InvariantCulture, DateTimeStyles.None, out var endTime)
                && !TimeOnly.TryParse(request.EndTime.Trim(), CultureInfo.InvariantCulture, DateTimeStyles.None, out endTime))
            {
                throw new ArgumentException("Định dạng giờ kết thúc không hợp lệ (HH:mm).", nameof(request.EndTime));
            }

            start = parsedDate.Date.Add(startTime.ToTimeSpan());
            end = parsedDate.Date.Add(endTime.ToTimeSpan());
        }
        else
        {
            throw new ArgumentException("Thời gian bắt đầu và kết thúc của khung giờ khám là bắt buộc.");
        }

        if (end <= start)
        {
            throw new ArgumentException("Giờ kết thúc phải sau giờ bắt đầu.");
        }

        // 2. Validate capacity & status
        var capacity = request.Capacity ?? 8;
        if (capacity < 1 || capacity > 100)
        {
            throw new ArgumentException("Sức chứa phải từ 1 đến 100 lượt.", nameof(request.Capacity));
        }

        var status = string.IsNullOrWhiteSpace(request.Status) ? "OPEN" : request.Status.Trim().ToUpperInvariant();
        if (status != "OPEN" && status != "CLOSED" && status != "FULL")
        {
            throw new ArgumentException("Trạng thái khung giờ không hợp lệ.", nameof(request.Status));
        }

        if (!request.ServiceId.HasValue &&
            string.IsNullOrWhiteSpace(request.ServiceCode) &&
            !request.DoctorId.HasValue &&
            string.IsNullOrWhiteSpace(request.DoctorCode))
        {
            throw new ArgumentException("Vui lòng chỉ định dịch vụ khám hoặc bác sĩ cho khung giờ khám.");
        }

        var nowUtc = HospitalClock.GetUtcNow(_timeProvider);
        var (isSystemAdmin, actorHospitalId) = await EnsureAdminAccessAsync(actorUserId, nowUtc, ct);

        // 3. Resolve & validate entities
        Service? service = null;
        if (request.ServiceId.HasValue)
        {
            if (request.ServiceId.Value <= 0)
            {
                throw new ArgumentException("Mã dịch vụ không hợp lệ.", nameof(request.ServiceId));
            }

            service = await _db.Services
                .Include(s => s.Specialty)
                .Include(s => s.Department)
                .FirstOrDefaultAsync(s => s.Id == request.ServiceId.Value, ct);

            if (service == null)
            {
                throw new KeyNotFoundException($"Không tìm thấy dịch vụ khám với ID {request.ServiceId.Value}.");
            }
        }
        else if (!string.IsNullOrWhiteSpace(request.ServiceCode))
        {
            var sCode = request.ServiceCode.Trim().ToLowerInvariant();
            service = await _db.Services
                .Include(s => s.Specialty)
                .Include(s => s.Department)
                .FirstOrDefaultAsync(s => s.ServiceCode.ToLower() == sCode, ct);

            if (service == null)
            {
                throw new KeyNotFoundException($"Không tìm thấy dịch vụ khám với mã {request.ServiceCode}.");
            }
        }

        if (service != null && service.IsActive == false)
        {
            throw new ArgumentException("Dịch vụ khám đang bị tạm ngưng hoặc không hoạt động.");
        }

        Doctor? doctor = null;
        if (request.DoctorId.HasValue)
        {
            if (request.DoctorId.Value <= 0)
            {
                throw new ArgumentException("Mã bác sĩ không hợp lệ.", nameof(request.DoctorId));
            }

            doctor = await _db.Doctors
                .Include(d => d.Staff)
                .Include(d => d.Specialty)
                .FirstOrDefaultAsync(d => d.Id == request.DoctorId.Value, ct);

            if (doctor == null)
            {
                throw new KeyNotFoundException($"Không tìm thấy bác sĩ với ID {request.DoctorId.Value}.");
            }
        }
        else if (!string.IsNullOrWhiteSpace(request.DoctorCode))
        {
            var dCode = request.DoctorCode.Trim().ToLowerInvariant();
            doctor = await _db.Doctors
                .Include(d => d.Staff)
                .Include(d => d.Specialty)
                .FirstOrDefaultAsync(d => d.DoctorCode.ToLower() == dCode, ct);

            if (doctor == null)
            {
                throw new KeyNotFoundException($"Không tìm thấy bác sĩ với mã {request.DoctorCode}.");
            }
        }

        if (doctor != null && !doctor.IsActive)
        {
            throw new ArgumentException("Bác sĩ đang không ở trạng thái hoạt động.");
        }

        HospitalRoom? room = null;
        if (request.RoomId.HasValue)
        {
            if (request.RoomId.Value <= 0)
            {
                throw new ArgumentException("Mã buồng khám không hợp lệ.", nameof(request.RoomId));
            }

            room = await _db.HospitalRooms
                .Include(r => r.Department)
                .FirstOrDefaultAsync(r => r.Id == request.RoomId.Value, ct);

            if (room == null)
            {
                throw new KeyNotFoundException($"Không tìm thấy buồng khám với ID {request.RoomId.Value}.");
            }
        }
        else if (!string.IsNullOrWhiteSpace(request.RoomCode))
        {
            var rCode = request.RoomCode.Trim().ToLowerInvariant();
            room = await _db.HospitalRooms
                .Include(r => r.Department)
                .FirstOrDefaultAsync(r => r.RoomCode.ToLower() == rCode, ct);

            if (room == null)
            {
                throw new KeyNotFoundException($"Không tìm thấy buồng khám với mã {request.RoomCode}.");
            }
        }

        // Must assign at least a doctor or a service
        if (service == null && doctor == null)
        {
            throw new ArgumentException("Vui lòng chỉ định dịch vụ khám hoặc bác sĩ cho khung giờ khám.");
        }

        await ValidateSlotEntitiesForSchedulingAsync(service, doctor, room, ct);
        EnsureReferencedEntitiesHospitalScope(service, doctor, room, isSystemAdmin, actorHospitalId);

        // 4. Check for schedule conflicts (Doctor or Room overlapping)
        if (doctor != null)
        {
            var doctorConflict = await _db.ExaminationSlots.AsNoTracking()
                .AnyAsync(s => s.DoctorId == doctor.Id
                            && s.Status.ToUpper() != "CLOSED"
                            && s.StartsAt < end
                            && s.EndsAt > start, ct);

            if (doctorConflict)
            {
                var docName = doctor.Staff?.FullName ?? doctor.DoctorCode;
                throw new InvalidOperationException($"Xung đột lịch bác sĩ: Bác sĩ {docName} đã có ca khám trùng khoảng thời gian từ {start:HH:mm} đến {end:HH:mm}.");
            }
        }

        if (room != null)
        {
            var roomConflict = await _db.ExaminationSlots.AsNoTracking()
                .AnyAsync(s => s.RoomId == room.Id
                            && s.Status.ToUpper() != "CLOSED"
                            && s.StartsAt < end
                            && s.EndsAt > start, ct);

            if (roomConflict)
            {
                var roomName = room.RoomCode ?? room.Name;
                throw new InvalidOperationException($"Xung đột buồng khám: Phòng {roomName} đã được xếp lịch cho ca khám khác trong khoảng thời gian từ {start:HH:mm} đến {end:HH:mm}.");
            }
        }

        // 5. Persist slot
        var slot = new ExaminationSlot
        {
            ServiceId = service?.Id,
            DoctorId = doctor?.Id,
            RoomId = room?.Id,
            StartsAt = start,
            EndsAt = end,
            Capacity = capacity,
            Status = NormalizeStoredSlotStatus(status)
        };

        _db.ExaminationSlots.Add(slot);
        await _db.SaveChangesAsync(ct);

        var createSlotHospitalId = ResolveEntitiesHospitalId(service, doctor, room) ?? actorHospitalId;
        TryAddSlotAuditLog(
            actorUserId: actorUserId,
            hospitalId: createSlotHospitalId,
            action: "EXAMINATION_SLOT_CREATED",
            slotId: slot.Id,
            reason: "Tạo khung giờ khám mới",
            changeDataObject: new
            {
                slotCode = $"SLT-{slot.Id:D3}",
                slot.ServiceId,
                slot.DoctorId,
                slot.RoomId,
                startsAt = start,
                endsAt = end,
                slot.Capacity,
                slot.Status,
            },
            ipAddress: ipAddress,
            occurredAt: nowUtc);
        await _db.SaveChangesAsync(ct);

        // 6. Map and return created slot DTO
        var doctorName = doctor?.Staff?.FullName ?? doctor?.DoctorCode ?? string.Empty;
        var serviceName = service?.Name ?? string.Empty;
        var serviceCode = service?.ServiceCode ?? string.Empty;
        var serviceType = service?.ServiceType ?? "OUTPATIENT";
        if (string.Equals(serviceType, "EXAMINATION", StringComparison.OrdinalIgnoreCase))
        {
            serviceType = "OUTPATIENT";
        }

        var specialty = service?.Specialty?.Name ?? doctor?.Specialty?.Name ?? string.Empty;
        var roomCode = room?.RoomCode ?? room?.Name ?? string.Empty;
        var slotHospitalId = ResolveEntitiesHospitalId(service, doctor, room) ?? actorHospitalId;
        var facility = await LoadHospitalNameAsync(slotHospitalId, ct);

        return new ExaminationSlotAdminItemDto(
            Id: slot.Id,
            Code: $"SLT-{slot.Id:D3}",
            DoctorId: slot.DoctorId,
            DoctorName: doctorName,
            ServiceId: slot.ServiceId,
            ServiceName: serviceName,
            ServiceCode: serviceCode,
            ServiceType: serviceType,
            Specialty: specialty,
            RoomId: slot.RoomId,
            Room: roomCode,
            CapacityBooked: 0,
            CapacityMax: capacity,
            Date: start.ToString("yyyy-MM-dd"),
            DateDisplay: start.ToString("dd/MM"),
            StartTime: start.ToString("HH:mm"),
            EndTime: end.ToString("HH:mm"),
            Status: NormalizeStoredSlotStatus(status),
            Facility: facility,
            NeedsReview: false
        );
    }

    public async Task<ExaminationSlotAdminItemDto> UpdateExaminationSlotAsync(
        long actorUserId,
        long id,
        UpdateExaminationSlotRequest request,
        CancellationToken ct = default,
        string? ipAddress = null)
    {
        if (id <= 0)
        {
            throw new ArgumentException("Mã khung giờ khám không hợp lệ.", nameof(id));
        }

        ArgumentNullException.ThrowIfNull(request);

        // Fail-fast input validation before database calls
        if (request.Capacity.HasValue && (request.Capacity.Value < 1 || request.Capacity.Value > 100))
        {
            throw new ArgumentException("Sức chứa phải từ 1 đến 100 lượt.", nameof(request.Capacity));
        }

        if (!string.IsNullOrWhiteSpace(request.Status))
        {
            var st = request.Status.Trim().ToUpperInvariant();
            if (st != "OPEN" && st != "CLOSED" && st != "FULL")
            {
                throw new ArgumentException("Trạng thái khung giờ không hợp lệ.", nameof(request.Status));
            }
        }

        if (request.ServiceId.HasValue && request.ServiceId.Value <= 0)
        {
            throw new ArgumentException("Mã dịch vụ không hợp lệ.", nameof(request.ServiceId));
        }

        if (request.DoctorId.HasValue && request.DoctorId.Value <= 0)
        {
            throw new ArgumentException("Mã bác sĩ không hợp lệ.", nameof(request.DoctorId));
        }

        if (request.RoomId.HasValue && request.RoomId.Value <= 0)
        {
            throw new ArgumentException("Mã buồng khám không hợp lệ.", nameof(request.RoomId));
        }

        if (request.StartsAt.HasValue && request.EndsAt.HasValue && request.EndsAt.Value <= request.StartsAt.Value)
        {
            throw new ArgumentException("Giờ kết thúc phải sau giờ bắt đầu.");
        }

        if (!string.IsNullOrWhiteSpace(request.StartTime) && !string.IsNullOrWhiteSpace(request.EndTime))
        {
            var hasStart = TimeOnly.TryParseExact(request.StartTime.Trim(), "HH:mm", CultureInfo.InvariantCulture, DateTimeStyles.None, out var sTime)
                           || TimeOnly.TryParse(request.StartTime.Trim(), CultureInfo.InvariantCulture, DateTimeStyles.None, out sTime);
            var hasEnd = TimeOnly.TryParseExact(request.EndTime.Trim(), "HH:mm", CultureInfo.InvariantCulture, DateTimeStyles.None, out var eTime)
                         || TimeOnly.TryParse(request.EndTime.Trim(), CultureInfo.InvariantCulture, DateTimeStyles.None, out eTime);
            if (hasStart && hasEnd && eTime <= sTime)
            {
                throw new ArgumentException("Giờ kết thúc phải sau giờ bắt đầu.", nameof(request.EndTime));
            }
        }

        var nowUtc = HospitalClock.GetUtcNow(_timeProvider);
        var (isSystemAdmin, actorHospitalId) = await EnsureAdminAccessAsync(actorUserId, nowUtc, ct);

        var slot = await _db.ExaminationSlots
            .Include(s => s.Doctor).ThenInclude(d => d!.Staff)
            .Include(s => s.Doctor).ThenInclude(d => d!.Specialty)
            .Include(s => s.Service).ThenInclude(srv => srv!.Specialty)
            .Include(s => s.Service).ThenInclude(srv => srv!.Department)
            .Include(s => s.Room).ThenInclude(r => r!.Department)
            .FirstOrDefaultAsync(s => s.Id == id, ct);

        if (slot == null)
        {
            throw new KeyNotFoundException($"Không tìm thấy khung giờ khám với ID {id}.");
        }

        EnsureSlotHospitalOwnership(slot, isSystemAdmin, actorHospitalId);

        // Check active bookings count (Do not invalidate existing bookings)
        var activeBookings = await _db.Appointments.AsNoTracking()
            .CountAsync(a => a.SlotId == id &&
                             (a.Status == null ||
                              (a.Status.ToUpper() != "CANCELLED" && a.Status.ToUpper() != AppointmentBookingRules.NoShowStatus)), ct);

        // 1. Resolve & validate time window
        var todayLocal = HospitalClock.GetNow(_timeProvider).Date;
        DateTime targetStart;
        DateTime targetEnd;

        if (request.StartsAt.HasValue && request.EndsAt.HasValue)
        {
            targetStart = request.StartsAt.Value;
            targetEnd = request.EndsAt.Value;
        }
        else if (!string.IsNullOrWhiteSpace(request.Date) ||
                 !string.IsNullOrWhiteSpace(request.StartTime) ||
                 !string.IsNullOrWhiteSpace(request.EndTime))
        {
            var baseDate = slot.StartsAt ?? todayLocal;

            if (!string.IsNullOrWhiteSpace(request.Date))
            {
                if (!DateTime.TryParseExact(request.Date.Trim(), "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None, out var parsedDate)
                    && !DateTime.TryParse(request.Date.Trim(), CultureInfo.InvariantCulture, DateTimeStyles.None, out parsedDate))
                {
                    throw new ArgumentException("Định dạng ngày không hợp lệ (YYYY-MM-DD).", nameof(request.Date));
                }
                baseDate = parsedDate.Date;
            }

            var startTime = slot.StartsAt.HasValue ? TimeOnly.FromDateTime(slot.StartsAt.Value) : new TimeOnly(8, 0);
            if (!string.IsNullOrWhiteSpace(request.StartTime))
            {
                if (!TimeOnly.TryParseExact(request.StartTime.Trim(), "HH:mm", CultureInfo.InvariantCulture, DateTimeStyles.None, out var parsedStart)
                    && !TimeOnly.TryParse(request.StartTime.Trim(), CultureInfo.InvariantCulture, DateTimeStyles.None, out parsedStart))
                {
                    throw new ArgumentException("Định dạng giờ bắt đầu không hợp lệ (HH:mm).", nameof(request.StartTime));
                }
                startTime = parsedStart;
            }

            var endTime = slot.EndsAt.HasValue ? TimeOnly.FromDateTime(slot.EndsAt.Value) : new TimeOnly(8, 30);
            if (!string.IsNullOrWhiteSpace(request.EndTime))
            {
                if (!TimeOnly.TryParseExact(request.EndTime.Trim(), "HH:mm", CultureInfo.InvariantCulture, DateTimeStyles.None, out var parsedEnd)
                    && !TimeOnly.TryParse(request.EndTime.Trim(), CultureInfo.InvariantCulture, DateTimeStyles.None, out parsedEnd))
                {
                    throw new ArgumentException("Định dạng giờ kết thúc không hợp lệ (HH:mm).", nameof(request.EndTime));
                }
                endTime = parsedEnd;
            }

            targetStart = baseDate.Date.Add(startTime.ToTimeSpan());
            targetEnd = baseDate.Date.Add(endTime.ToTimeSpan());
        }
        else
        {
            targetStart = slot.StartsAt ?? todayLocal;
            targetEnd = slot.EndsAt ?? targetStart.AddMinutes(30);
        }

        if (targetEnd <= targetStart)
        {
            throw new ArgumentException("Giờ kết thúc phải sau giờ bắt đầu.");
        }

        // 2. Validate capacity & status
        int targetCapacity;
        if (request.Capacity.HasValue)
        {
            if (request.Capacity.Value < 1 || request.Capacity.Value > 100)
            {
                throw new ArgumentException("Sức chứa phải từ 1 đến 100 lượt.", nameof(request.Capacity));
            }

            if (request.Capacity.Value < activeBookings)
            {
                throw new ArgumentException($"Không thể giảm sức chứa xuống {request.Capacity.Value} vì đã có {activeBookings} lượt đặt chỗ hiện tại.", nameof(request.Capacity));
            }

            targetCapacity = request.Capacity.Value;
        }
        else
        {
            targetCapacity = slot.Capacity ?? 8;
        }

        string targetStatus;
        if (!string.IsNullOrWhiteSpace(request.Status))
        {
            var st = request.Status.Trim().ToUpperInvariant();
            if (st != "OPEN" && st != "CLOSED" && st != "FULL")
            {
                throw new ArgumentException("Trạng thái khung giờ không hợp lệ.", nameof(request.Status));
            }
            targetStatus = st;
        }
        else
        {
            targetStatus = string.IsNullOrWhiteSpace(slot.Status) ? "OPEN" : slot.Status.Trim().ToUpperInvariant();
        }

        // 3. Resolve & validate entities
        long? targetServiceId = slot.ServiceId;
        Service? service = slot.Service;
        if (request.ServiceId.HasValue)
        {
            if (request.ServiceId.Value <= 0)
            {
                throw new ArgumentException("Mã dịch vụ không hợp lệ.", nameof(request.ServiceId));
            }

            service = await _db.Services
                .Include(s => s.Specialty)
                .Include(s => s.Department)
                .FirstOrDefaultAsync(s => s.Id == request.ServiceId.Value, ct);

            if (service == null)
            {
                throw new KeyNotFoundException($"Không tìm thấy dịch vụ khám với ID {request.ServiceId.Value}.");
            }

            targetServiceId = service.Id;
        }
        else if (!string.IsNullOrWhiteSpace(request.ServiceCode))
        {
            var sCode = request.ServiceCode.Trim().ToLowerInvariant();
            service = await _db.Services
                .Include(s => s.Specialty)
                .Include(s => s.Department)
                .FirstOrDefaultAsync(s => s.ServiceCode.ToLower() == sCode, ct);

            if (service == null)
            {
                throw new KeyNotFoundException($"Không tìm thấy dịch vụ khám với mã {request.ServiceCode}.");
            }

            targetServiceId = service.Id;
        }

        if (service != null && service.IsActive == false)
        {
            throw new ArgumentException("Dịch vụ khám đang bị tạm ngưng hoặc không hoạt động.");
        }

        long? targetDoctorId = slot.DoctorId;
        Doctor? doctor = slot.Doctor;
        if (request.DoctorId.HasValue)
        {
            if (request.DoctorId.Value <= 0)
            {
                throw new ArgumentException("Mã bác sĩ không hợp lệ.", nameof(request.DoctorId));
            }

            doctor = await _db.Doctors
                .Include(d => d.Staff)
                .Include(d => d.Specialty)
                .FirstOrDefaultAsync(d => d.Id == request.DoctorId.Value, ct);

            if (doctor == null)
            {
                throw new KeyNotFoundException($"Không tìm thấy bác sĩ với ID {request.DoctorId.Value}.");
            }

            targetDoctorId = doctor.Id;
        }
        else if (!string.IsNullOrWhiteSpace(request.DoctorCode))
        {
            var dCode = request.DoctorCode.Trim().ToLowerInvariant();
            doctor = await _db.Doctors
                .Include(d => d.Staff)
                .Include(d => d.Specialty)
                .FirstOrDefaultAsync(d => d.DoctorCode.ToLower() == dCode, ct);

            if (doctor == null)
            {
                throw new KeyNotFoundException($"Không tìm thấy bác sĩ với mã {request.DoctorCode}.");
            }

            targetDoctorId = doctor.Id;
        }

        if (doctor != null && !doctor.IsActive)
        {
            throw new ArgumentException("Bác sĩ đang không ở trạng thái hoạt động.");
        }

        long? targetRoomId = slot.RoomId;
        HospitalRoom? room = slot.Room;
        if (request.RoomId.HasValue)
        {
            if (request.RoomId.Value <= 0)
            {
                throw new ArgumentException("Mã buồng khám không hợp lệ.", nameof(request.RoomId));
            }

            room = await _db.HospitalRooms
                .Include(r => r.Department)
                .FirstOrDefaultAsync(r => r.Id == request.RoomId.Value, ct);

            if (room == null)
            {
                throw new KeyNotFoundException($"Không tìm thấy buồng khám với ID {request.RoomId.Value}.");
            }

            targetRoomId = room.Id;
        }
        else if (!string.IsNullOrWhiteSpace(request.RoomCode))
        {
            var rCode = request.RoomCode.Trim().ToLowerInvariant();
            room = await _db.HospitalRooms
                .Include(r => r.Department)
                .FirstOrDefaultAsync(r => r.RoomCode.ToLower() == rCode, ct);

            if (room == null)
            {
                throw new KeyNotFoundException($"Không tìm thấy buồng khám với mã {request.RoomCode}.");
            }

            targetRoomId = room.Id;
        }

        await ValidateSlotEntitiesForSchedulingAsync(service, doctor, room, ct);
        EnsureReferencedEntitiesHospitalScope(service, doctor, room, isSystemAdmin, actorHospitalId);

        // 4. Check conflicts on update (excluding current slot id)
        if (targetDoctorId.HasValue && targetStatus != "CLOSED")
        {
            var doctorConflict = await _db.ExaminationSlots.AsNoTracking()
                .AnyAsync(s => s.Id != id
                            && s.DoctorId == targetDoctorId.Value
                            && s.Status.ToUpper() != "CLOSED"
                            && s.StartsAt < targetEnd
                            && s.EndsAt > targetStart, ct);

            if (doctorConflict)
            {
                var docName = doctor?.Staff?.FullName ?? doctor?.DoctorCode ?? targetDoctorId.Value.ToString();
                throw new InvalidOperationException($"Xung đột lịch bác sĩ: Bác sĩ {docName} đã có ca khám trùng khoảng thời gian từ {targetStart:HH:mm} đến {targetEnd:HH:mm}.");
            }
        }

        if (targetRoomId.HasValue && targetStatus != "CLOSED")
        {
            var roomConflict = await _db.ExaminationSlots.AsNoTracking()
                .AnyAsync(s => s.Id != id
                            && s.RoomId == targetRoomId.Value
                            && s.Status.ToUpper() != "CLOSED"
                            && s.StartsAt < targetEnd
                            && s.EndsAt > targetStart, ct);

            if (roomConflict)
            {
                var roomName = room?.RoomCode ?? room?.Name ?? targetRoomId.Value.ToString();
                throw new InvalidOperationException($"Xung đột buồng khám: Phòng {roomName} đã được xếp lịch cho ca khám khác trong khoảng thời gian từ {targetStart:HH:mm} đến {targetEnd:HH:mm}.");
            }
        }

        // 5. Update slot entity
        slot.ServiceId = targetServiceId;
        slot.DoctorId = targetDoctorId;
        slot.RoomId = targetRoomId;
        slot.StartsAt = targetStart;
        slot.EndsAt = targetEnd;
        slot.Capacity = targetCapacity;
        slot.Status = NormalizeStoredSlotStatus(targetStatus);

        var updateSlotHospitalId = ResolveEntitiesHospitalId(service, doctor, room) ?? actorHospitalId;
        TryAddSlotAuditLog(
            actorUserId: actorUserId,
            hospitalId: updateSlotHospitalId,
            action: "EXAMINATION_SLOT_UPDATED",
            slotId: slot.Id,
            reason: "Cập nhật thông tin khung giờ khám",
            changeDataObject: new
            {
                slotCode = $"SLT-{slot.Id:D3}",
                slot.ServiceId,
                slot.DoctorId,
                slot.RoomId,
                startsAt = targetStart,
                endsAt = targetEnd,
                slot.Capacity,
                slot.Status,
            },
            ipAddress: ipAddress,
            occurredAt: nowUtc);

        await _db.SaveChangesAsync(ct);

        // 6. Map and return
        var doctorName = doctor?.Staff?.FullName ?? doctor?.DoctorCode ?? string.Empty;
        var serviceName = service?.Name ?? string.Empty;
        var serviceCode = service?.ServiceCode ?? string.Empty;
        var serviceType = service?.ServiceType ?? "OUTPATIENT";
        if (string.Equals(serviceType, "EXAMINATION", StringComparison.OrdinalIgnoreCase))
        {
            serviceType = "OUTPATIENT";
        }

        var specialty = service?.Specialty?.Name ?? doctor?.Specialty?.Name ?? string.Empty;
        var roomCode = room?.RoomCode ?? room?.Name ?? string.Empty;
        var slotHospitalId = ResolveEntitiesHospitalId(service, doctor, room) ?? actorHospitalId;
        var facility = await LoadHospitalNameAsync(slotHospitalId, ct);

        string displayStatus;
        if (targetStatus == "CLOSED")
        {
            displayStatus = "CLOSED";
        }
        else if (targetCapacity > 0 && activeBookings >= targetCapacity)
        {
            displayStatus = "FULL";
        }
        else
        {
            displayStatus = "OPEN";
        }

        var needsReview = (targetCapacity > 0 && activeBookings > targetCapacity) ||
                          targetDoctorId == null ||
                          targetServiceId == null ||
                          targetRoomId == null ||
                          (doctor != null && !doctor.IsActive) ||
                          (service != null && service.IsActive == false) ||
                          (room != null && string.Equals(room.Status, "INACTIVE", StringComparison.OrdinalIgnoreCase));

        return new ExaminationSlotAdminItemDto(
            Id: slot.Id,
            Code: $"SLT-{slot.Id:D3}",
            DoctorId: slot.DoctorId,
            DoctorName: doctorName,
            ServiceId: slot.ServiceId,
            ServiceName: serviceName,
            ServiceCode: serviceCode,
            ServiceType: serviceType,
            Specialty: specialty,
            RoomId: slot.RoomId,
            Room: roomCode,
            CapacityBooked: activeBookings,
            CapacityMax: targetCapacity,
            Date: targetStart.ToString("yyyy-MM-dd"),
            DateDisplay: targetStart.ToString("dd/MM"),
            StartTime: targetStart.ToString("HH:mm"),
            EndTime: targetEnd.ToString("HH:mm"),
            Status: displayStatus,
            Facility: facility,
            NeedsReview: needsReview
        );
    }

    public async Task<CloseExaminationSlotResponseDto> CloseExaminationSlotAsync(
        long? actorUserId,
        string idOrCode,
        CloseExaminationSlotRequest request,
        string? ipAddress = null,
        CancellationToken ct = default)
    {
        if (request is null)
        {
            throw new ValidationException("Dữ liệu yêu cầu đóng khung giờ khám không hợp lệ.");
        }

        var slotId = ParseSlotIdentifier(idOrCode);
        var (normalizedReasonCode, effectiveReasonText, normalizedNote) = ValidateAndResolveCloseReason(
            request.ReasonCode,
            request.ReasonText,
            request.Reason,
            request.Note);
        var explicitAction = NormalizeAffectedBookingsActionOrThrow(request.AffectedBookingsAction);

        var nowUtc = _timeProvider.GetUtcNow().UtcDateTime;
        var (isSystemAdmin, actorHospitalId) = await EnsureAdminAccessAsync(actorUserId, nowUtc, ct);

        var slot = await LoadSlotWithDetailsAsync(slotId, ct)
            ?? throw new NotFoundException("ExaminationSlot", idOrCode.Trim());

        EnsureSlotHospitalOwnership(slot, isSystemAdmin, actorHospitalId);

        var previousStatus = (slot.Status ?? string.Empty).Trim().ToUpperInvariant();
        if (previousStatus == "CLOSED")
        {
            throw new ConflictException($"Khung giờ khám SLT-{slot.Id:D3} đã ở trạng thái đóng.");
        }

        var activeAppointments = await LoadActiveDependentAppointmentsAsync(slot.Id, ct);
        var activeBookingsCount = activeAppointments.Count;
        var hasDependentBookings = activeBookingsCount > 0;

        if (hasDependentBookings)
        {
            var isConfirmed = request.ConfirmUnderstood == true ||
                              (request.ConfirmUnderstood != false && !string.IsNullOrWhiteSpace(explicitAction));

            if (!isConfirmed)
            {
                throw new ConflictException(
                    $"Cảnh báo: Khung giờ SLT-{slot.Id:D3} đang có {activeBookingsCount} lượt bệnh nhân đã đặt hẹn. Vui lòng xác nhận cảnh báo (confirmUnderstood = true) và chọn phương án xử lý booking phụ thuộc (KEEP_EXISTING hoặc RESCHEDULE_REQUIRED) trước khi đóng khung giờ.");
            }
        }

        var effectiveAction = explicitAction ?? ActionKeepExisting;
        var closedAtIso = nowUtc.ToString("O", CultureInfo.InvariantCulture);
        var displayCloseReason = BuildDisplayCloseReason(normalizedReasonCode, effectiveReasonText, normalizedNote);

        var affectedSummaries = new List<DependentBookingSummaryDto>(activeAppointments.Count);
        foreach (var appt in activeAppointments)
        {
            if (effectiveAction == ActionRescheduleRequired && IsModifiableAppointmentStatus(appt.Status))
            {
                appt.ReceptionNote = AppendRescheduleRequiredNote(
                    appt.ReceptionNote,
                    slot.Id,
                    displayCloseReason);
            }

            affectedSummaries.Add(new DependentBookingSummaryDto(
                AppointmentId: appt.Id,
                AppointmentCode: string.IsNullOrWhiteSpace(appt.AppointmentCode) ? $"APT-{appt.Id:D4}" : appt.AppointmentCode,
                PatientId: appt.PatientId,
                PatientName: appt.Patient?.FullName ?? string.Empty,
                Status: string.IsNullOrWhiteSpace(appt.Status) ? "BOOKED" : appt.Status.Trim().ToUpperInvariant(),
                HandlingAction: effectiveAction));
        }

        slot.Status = "CLOSED";

        if (request.NotifyPatients && activeAppointments.Count > 0)
        {
            await EnqueueSlotClosedNotificationsAsync(
                slot,
                activeAppointments,
                effectiveAction,
                displayCloseReason,
                HospitalClock.GetNow(_timeProvider),
                ct);
        }

        var slotHospitalId = ResolveSlotHospitalId(slot) ?? actorHospitalId;
        TryAddSlotAuditLog(
            actorUserId: actorUserId,
            hospitalId: slotHospitalId,
            action: SlotClosedAuditAction,
            slotId: slot.Id,
            reason: displayCloseReason,
            changeDataObject: new
            {
                slotCode = $"SLT-{slot.Id:D3}",
                previousStatus = string.IsNullOrWhiteSpace(previousStatus) ? "OPEN" : previousStatus,
                newStatus = "CLOSED",
                reasonCode = normalizedReasonCode,
                reasonText = effectiveReasonText,
                closeReason = displayCloseReason,
                note = normalizedNote,
                affectedBookingsAction = effectiveAction,
                affectedBookingsCount = activeBookingsCount,
                notifyDoctor = request.NotifyDoctor,
                notifyPatients = request.NotifyPatients,
                closedAt = closedAtIso,
            },
            ipAddress: ipAddress,
            occurredAt: nowUtc);

        await _db.SaveChangesAsync(ct);

        var closureMeta = new SlotClosureMetadata(
            ClosedAt: closedAtIso,
            CloseReason: displayCloseReason,
            CloseReasonCode: normalizedReasonCode,
            CloseNote: normalizedNote,
            AffectedBookingsAction: effectiveAction);

        var hospitalsById = await LoadHospitalsByIdAsync([slot], ct);
        var itemDto = MapSlotToItemDto(slot, activeBookingsCount, closureMeta, hospitalsById);
        var warningMessage = hasDependentBookings
            ? effectiveAction == ActionRescheduleRequired
                ? $"Khung giờ SLT-{slot.Id:D3} có {activeBookingsCount} lượt đặt hẹn phụ thuộc đã được gắn cờ yêu cầu liên hệ dời lịch."
                : $"Khung giờ SLT-{slot.Id:D3} có {activeBookingsCount} lượt đặt hẹn phụ thuộc được giữ nguyên lịch khám."
            : null;

        var affectedActionLabel = effectiveAction == ActionRescheduleRequired
            ? "yêu cầu liên hệ dời lịch"
            : "giữ nguyên lịch khám";
        var message = hasDependentBookings
            ? $"Đã đóng khung giờ SLT-{slot.Id:D3} thành công ({activeBookingsCount} lượt đặt hẹn: {affectedActionLabel})."
            : "Khung giờ khám đã được đóng thành công.";

        return BuildCloseSlotResponse(
            itemDto,
            message: message,
            hasDependentBookings: hasDependentBookings,
            affectedBookingsCount: activeBookingsCount,
            warningMessage: warningMessage,
            notifyDoctor: request.NotifyDoctor,
            notifyPatients: request.NotifyPatients,
            affectedBookings: affectedSummaries);
    }

    public async Task<BatchCloseExaminationSlotsResponseDto> BatchCloseExaminationSlotsAsync(
        long? actorUserId,
        BatchCloseExaminationSlotsRequest request,
        string? ipAddress = null,
        CancellationToken ct = default)
    {
        if (request is null)
        {
            throw new ValidationException("Dữ liệu yêu cầu đóng hàng loạt khung giờ khám không hợp lệ.");
        }

        var targetSlotIds = new List<long>();
        if (request.SlotIds is not null)
        {
            foreach (var rawId in request.SlotIds)
            {
                if (rawId <= 0)
                {
                    throw new ValidationException("Mã định danh khung giờ khám không hợp lệ.");
                }

                if (!targetSlotIds.Contains(rawId))
                {
                    targetSlotIds.Add(rawId);
                }
            }
        }

        if (request.Ids is not null)
        {
            foreach (var rawIdOrCode in request.Ids)
            {
                var parsed = ParseSlotIdentifier(rawIdOrCode);
                if (!targetSlotIds.Contains(parsed))
                {
                    targetSlotIds.Add(parsed);
                }
            }
        }

        if (targetSlotIds.Count == 0)
        {
            throw new ValidationException("Vui lòng chọn ít nhất một khung giờ khám để đóng.");
        }

        var (normalizedReasonCode, effectiveReasonText, normalizedNote) = ValidateAndResolveCloseReason(
            request.ReasonCode,
            request.ReasonText,
            request.Reason,
            request.Note);
        var explicitAction = NormalizeAffectedBookingsActionOrThrow(request.AffectedBookingsAction);

        var nowUtc = _timeProvider.GetUtcNow().UtcDateTime;
        var (isSystemAdmin, actorHospitalId) = await EnsureAdminAccessAsync(actorUserId, nowUtc, ct);

        var slots = await _db.ExaminationSlots
            .Include(s => s.Doctor).ThenInclude(d => d!.Staff)
            .Include(s => s.Doctor).ThenInclude(d => d!.Specialty)
            .Include(s => s.Service).ThenInclude(srv => srv!.Specialty)
            .Include(s => s.Service).ThenInclude(srv => srv!.Department)
            .Include(s => s.Room).ThenInclude(r => r!.Department)
            .Where(s => targetSlotIds.Contains(s.Id))
            .OrderBy(s => s.Id)
            .ToListAsync(ct);

        if (slots.Count != targetSlotIds.Count)
        {
            var foundIds = slots.Select(s => s.Id).ToHashSet();
            var missingId = targetSlotIds.First(id => !foundIds.Contains(id));
            throw new NotFoundException("ExaminationSlot", missingId);
        }

        foreach (var slot in slots)
        {
            EnsureSlotHospitalOwnership(slot, isSystemAdmin, actorHospitalId);
        }

        var activeAppointments = await _db.Appointments
            .Where(a =>
                a.SlotId != null &&
                targetSlotIds.Contains(a.SlotId.Value) &&
                (a.Status == null || (a.Status.ToUpper() != "CANCELLED" && a.Status.ToUpper() != "NO_SHOW")))
            .ToListAsync(ct);

        var totalActiveBookings = activeAppointments.Count;
        if (totalActiveBookings > 0)
        {
            var isConfirmed = request.ConfirmUnderstood == true ||
                              (request.ConfirmUnderstood != false && !string.IsNullOrWhiteSpace(explicitAction));

            if (!isConfirmed)
            {
                throw new ConflictException(
                    $"Cảnh báo: Có tổng cộng {totalActiveBookings} lượt đặt hẹn phụ thuộc trong các khung giờ đã chọn. Vui lòng xác nhận cảnh báo (confirmUnderstood = true) và chọn phương án xử lý trước khi đóng hàng loạt.");
            }
        }

        var effectiveAction = explicitAction ?? ActionKeepExisting;
        var closedAtIso = nowUtc.ToString("O", CultureInfo.InvariantCulture);
        var displayCloseReason = BuildDisplayCloseReason(normalizedReasonCode, effectiveReasonText, normalizedNote);

        var appointmentsBySlotId = activeAppointments
            .Where(a => a.SlotId.HasValue)
            .GroupBy(a => a.SlotId!.Value)
            .ToDictionary(g => g.Key, g => g.ToList());

        var closureMeta = new SlotClosureMetadata(
            ClosedAt: closedAtIso,
            CloseReason: displayCloseReason,
            CloseReasonCode: normalizedReasonCode,
            CloseNote: normalizedNote,
            AffectedBookingsAction: effectiveAction);

        var hospitalsById = await LoadHospitalsByIdAsync(slots, ct);
        var updatedDtos = new List<ExaminationSlotAdminItemDto>(slots.Count);
        foreach (var slot in slots)
        {
            var previousStatus = (slot.Status ?? string.Empty).Trim().ToUpperInvariant();
            appointmentsBySlotId.TryGetValue(slot.Id, out var slotAppointments);
            var slotBookedCount = slotAppointments?.Count ?? 0;

            if (effectiveAction == ActionRescheduleRequired && slotAppointments is not null)
            {
                foreach (var appt in slotAppointments)
                {
                    if (IsModifiableAppointmentStatus(appt.Status))
                    {
                        appt.ReceptionNote = AppendRescheduleRequiredNote(
                            appt.ReceptionNote,
                            slot.Id,
                            displayCloseReason);
                    }
                }
            }

            slot.Status = "CLOSED";

            if (request.NotifyPatients && slotAppointments is { Count: > 0 })
            {
                await EnqueueSlotClosedNotificationsAsync(
                    slot,
                    slotAppointments,
                    effectiveAction,
                    displayCloseReason,
                    HospitalClock.GetNow(_timeProvider),
                    ct);
            }

            var slotHospitalId = ResolveSlotHospitalId(slot) ?? actorHospitalId;
            TryAddSlotAuditLog(
                actorUserId: actorUserId,
                hospitalId: slotHospitalId,
                action: SlotClosedAuditAction,
                slotId: slot.Id,
                reason: displayCloseReason,
                changeDataObject: new
                {
                    slotCode = $"SLT-{slot.Id:D3}",
                    previousStatus = string.IsNullOrWhiteSpace(previousStatus) ? "OPEN" : previousStatus,
                    newStatus = "CLOSED",
                    reasonCode = normalizedReasonCode,
                    reasonText = effectiveReasonText,
                    closeReason = displayCloseReason,
                    note = normalizedNote,
                    affectedBookingsAction = effectiveAction,
                    affectedBookingsCount = slotBookedCount,
                    notifyDoctor = request.NotifyDoctor,
                    notifyPatients = request.NotifyPatients,
                    closedAt = closedAtIso,
                    batchClose = true,
                },
                ipAddress: ipAddress,
                occurredAt: nowUtc);

            updatedDtos.Add(MapSlotToItemDto(slot, slotBookedCount, closureMeta, hospitalsById));
        }

        await _db.SaveChangesAsync(ct);

        return new BatchCloseExaminationSlotsResponseDto(
            Success: true,
            Count: updatedDtos.Count,
            TotalAffectedBookings: totalActiveBookings,
            Message: $"Đã đóng thành công {updatedDtos.Count} khung giờ khám được chọn.",
            Slots: updatedDtos);
    }

    public async Task<BulkAffectedBookingsResponseDto> BulkCancelAffectedBookingsAsync(
        long? actorUserId,
        BulkCancelAffectedBookingsRequest request,
        string? ipAddress = null,
        CancellationToken ct = default)
    {
        ArgumentNullException.ThrowIfNull(request);

        var nowUtc = _timeProvider.GetUtcNow().UtcDateTime;
        var nowLocal = HospitalClock.GetNow(_timeProvider);
        var reason = ResolveBulkReason(request.ReasonText, "lý do hủy lịch hẹn hàng loạt");
        var (isSystemAdmin, actorHospitalId) = await EnsureAdminAccessAsync(actorUserId, nowUtc, ct);

        var requestedSlotIds = new List<long>();
        foreach (var rawSlotId in request.SlotIds ?? [])
        {
            var parsed = ParseSlotIdentifier(rawSlotId);
            if (!requestedSlotIds.Contains(parsed))
            {
                requestedSlotIds.Add(parsed);
            }
        }

        var appointmentIds = new List<long>();
        var appointmentCodes = new List<string>();
        foreach (var rawAppointmentId in request.AppointmentIds ?? [])
        {
            var (parsedId, parsedCode) = ParseAppointmentIdentifier(rawAppointmentId);
            if (parsedId.HasValue && !appointmentIds.Contains(parsedId.Value))
            {
                appointmentIds.Add(parsedId.Value);
            }

            if (parsedCode is not null && !appointmentCodes.Contains(parsedCode, StringComparer.OrdinalIgnoreCase))
            {
                appointmentCodes.Add(parsedCode);
            }
        }

        if (requestedSlotIds.Count == 0 && appointmentIds.Count == 0 && appointmentCodes.Count == 0)
        {
            throw new ValidationException("Vui lòng chọn ít nhất một khung giờ hoặc lịch hẹn cần hủy hàng loạt.");
        }

        var slots = await LoadSlotsForBulkActionAsync(requestedSlotIds, ct);
        if (slots.Count != requestedSlotIds.Count)
        {
            var missing = requestedSlotIds.First(id => slots.All(s => s.Id != id));
            throw new NotFoundException("ExaminationSlot", missing);
        }

        foreach (var slot in slots)
        {
            EnsureSlotHospitalOwnership(slot, isSystemAdmin, actorHospitalId);
        }

        var appointments = new Dictionary<long, Appointment>();
        if (requestedSlotIds.Count > 0)
        {
            var bySlot = await _db.Appointments
                .Include(a => a.Patient)
                .Include(a => a.Slot).ThenInclude(s => s!.Service)
                .Where(a => a.SlotId != null && requestedSlotIds.Contains(a.SlotId.Value))
                .OrderBy(a => a.Id)
                .ToListAsync(ct);
            foreach (var appointment in bySlot)
            {
                appointments[appointment.Id] = appointment;
            }
        }

        if (appointmentIds.Count > 0)
        {
            var byId = await _db.Appointments
                .Include(a => a.Patient)
                .Include(a => a.Slot).ThenInclude(s => s!.Service)
                .Where(a => appointmentIds.Contains(a.Id))
                .ToListAsync(ct);
            if (byId.Count != appointmentIds.Count)
            {
                var missing = appointmentIds.First(id => byId.All(a => a.Id != id));
                throw new NotFoundException("Appointment", missing);
            }

            foreach (var appointment in byId)
            {
                appointments[appointment.Id] = appointment;
            }
        }

        if (appointmentCodes.Count > 0)
        {
            var normalizedCodes = appointmentCodes.Select(c => c.ToUpperInvariant()).ToList();
            var byCode = await _db.Appointments
                .Include(a => a.Patient)
                .Include(a => a.Slot).ThenInclude(s => s!.Service)
                .Where(a => a.AppointmentCode != null && normalizedCodes.Contains(a.AppointmentCode.ToUpper()))
                .ToListAsync(ct);
            if (byCode.Count != appointmentCodes.Count)
            {
                var missing = appointmentCodes.First(code => byCode.All(a =>
                    !string.Equals(a.AppointmentCode, code, StringComparison.OrdinalIgnoreCase)));
                throw new NotFoundException("Appointment", missing);
            }

            foreach (var appointment in byCode)
            {
                appointments[appointment.Id] = appointment;
            }
        }

        var additionalSlotIds = appointments.Values
            .Select(a => a.SlotId)
            .Where(id => id.HasValue && slots.All(s => s.Id != id.Value))
            .Select(id => id!.Value)
            .Distinct()
            .OrderBy(id => id)
            .ToList();
        if (additionalSlotIds.Count > 0)
        {
            var additionalSlots = await LoadSlotsForBulkActionAsync(additionalSlotIds, ct);
            if (additionalSlots.Count != additionalSlotIds.Count)
            {
                var missing = additionalSlotIds.First(id => additionalSlots.All(s => s.Id != id));
                throw new NotFoundException("ExaminationSlot", missing);
            }

            foreach (var slot in additionalSlots)
            {
                EnsureSlotHospitalOwnership(slot, isSystemAdmin, actorHospitalId);
            }

            slots.AddRange(additionalSlots);
        }

        if (!isSystemAdmin && appointments.Values.Any(a => !a.SlotId.HasValue))
        {
            throw new ForbiddenException("Không xác định được cơ sở y tế của một lịch hẹn cần hủy.");
        }

        var explicitAppointmentIds = appointmentIds.Concat(
            appointmentCodes.Select(code => appointments.Values.First(a =>
                string.Equals(a.AppointmentCode, code, StringComparison.OrdinalIgnoreCase)).Id)).ToHashSet();

        var candidates = new List<Appointment>(appointments.Count);
        foreach (var appointment in appointments.Values.OrderBy(a => a.Id))
        {
            var status = AppointmentBookingRules.NormalizeStatusKey(appointment.Status);
            if (status is "CANCELLED" or "NO_SHOW")
            {
                if (explicitAppointmentIds.Contains(appointment.Id))
                {
                    throw new ConflictException(
                        $"Lịch hẹn {DescribeAppointment(appointment)} đã ở trạng thái kết thúc, không thể hủy lại.");
                }

                continue;
            }

            if (!IsModifiableAppointmentStatus(status))
            {
                throw new ConflictException(
                    $"Lịch hẹn {DescribeAppointment(appointment)} không đủ điều kiện để hủy hàng loạt. Chỉ có thể hủy lịch hẹn đã đặt hoặc đã xác nhận nhưng chưa check-in; lịch đã tiếp nhận cần chuyển giao hoặc hủy lượt khám theo quy trình.");
            }

            candidates.Add(appointment);
        }

        if (candidates.Count == 0)
        {
            throw new ConflictException("Không có lịch hẹn đang hoạt động để hủy.");
        }

        var candidateIds = candidates.Select(a => a.Id).ToList();
        var appointmentIdsWithVisits = await _db.Visits
            .AsNoTracking()
            .Where(v => v.AppointmentId != null && candidateIds.Contains(v.AppointmentId.Value))
            .Select(v => v.AppointmentId!.Value)
            .Distinct()
            .ToListAsync(ct);
        if (appointmentIdsWithVisits.Count > 0)
        {
            var blocked = candidates.First(a => appointmentIdsWithVisits.Contains(a.Id));
            throw new ConflictException(
                $"Lịch hẹn {DescribeAppointment(blocked)} đã có lượt khám. Vui lòng xử lý lượt khám/hàng đợi trước khi hủy hàng loạt.");
        }

        var hospitalId = slots.Select(ResolveSlotHospitalId).FirstOrDefault(id => id.HasValue) ?? actorHospitalId;
        var results = new List<BulkAffectedBookingItemResultDto>(candidates.Count);

        await using var tx = await AppointmentBookingService.BeginTransactionSafeAsync(_db, ct);
        try
        {
            await _db.TryLockSlotsForUpdateAsync(
                requestedSlotIds.Concat(candidates
                        .Select(a => a.SlotId)
                        .Where(id => id.HasValue)
                        .Select(id => id!.Value))
                    .Distinct()
                    .OrderBy(id => id)
                    .ToList(),
                ct);
            await _db.TryLockAppointmentsForUpdateAsync(candidateIds.OrderBy(id => id).ToList(), ct);

            var reservedQueueIds = await _db.QueueEntries
                .AsNoTracking()
                .Where(q =>
                    q.AppointmentId != null &&
                    candidateIds.Contains(q.AppointmentId.Value) &&
                    q.VisitId == null &&
                    q.Status != null &&
                    q.Status.ToUpper() == "RESERVED")
                .OrderBy(q => q.Id)
                .Select(q => q.Id)
                .ToListAsync(ct);
            if (reservedQueueIds.Count > 0)
            {
                await _db.TryLockQueueEntriesForUpdateAsync(reservedQueueIds, ct);
            }

            foreach (var appointment in candidates)
            {
                await ReloadAppointmentAsync(appointment, ct);
                var reloadedStatus = AppointmentBookingRules.NormalizeStatusKey(appointment.Status);
                if (!IsModifiableAppointmentStatus(reloadedStatus))
                {
                    throw new ConflictException(
                        $"Lịch hẹn {DescribeAppointment(appointment)} vừa được cập nhật bởi thao tác khác. Vui lòng tải lại.");
                }

                appointment.Status = AppointmentBookingRules.CancelledStatus;
                appointment.CancellationReason = reason;
                appointment.CancelledAt = nowLocal;
                appointment.CancelledByUserId = actorUserId;

                await AppointmentNotificationComposer.InvalidatePendingRemindersAsync(
                    _db,
                    appointment.Id,
                    "Hủy gửi nhắc lịch do khung giờ khám đã đóng/bác sĩ nghỉ.",
                    ct);

                await AppointmentNotificationComposer.CancelReservedQueueEntriesForAppointmentAsync(
                    _db,
                    appointment.Id,
                    actorUserId,
                    hospitalId,
                    $"Hủy lượt xếp hàng đặt trước do hủy lịch hàng loạt: {reason}",
                    ipAddress,
                    nowUtc,
                    ct);

                if (request.NotifyPatients && appointment.PatientId.HasValue)
                {
                    var authorizedEmail = await AppointmentNotificationComposer.ResolveAuthorizedRecipientEmailAsync(
                        _db,
                        appointment.PatientId.Value,
                        appointment.BookedByUserId,
                        nowLocal,
                        ct);
                    _db.Notifications.Add(AppointmentNotificationComposer.CreateCancelledNotification(
                        patientId: appointment.PatientId.Value,
                        appointmentId: appointment.Id,
                        appointmentCode: DescribeAppointment(appointment),
                        serviceName: appointment.Slot?.Service?.Name ?? "Khám ngoại trú",
                        startsAt: appointment.Slot?.StartsAt ?? nowLocal,
                        authorizedEmail: authorizedEmail,
                        nowLocal: nowLocal));
                }

                TryAddAuditLog(
                    actorUserId,
                    hospitalId,
                    AppointmentBulkCancelledAuditAction,
                    "APPOINTMENT",
                    appointment.Id.ToString(CultureInfo.InvariantCulture),
                    reason,
                    new { appointmentId = appointment.Id, newStatus = appointment.Status, reason },
                    ipAddress,
                    nowUtc);

                results.Add(new BulkAffectedBookingItemResultDto(
                    AppointmentId: appointment.Id,
                    AppointmentCode: DescribeAppointment(appointment),
                    Status: appointment.Status));
            }

            await _db.SaveChangesAsync(ct);
            if (tx is not null)
            {
                await tx.CommitAsync(ct);
            }
        }
        catch (Exception ex) when (AppointmentBookingService.IsConcurrencyOrLockConflict(ex))
        {
            await AppointmentBookingService.RollbackAndClearTrackerAsync(_db, tx, ct);
            throw new ConflictException("Lịch hẹn đang được thao tác đồng thời. Vui lòng tải lại và thử lại.");
        }

        return new BulkAffectedBookingsResponseDto(
            Action: "CANCEL",
            Success: true,
            RequestedCount: results.Count,
            SucceededCount: results.Count,
            Items: results,
            Message: $"Đã hủy {results.Count} lịch hẹn bị ảnh hưởng và gửi thông báo cho bệnh nhân (nếu có).");
    }

    public async Task<BulkAffectedBookingsResponseDto> BulkRescheduleAffectedBookingsAsync(
        long? actorUserId,
        BulkRescheduleAffectedBookingsRequest request,
        string? ipAddress = null,
        CancellationToken ct = default)
    {
        ArgumentNullException.ThrowIfNull(request);

        var items = request.Items?.ToList() ?? [];
        if (items.Count == 0 || items.Count > MaxBulkItems)
        {
            throw new ValidationException($"Vui lòng chọn từ 1 đến {MaxBulkItems} lịch hẹn cần đổi hàng loạt.");
        }

        var nowUtc = _timeProvider.GetUtcNow().UtcDateTime;
        var nowLocal = HospitalClock.GetNow(_timeProvider);
        var reason = ResolveBulkReason(request.ReasonText, "lý do đổi lịch hẹn hàng loạt");
        var (isSystemAdmin, actorHospitalId) = await EnsureAdminAccessAsync(actorUserId, nowUtc, ct);

        var parsedItems = new List<(long? AppointmentId, string? AppointmentCode, long TargetSlotId)>(items.Count);
        foreach (var item in items)
        {
            var (parsedId, parsedCode) = ParseAppointmentIdentifier(
                !string.IsNullOrWhiteSpace(item.AppointmentId) ? item.AppointmentId : item.AppointmentCode);
            if (!parsedId.HasValue && parsedCode is null)
            {
                throw new ValidationException("Mỗi dòng đổi lịch phải có mã lịch hẹn hợp lệ.");
            }

            if (string.IsNullOrWhiteSpace(item.TargetSlotId))
            {
                throw new ValidationException("Mỗi dòng đổi lịch phải chọn khung giờ đích.");
            }

            parsedItems.Add((parsedId, parsedCode, ParseSlotIdentifier(item.TargetSlotId)));
        }

        if (parsedItems.Select(i => i.TargetSlotId).Distinct().Count() > MaxBulkItems)
        {
            throw new ValidationException($"Số khung giờ đích không được vượt quá {MaxBulkItems}.");
        }

        var sourceIds = parsedItems.Where(i => i.AppointmentId.HasValue)
            .Select(i => i.AppointmentId!.Value)
            .Distinct()
            .ToList();
        var sourceCodes = parsedItems.Where(i => i.AppointmentCode is not null)
            .Select(i => i.AppointmentCode!.ToUpperInvariant())
            .Distinct()
            .ToList();

        var sources = await _db.Appointments
            .Include(a => a.Patient)
            .Include(a => a.Slot).ThenInclude(s => s!.Service)
            .Include(a => a.Slot).ThenInclude(s => s!.Doctor).ThenInclude(d => d!.Staff)
            .Include(a => a.Slot).ThenInclude(s => s!.Room)
            .Where(a => sourceIds.Contains(a.Id) ||
                        (a.AppointmentCode != null && sourceCodes.Contains(a.AppointmentCode.ToUpper())))
            .OrderBy(a => a.Id)
            .ToListAsync(ct);

        var resolvedSources = new List<(Appointment Appointment, long TargetSlotId)>(parsedItems.Count);
        foreach (var parsed in parsedItems)
        {
            var source = parsed.AppointmentId.HasValue
                ? sources.FirstOrDefault(a => a.Id == parsed.AppointmentId.Value)
                : sources.FirstOrDefault(a => string.Equals(a.AppointmentCode, parsed.AppointmentCode, StringComparison.OrdinalIgnoreCase));

            if (source is null)
            {
                throw new NotFoundException("Appointment", parsed.AppointmentId?.ToString(CultureInfo.InvariantCulture) ?? parsed.AppointmentCode!);
            }

            if (resolvedSources.Any(r => r.Appointment.Id == source.Id))
            {
                throw new ValidationException($"Lịch hẹn {DescribeAppointment(source)} xuất hiện nhiều lần trong yêu cầu đổi lịch.");
            }

            var status = AppointmentBookingRules.NormalizeStatusKey(source.Status);
            if (!IsModifiableAppointmentStatus(status))
            {
                throw new ConflictException(
                    $"Lịch hẹn {DescribeAppointment(source)} không đủ điều kiện để đổi hàng loạt. Chỉ có thể đổi lịch hẹn đã đặt hoặc đã xác nhận nhưng chưa check-in.");
            }

            if (source.SlotId == parsed.TargetSlotId)
            {
                throw new ValidationException($"Lịch hẹn {DescribeAppointment(source)} đã nằm trong khung giờ đích.");
            }

            resolvedSources.Add((source, parsed.TargetSlotId));
        }

        var targetSlotIds = resolvedSources.Select(r => r.TargetSlotId).Distinct().OrderBy(id => id).ToList();
        var targetSlots = await LoadSlotsForBulkActionAsync(targetSlotIds, ct);
        if (targetSlots.Count != targetSlotIds.Count)
        {
            var missing = targetSlotIds.First(id => targetSlots.All(s => s.Id != id));
            throw new NotFoundException("ExaminationSlot", missing);
        }

        var contactableTargetIds = targetSlots
            .Where(IsSlotOperationallyActive)
            .Select(s => s.Id)
            .ToHashSet();

        foreach (var pair in resolvedSources)
        {
            var sourceSlot = pair.Appointment.Slot;
            if (sourceSlot is null)
            {
                throw new ConflictException($"Lịch hẹn {DescribeAppointment(pair.Appointment)} không còn khung giờ gốc hợp lệ.");
            }

            var target = targetSlots.First(s => s.Id == pair.TargetSlotId);
            EnsureSlotHospitalOwnership(target, isSystemAdmin, actorHospitalId);
            EnsureSlotHospitalOwnership(sourceSlot, isSystemAdmin, actorHospitalId);

            if (!contactableTargetIds.Contains(target.Id))
            {
                throw new ConflictException(
                    $"Khung giờ SLT-{target.Id:D3} không còn khả dụng (bác sĩ/phòng/dịch vụ không hoạt động hoặc chưa được phân quyền).");
            }

            var targetStatus = AppointmentBookingRules.NormalizeStatusKey(target.Status);
            if (targetStatus != "OPEN")
            {
                throw new ConflictException($"Khung giờ SLT-{target.Id:D3} đã đóng, không thể chuyển lịch hẹn sang.");
            }

            if (target.StartsAt is null || target.EndsAt is null || target.StartsAt.Value <= nowLocal)
            {
                throw new ValidationException($"Khung giờ SLT-{target.Id:D3} đã bắt đầu hoặc không hợp lệ để đổi lịch.");
            }

            if (target.ServiceId != sourceSlot.ServiceId)
            {
                throw new ValidationException(
                    $"Khung giờ SLT-{target.Id:D3} phải cùng dịch vụ với lịch hẹn {DescribeAppointment(pair.Appointment)}.");
            }

            var sourceHospitalId = ResolveSlotHospitalId(sourceSlot);
            var targetHospitalId = ResolveSlotHospitalId(target);
            if (sourceHospitalId.HasValue && targetHospitalId.HasValue && sourceHospitalId.Value != targetHospitalId.Value)
            {
                throw new ValidationException("Không thể đổi lịch hẹn sang khung giờ thuộc cơ sở y tế khác.");
            }
        }

        var sourceAppointmentIds = resolvedSources.Select(r => r.Appointment.Id).ToList();
        var appointmentsWithVisits = await _db.Visits
            .AsNoTracking()
            .Where(v => v.AppointmentId != null && sourceAppointmentIds.Contains(v.AppointmentId.Value))
            .Select(v => v.AppointmentId!.Value)
            .Distinct()
            .ToListAsync(ct);
        if (appointmentsWithVisits.Count > 0)
        {
            var blocked = resolvedSources.First(r => appointmentsWithVisits.Contains(r.Appointment.Id)).Appointment;
            throw new ConflictException(
                $"Lịch hẹn {DescribeAppointment(blocked)} đã có lượt khám. Vui lòng xử lý lượt khám/hàng đợi trước khi đổi hàng loạt.");
        }

        var activeTargetCounts = await _db.Appointments
            .AsNoTracking()
            .Where(a => a.SlotId != null &&
                        targetSlotIds.Contains(a.SlotId.Value) &&
                        (a.Status == null ||
                         (a.Status.ToUpper() != AppointmentBookingRules.CancelledStatus &&
                          a.Status.ToUpper() != AppointmentBookingRules.NoShowStatus)))
            .GroupBy(a => a.SlotId!.Value)
            .Select(g => new { SlotId = g.Key, Count = g.Count() })
            .ToDictionaryAsync(x => x.SlotId, x => x.Count, ct);
        var incomingCounts = resolvedSources
            .GroupBy(r => r.TargetSlotId)
            .ToDictionary(g => g.Key, g => g.Count());

        foreach (var target in targetSlots)
        {
            var capacity = target.Capacity ?? 0;
            if (capacity <= 0)
            {
                continue;
            }

            var occupied = activeTargetCounts.GetValueOrDefault(target.Id);
            var incoming = incomingCounts.GetValueOrDefault(target.Id);
            if (occupied + incoming > capacity)
            {
                throw new ConflictException(
                    $"Khung giờ SLT-{target.Id:D3} không đủ chỗ: sức chứa {capacity}, đã đặt {occupied}, cần thêm {incoming}.");
            }
        }

        var hospitalId = targetSlots.Select(ResolveSlotHospitalId).FirstOrDefault(id => id.HasValue) ?? actorHospitalId;
        var results = new List<BulkAffectedBookingItemResultDto>(resolvedSources.Count);

        await using var tx = await AppointmentBookingService.BeginTransactionSafeAsync(_db, ct);
        try
        {
            var slotIdsToLock = targetSlotIds
                .Concat(resolvedSources
                    .Select(r => r.Appointment.SlotId)
                    .Where(id => id.HasValue)
                    .Select(id => id!.Value))
                .Distinct()
                .OrderBy(id => id)
                .ToList();
            await _db.TryLockSlotsForUpdateAsync(slotIdsToLock, ct);
            await _db.TryLockAppointmentsForUpdateAsync(sourceAppointmentIds.OrderBy(id => id).ToList(), ct);

            var replacements = new List<(Appointment Source, Appointment Replacement, ExaminationSlot Target)>(resolvedSources.Count);
            foreach (var pair in resolvedSources)
            {
                var source = pair.Appointment;
                var target = targetSlots.First(s => s.Id == pair.TargetSlotId);
                var replacement = await AppointmentReassignCore.PrepareMoveToSlotAsync(
                    _db,
                    source,
                    target,
                    actorUserId,
                    nowLocal,
                    nowUtc,
                    hospitalId,
                    reason,
                    "Hủy gửi nhắc lịch do đổi lịch hàng loạt.",
                    $"Hủy lượt xếp hàng đặt trước do đổi lịch hàng loạt: {reason}",
                    $"Lịch hẹn {DescribeAppointment(source)} vừa được cập nhật bởi thao tác khác. Vui lòng tải lại.",
                    clearSourceRescheduleMarker: false,
                    ipAddress,
                    ct);

                replacements.Add((source, replacement, target));
            }

            await _db.SaveChangesAsync(ct);

            foreach (var entry in replacements)
            {
                await AppointmentReassignCore.FinalizeMoveToSlotAsync(
                    _db,
                    entry.Source,
                    entry.Replacement,
                    entry.Target,
                    actorUserId,
                    hospitalId,
                    nowLocal,
                    nowUtc,
                    reason,
                    AppointmentBulkRescheduledAuditAction,
                    request.NotifyPatients,
                    ipAddress,
                    ct);

                results.Add(new BulkAffectedBookingItemResultDto(
                    AppointmentId: entry.Source.Id,
                    AppointmentCode: DescribeAppointment(entry.Source),
                    Status: entry.Source.Status ?? AppointmentBookingRules.CancelledStatus,
                    NewAppointmentId: entry.Replacement.Id,
                    NewAppointmentCode: entry.Replacement.AppointmentCode,
                    TargetSlotId: entry.Target.Id));
            }

            await _db.SaveChangesAsync(ct);
            if (tx is not null)
            {
                await tx.CommitAsync(ct);
            }
        }
        catch (Exception ex) when (AppointmentBookingService.IsConcurrencyOrLockConflict(ex))
        {
            await AppointmentBookingService.RollbackAndClearTrackerAsync(_db, tx, ct);
            throw new ConflictException("Lịch hẹn hoặc khung giờ khám đang được thao tác đồng thời. Vui lòng tải lại và thử lại.");
        }

        return new BulkAffectedBookingsResponseDto(
            Action: "RESCHEDULE",
            Success: true,
            RequestedCount: results.Count,
            SucceededCount: results.Count,
            Items: results,
            Message: $"Đã đổi {results.Count} lịch hẹn sang khung giờ mới và gửi thông báo cho bệnh nhân (nếu có).");
    }

    public async Task<CloseExaminationSlotResponseDto> ReopenExaminationSlotAsync(
        long? actorUserId,
        string idOrCode,
        ReopenExaminationSlotRequest? request = null,
        string? ipAddress = null,
        CancellationToken ct = default)
    {
        var slotId = ParseSlotIdentifier(idOrCode);

        string? normalizedNote = null;
        var rawNote = request?.Note ?? request?.Reason;
        if (!string.IsNullOrWhiteSpace(rawNote))
        {
            normalizedNote = rawNote.Trim();
            if (normalizedNote.Length > MaxNoteLength)
            {
                throw new ValidationException($"Ghi chú mở lại khung giờ không được vượt quá {MaxNoteLength} ký tự.");
            }
        }

        var nowUtc = _timeProvider.GetUtcNow().UtcDateTime;
        var (isSystemAdmin, actorHospitalId) = await EnsureAdminAccessAsync(actorUserId, nowUtc, ct);

        var slot = await LoadSlotWithDetailsAsync(slotId, ct)
            ?? throw new NotFoundException("ExaminationSlot", idOrCode.Trim());

        EnsureSlotHospitalOwnership(slot, isSystemAdmin, actorHospitalId);

        var previousStatus = (slot.Status ?? string.Empty).Trim().ToUpperInvariant();
        if (previousStatus != "CLOSED")
        {
            throw new ConflictException($"Khung giờ khám SLT-{slot.Id:D3} đang ở trạng thái hoạt động, không cần mở lại.");
        }

        if (slot.Service is not null && slot.Service.IsActive == false)
        {
            throw new ConflictException("Không thể mở lại khung giờ vì dịch vụ khám đang tạm ngưng hoạt động.");
        }

        if (slot.Doctor is not null && !slot.Doctor.IsActive)
        {
            throw new ConflictException("Không thể mở lại khung giờ vì bác sĩ phụ trách đang ngừng hoạt động.");
        }

        if (slot.Room is not null && string.Equals(slot.Room.Status, "INACTIVE", StringComparison.OrdinalIgnoreCase))
        {
            throw new ConflictException("Không thể mở lại khung giờ vì buồng khám đang ngừng hoạt động.");
        }

        if (slot.StartsAt.HasValue && slot.EndsAt.HasValue)
        {
            var start = slot.StartsAt.Value;
            var end = slot.EndsAt.Value;

            if (slot.DoctorId.HasValue)
            {
                var doctorConflict = await _db.ExaminationSlots.AsNoTracking()
                    .AnyAsync(
                        s => s.Id != slot.Id &&
                             s.DoctorId == slot.DoctorId.Value &&
                             s.Status.ToUpper() != "CLOSED" &&
                             s.StartsAt < end &&
                             s.EndsAt > start,
                        ct);

                if (doctorConflict)
                {
                    var docName = slot.Doctor?.Staff?.FullName ?? slot.Doctor?.DoctorCode ?? slot.DoctorId.Value.ToString(CultureInfo.InvariantCulture);
                    throw new ConflictException(
                        $"Xung đột lịch bác sĩ: Bác sĩ {docName} đã có ca khám đang mở trùng khoảng thời gian từ {start:HH:mm} đến {end:HH:mm}.");
                }
            }

            if (slot.RoomId.HasValue)
            {
                var roomConflict = await _db.ExaminationSlots.AsNoTracking()
                    .AnyAsync(
                        s => s.Id != slot.Id &&
                             s.RoomId == slot.RoomId.Value &&
                             s.Status.ToUpper() != "CLOSED" &&
                             s.StartsAt < end &&
                             s.EndsAt > start,
                        ct);

                if (roomConflict)
                {
                    var roomName = slot.Room?.RoomCode ?? slot.Room?.Name ?? slot.RoomId.Value.ToString(CultureInfo.InvariantCulture);
                    throw new ConflictException(
                        $"Xung đột buồng khám: Phòng {roomName} đã được xếp lịch cho ca khám khác đang mở trong khoảng thời gian từ {start:HH:mm} đến {end:HH:mm}.");
                }
            }
        }

        var activeAppointments = await LoadActiveDependentAppointmentsAsync(slot.Id, ct);
        var activeBookingsCount = activeAppointments.Count;
        var maxCap = slot.Capacity ?? 0;
        // ADR 0081: stored status is admin-controlled OPEN/CLOSED only; FULL is derived from
        // occupancy at read time, so reopening always persists OPEN even when the slot is full.
        var reopenedStatus = "OPEN";

        slot.Status = reopenedStatus;
        var slotHospitalId = ResolveSlotHospitalId(slot) ?? actorHospitalId;
        var reopenReason = normalizedNote ?? "Mở lại khung giờ khám cho phép tiếp nhận đặt lịch";
        TryAddSlotAuditLog(
            actorUserId: actorUserId,
            hospitalId: slotHospitalId,
            action: SlotReopenedAuditAction,
            slotId: slot.Id,
            reason: reopenReason,
            changeDataObject: new
            {
                slotCode = $"SLT-{slot.Id:D3}",
                previousStatus = previousStatus,
                newStatus = reopenedStatus,
                note = normalizedNote,
                activeBookingsCount = activeBookingsCount,
                reopenedAt = nowUtc.ToString("O", CultureInfo.InvariantCulture),
            },
            ipAddress: ipAddress,
            occurredAt: nowUtc);

        await _db.SaveChangesAsync(ct);

        var hospitalsById = await LoadHospitalsByIdAsync([slot], ct);
        var itemDto = MapSlotToItemDto(slot, activeBookingsCount, closureMeta: null, hospitalsById);
        return BuildCloseSlotResponse(
            itemDto,
            message: "Khung giờ khám đã được mở lại thành công.",
            hasDependentBookings: activeBookingsCount > 0,
            affectedBookingsCount: activeBookingsCount,
            warningMessage: null,
            notifyDoctor: false,
            notifyPatients: false,
            affectedBookings: null);
    }

    private sealed record SlotClosureMetadata(
        string? ClosedAt,
        string? CloseReason,
        string? CloseReasonCode,
        string? CloseNote,
        string? AffectedBookingsAction);

    private static ExaminationSlotAdminItemDto MapSlotToItemDto(
        ExaminationSlot slot,
        int booked,
        SlotClosureMetadata? closureMeta,
        IReadOnlyDictionary<long, string> hospitalsById)
    {
        var maxCap = slot.Capacity ?? 0;
        var startsAt = slot.StartsAt;
        var endsAt = slot.EndsAt;

        var doctorName = slot.Doctor?.Staff?.FullName ?? string.Empty;
        if (string.IsNullOrWhiteSpace(doctorName) && !string.IsNullOrWhiteSpace(slot.Doctor?.DoctorCode))
        {
            doctorName = slot.Doctor.DoctorCode;
        }

        var serviceName = slot.Service?.Name ?? string.Empty;
        var serviceCode = slot.Service?.ServiceCode ?? string.Empty;
        var serviceType = slot.Service?.ServiceType ?? "OUTPATIENT";
        if (string.Equals(serviceType, "EXAMINATION", StringComparison.OrdinalIgnoreCase))
        {
            serviceType = "OUTPATIENT";
        }

        var specialty = slot.Service?.Specialty?.Name
                        ?? slot.Doctor?.Specialty?.Name
                        ?? string.Empty;

        var room = slot.Room?.RoomCode ?? slot.Room?.Name ?? string.Empty;
        var slotHospitalId = ResolveSlotHospitalId(slot);
        var hospitalName = slotHospitalId.HasValue &&
                           hospitalsById.TryGetValue(slotHospitalId.Value, out var hName) &&
                           !string.IsNullOrWhiteSpace(hName)
            ? hName.Trim()
            : null;
        var facility = hospitalName ?? slot.Room?.Department?.Name ?? UnknownFacilityFallback;

        var rawStatus = (slot.Status ?? string.Empty).Trim().ToUpperInvariant();
        string displayStatus;
        if (rawStatus == "CLOSED")
        {
            displayStatus = "CLOSED";
        }
        else if (maxCap > 0 && booked >= maxCap)
        {
            // ADR 0081: FULL là derived thuần theo occupancy — stored FULL legacy không còn
            // ý nghĩa riêng; slot stored FULL nhưng còn chỗ thật phải hiển thị OPEN.
            displayStatus = "FULL";
        }
        else
        {
            // ADR 0081: mọi stored status khác CLOSED (OPEN, FULL legacy, rỗng) đều hiển thị OPEN
            // khi occupancy chưa đầy — admin chỉ điều khiển mở/đóng, FULL thuần derived.
            displayStatus = "OPEN";
        }

        var needsReview = (maxCap > 0 && booked > maxCap) ||
                          slot.DoctorId == null ||
                          slot.ServiceId == null ||
                          slot.RoomId == null ||
                          (slot.Doctor != null && !slot.Doctor.IsActive) ||
                          (slot.Service != null && slot.Service.IsActive == false) ||
                          (slot.Room != null && (string.Equals(slot.Room.Status, "INACTIVE", StringComparison.OrdinalIgnoreCase) || string.Equals(slot.Room.Status, "MAINTENANCE", StringComparison.OrdinalIgnoreCase)));

        var isClosed = displayStatus == "CLOSED";
        return new ExaminationSlotAdminItemDto(
            Id: slot.Id,
            Code: $"SLT-{slot.Id:D3}",
            DoctorId: slot.DoctorId,
            DoctorName: doctorName,
            ServiceId: slot.ServiceId,
            ServiceName: serviceName,
            ServiceCode: serviceCode,
            ServiceType: serviceType,
            Specialty: specialty,
            RoomId: slot.RoomId,
            Room: room,
            CapacityBooked: booked,
            CapacityMax: maxCap,
            Date: startsAt?.ToString("yyyy-MM-dd") ?? string.Empty,
            DateDisplay: startsAt?.ToString("dd/MM") ?? string.Empty,
            StartTime: startsAt?.ToString("HH:mm") ?? string.Empty,
            EndTime: endsAt?.ToString("HH:mm") ?? string.Empty,
            Status: displayStatus,
            Facility: facility,
            NeedsReview: needsReview,
            ClosedAt: isClosed ? closureMeta?.ClosedAt : null,
            CloseReason: isClosed ? closureMeta?.CloseReason : null,
            CloseReasonCode: isClosed ? closureMeta?.CloseReasonCode : null,
            CloseNote: isClosed ? closureMeta?.CloseNote : null,
            AffectedBookingsAction: isClosed ? closureMeta?.AffectedBookingsAction : null
        );
    }

    private static CloseExaminationSlotResponseDto BuildCloseSlotResponse(
        ExaminationSlotAdminItemDto item,
        string message,
        bool hasDependentBookings,
        int affectedBookingsCount,
        string? warningMessage,
        bool notifyDoctor,
        bool notifyPatients,
        IReadOnlyList<DependentBookingSummaryDto>? affectedBookings) =>
        new(
            Id: item.Id,
            Code: item.Code,
            DoctorId: item.DoctorId,
            DoctorName: item.DoctorName,
            ServiceId: item.ServiceId,
            ServiceName: item.ServiceName,
            ServiceCode: item.ServiceCode,
            ServiceType: item.ServiceType,
            Specialty: item.Specialty,
            RoomId: item.RoomId,
            Room: item.Room,
            CapacityBooked: item.CapacityBooked,
            CapacityMax: item.CapacityMax,
            Date: item.Date,
            DateDisplay: item.DateDisplay,
            StartTime: item.StartTime,
            EndTime: item.EndTime,
            Status: item.Status,
            Facility: item.Facility,
            NeedsReview: item.NeedsReview,
            ClosedAt: item.ClosedAt,
            CloseReason: item.CloseReason,
            CloseReasonCode: item.CloseReasonCode,
            CloseNote: item.CloseNote,
            AffectedBookingsAction: item.AffectedBookingsAction,
            Success: true,
            Message: message,
            HasDependentBookings: hasDependentBookings,
            AffectedBookingsCount: affectedBookingsCount,
            WarningMessage: warningMessage,
            NotifyDoctor: notifyDoctor,
            NotifyPatients: notifyPatients,
            AffectedBookings: affectedBookings,
            Slot: item);

    private static string ResolveBulkReason(string? rawReason, string fieldLabel)
    {
        var reason = rawReason?.Trim();
        if (string.IsNullOrWhiteSpace(reason))
        {
            throw new ValidationException($"Vui lòng nhập {fieldLabel}.");
        }

        if (reason.Length < MinBulkReasonLength)
        {
            throw new ValidationException($"Nội dung {fieldLabel} phải có ít nhất {MinBulkReasonLength} ký tự.");
        }

        if (reason.Length > MaxNoteLength)
        {
            throw new ValidationException($"Nội dung {fieldLabel} không được vượt quá {MaxNoteLength} ký tự.");
        }

        return reason;
    }

    private static (long? Id, string? Code) ParseAppointmentIdentifier(string? rawIdentifier)
    {
        if (string.IsNullOrWhiteSpace(rawIdentifier))
        {
            throw new ValidationException("Mã định danh lịch hẹn không được để trống.");
        }

        var trimmed = rawIdentifier.Trim();
        if (long.TryParse(trimmed, NumberStyles.Integer, CultureInfo.InvariantCulture, out var numericId))
        {
            if (numericId <= 0)
            {
                throw new ValidationException("Mã lịch hẹn phải là số nguyên dương.");
            }

            return (numericId, null);
        }

        if (trimmed.StartsWith("APT-", StringComparison.OrdinalIgnoreCase))
        {
            return (null, trimmed);
        }

        throw new ValidationException("Mã định danh lịch hẹn không hợp lệ.");
    }

    /// <summary>
    /// ADR 0081: cột status lưu trữ chỉ gồm OPEN/CLOSED do admin điều khiển. FULL là trạng thái
    /// derived theo occupancy (activeBookings đạt capacity) và không bao giờ được ghi xuống DB —
    /// input FULL (từ request cũ hoặc dữ liệu legacy) chuẩn hoá thành OPEN khi persist.
    /// </summary>
    internal static string NormalizeStoredSlotStatus(string? status)
    {
        var key = string.IsNullOrWhiteSpace(status) ? "OPEN" : status.Trim().ToUpperInvariant();
        return key == "CLOSED" ? "CLOSED" : "OPEN";
    }

    internal static bool IsSlotOperationallyActive(ExaminationSlot slot)
    {
        if (slot.ServiceId.HasValue &&
            (slot.Service is null || slot.Service.IsActive == false))
        {
            return false;
        }

        if (slot.RoomId.HasValue &&
            (slot.Room is null || !string.Equals(slot.Room.Status, "ACTIVE", StringComparison.OrdinalIgnoreCase)))
        {
            return false;
        }

        if (slot.DoctorId.HasValue)
        {
            if (slot.Doctor is null || !slot.Doctor.IsActive)
            {
                return false;
            }

            if (slot.Doctor.Staff is not null &&
                !string.Equals(slot.Doctor.Staff.Status ?? "ACTIVE", "ACTIVE", StringComparison.OrdinalIgnoreCase))
            {
                return false;
            }
        }

        return true;
    }

    private async Task ReloadAppointmentAsync(Appointment appointment, CancellationToken ct)
    {
        if (_db is DbContext efDbContext)
        {
            await efDbContext.Entry(appointment).ReloadAsync(ct);
        }
    }

    private static string DescribeAppointment(Appointment appointment)
        => string.IsNullOrWhiteSpace(appointment.AppointmentCode)
            ? $"APT-{appointment.Id:D4}"
            : appointment.AppointmentCode;

    private async Task<List<ExaminationSlot>> LoadSlotsForBulkActionAsync(
        IReadOnlyCollection<long> slotIds,
        CancellationToken ct)
    {
        if (slotIds.Count == 0)
        {
            return [];
        }

        return await _db.ExaminationSlots
            .Include(s => s.Doctor).ThenInclude(d => d!.Staff)
            .Include(s => s.Service).ThenInclude(srv => srv!.Department)
            .Include(s => s.Room).ThenInclude(r => r!.Department)
            .Where(s => slotIds.Contains(s.Id))
            .OrderBy(s => s.Id)
            .ToListAsync(ct);
    }

    private void TryAddAuditLog(
        long? actorUserId,
        long? hospitalId,
        string action,
        string entityType,
        string entityId,
        string? reason,
        object changeDataObject,
        string? ipAddress,
        DateTime occurredAt)
    {
        try
        {
            _db.AuditLogs.Add(new AuditLog
            {
                ActorUserId = actorUserId,
                HospitalId = hospitalId > 0 ? hospitalId : null,
                Action = action,
                EntityType = entityType,
                EntityId = entityId,
                Reason = reason,
                ChangeData = JsonSerializer.Serialize(changeDataObject),
                IpAddress = string.IsNullOrWhiteSpace(ipAddress) ? null : IPAddress.Parse(ipAddress),
                OccurredAt = occurredAt,
            });
        }
        catch (FormatException)
        {
            _db.AuditLogs.Add(new AuditLog
            {
                ActorUserId = actorUserId,
                HospitalId = hospitalId > 0 ? hospitalId : null,
                Action = action,
                EntityType = entityType,
                EntityId = entityId,
                Reason = reason,
                ChangeData = JsonSerializer.Serialize(changeDataObject),
                IpAddress = null,
                OccurredAt = occurredAt,
            });
        }
    }

    private static long ParseSlotIdentifier(string? idOrCode)
    {
        if (string.IsNullOrWhiteSpace(idOrCode))
        {
            throw new ValidationException("Mã định danh khung giờ khám không được để trống.");
        }

        var trimmed = idOrCode.Trim();
        if (long.TryParse(trimmed, NumberStyles.Integer, CultureInfo.InvariantCulture, out var numericId))
        {
            if (numericId <= 0)
            {
                throw new ValidationException("Mã khung giờ khám phải là số nguyên dương.");
            }

            return numericId;
        }

        if (trimmed.StartsWith("SLT-", StringComparison.OrdinalIgnoreCase))
        {
            var suffix = trimmed["SLT-".Length..];
            var lastDash = suffix.LastIndexOf('-');
            var candidateNum = lastDash >= 0 ? suffix[(lastDash + 1)..] : suffix;
            if (long.TryParse(candidateNum, NumberStyles.Integer, CultureInfo.InvariantCulture, out var parsedFromCode) &&
                parsedFromCode > 0)
            {
                return parsedFromCode;
            }
        }

        throw new ValidationException("Mã định danh khung giờ khám không hợp lệ.");
    }

    private static (string ReasonCode, string ReasonText, string? Note) ValidateAndResolveCloseReason(
        string? rawReasonCode,
        string? rawReasonText,
        string? rawReason,
        string? rawNote)
    {
        string? normalizedNote = null;
        if (!string.IsNullOrWhiteSpace(rawNote))
        {
            normalizedNote = rawNote.Trim();
            if (normalizedNote.Length > MaxNoteLength)
            {
                throw new ValidationException($"Ghi chú đóng khung giờ không được vượt quá {MaxNoteLength} ký tự.");
            }
        }

        string normalizedReasonCode;
        if (!string.IsNullOrWhiteSpace(rawReasonCode))
        {
            var candidate = rawReasonCode.Trim().ToUpperInvariant();
            if (!CloseReasonLabels.ContainsKey(candidate))
            {
                throw new ValidationException(
                    "Mã lý do đóng khung giờ không hợp lệ. Giá trị hợp lệ: DOCTOR_UNAVAILABLE, EQUIPMENT_MAINTENANCE, SCHEDULE_ADJUSTMENT, EMERGENCY, OTHER.");
            }

            normalizedReasonCode = candidate;
        }
        else if (!string.IsNullOrWhiteSpace(rawReason) && CloseReasonLabels.ContainsKey(rawReason.Trim()))
        {
            normalizedReasonCode = rawReason.Trim().ToUpperInvariant();
        }
        else if (!string.IsNullOrWhiteSpace(rawReason) || !string.IsNullOrWhiteSpace(rawReasonText) || !string.IsNullOrWhiteSpace(normalizedNote))
        {
            normalizedReasonCode = "DOCTOR_UNAVAILABLE";
        }
        else
        {
            throw new ValidationException("Vui lòng chọn lý do đóng khung giờ khám.");
        }

        var defaultLabel = CloseReasonLabels[normalizedReasonCode];
        var customText = !string.IsNullOrWhiteSpace(rawReasonText)
            ? rawReasonText.Trim()
            : !string.IsNullOrWhiteSpace(rawReason) && !CloseReasonLabels.ContainsKey(rawReason.Trim())
                ? rawReason.Trim()
                : null;

        if (customText is not null && customText.Length > MaxNoteLength)
        {
            throw new ValidationException($"Nội dung lý do đóng khung giờ không được vượt quá {MaxNoteLength} ký tự.");
        }

        if (normalizedReasonCode == "OTHER")
        {
            var otherDetail = normalizedNote
                ?? (customText is not null && !string.Equals(customText, defaultLabel, StringComparison.OrdinalIgnoreCase)
                    ? customText
                    : null);

            if (string.IsNullOrWhiteSpace(otherDetail) || otherDetail.Trim().Length < MinOtherNoteLength)
            {
                throw new ValidationException("Vui lòng nhập chi tiết lý do đóng (tối thiểu 5 ký tự).");
            }

            normalizedNote ??= otherDetail.Trim();
        }

        var effectiveReasonText = customText ?? defaultLabel;
        return (normalizedReasonCode, effectiveReasonText, normalizedNote);
    }

    private static string? NormalizeAffectedBookingsActionOrThrow(string? rawAction)
    {
        if (string.IsNullOrWhiteSpace(rawAction))
        {
            return null;
        }

        var normalized = rawAction.Trim().ToUpperInvariant();
        if (normalized != ActionKeepExisting && normalized != ActionRescheduleRequired)
        {
            throw new ValidationException(
                "Phương án xử lý lịch hẹn phụ thuộc không hợp lệ. Chỉ chấp nhận KEEP_EXISTING hoặc RESCHEDULE_REQUIRED.");
        }

        return normalized;
    }

    private static string BuildDisplayCloseReason(string reasonCode, string reasonText, string? note)
    {
        if (reasonCode == "OTHER" && !string.IsNullOrWhiteSpace(note))
        {
            return note;
        }

        if (!string.IsNullOrWhiteSpace(note) &&
            !string.Equals(reasonText, note, StringComparison.OrdinalIgnoreCase))
        {
            return $"{reasonText} ({note})";
        }

        return reasonText;
    }

    private static bool IsModifiableAppointmentStatus(string? status)
    {
        if (string.IsNullOrWhiteSpace(status))
        {
            return true;
        }

        var upper = status.Trim().ToUpperInvariant();
        return upper is "BOOKED" or "CONFIRMED" or "PENDING";
    }

    private static string AppendRescheduleRequiredNote(string? existingNote, long slotId, string closeReason)
    {
        var marker = $"[RESCHEDULE_REQUIRED] Khung giờ SLT-{slotId:D3} đã đóng ({closeReason}) — cần liên hệ bệnh nhân dời lịch.";
        if (string.IsNullOrWhiteSpace(existingNote))
        {
            return marker;
        }

        if (existingNote.Contains("[RESCHEDULE_REQUIRED]", StringComparison.OrdinalIgnoreCase))
        {
            return existingNote;
        }

        return $"{existingNote.Trim()} | {marker}";
    }

    private async Task EnqueueSlotClosedNotificationsAsync(
        ExaminationSlot slot,
        IReadOnlyList<Appointment> appointments,
        string affectedBookingsAction,
        string closeReason,
        DateTime nowLocal,
        CancellationToken ct)
    {
        if (!slot.StartsAt.HasValue)
        {
            return;
        }

        var doctorDisplayName = slot.Doctor?.Staff?.FullName is { Length: > 0 } fullName
            ? AppointmentNotificationComposer.FormatDoctorDisplayName(fullName, slot.Doctor.ProfessionalTitle)
            : null;
        var serviceName = string.IsNullOrWhiteSpace(slot.Service?.Name) ? "Khám ngoại trú" : slot.Service.Name;

        foreach (var appointment in appointments)
        {
            if (!appointment.PatientId.HasValue)
            {
                continue;
            }

            var authorizedEmail = await AppointmentNotificationComposer.ResolveAuthorizedRecipientEmailAsync(
                _db,
                appointment.PatientId.Value,
                appointment.BookedByUserId,
                nowLocal,
                ct);
            _db.Notifications.Add(AppointmentNotificationComposer.CreateSlotClosedNotification(
                patientId: appointment.PatientId.Value,
                appointmentId: appointment.Id,
                slotId: slot.Id,
                appointmentCode: string.IsNullOrWhiteSpace(appointment.AppointmentCode)
                    ? $"APT-{appointment.Id:D4}"
                    : appointment.AppointmentCode,
                serviceName: serviceName,
                doctorDisplayName: doctorDisplayName,
                startsAt: slot.StartsAt.Value,
                closeReason: closeReason,
                affectedBookingsAction: affectedBookingsAction,
                authorizedEmail: authorizedEmail,
                nowLocal: nowLocal));
        }
    }

    private async Task<ExaminationSlot?> LoadSlotWithDetailsAsync(long slotId, CancellationToken ct) =>
        await _db.ExaminationSlots
            .Include(s => s.Doctor).ThenInclude(d => d!.Staff)
            .Include(s => s.Doctor).ThenInclude(d => d!.Specialty)
            .Include(s => s.Service).ThenInclude(srv => srv!.Specialty)
            .Include(s => s.Service).ThenInclude(srv => srv!.Department)
            .Include(s => s.Room).ThenInclude(r => r!.Department)
            .FirstOrDefaultAsync(s => s.Id == slotId, ct);

    private async Task<List<Appointment>> LoadActiveDependentAppointmentsAsync(long slotId, CancellationToken ct)
    {
        try
        {
            return await _db.Appointments
                .Include(a => a.Patient)
                .Where(a =>
                    a.SlotId == slotId &&
                    (a.Status == null || (a.Status.ToUpper() != "CANCELLED" && a.Status.ToUpper() != "NO_SHOW")))
                .OrderBy(a => a.Id)
                .ToListAsync(ct);
        }
        catch (NotSupportedException)
        {
            return await _db.Appointments
                .Where(a =>
                    a.SlotId == slotId &&
                    (a.Status == null || (a.Status.ToUpper() != "CANCELLED" && a.Status.ToUpper() != "NO_SHOW")))
                .OrderBy(a => a.Id)
                .ToListAsync(ct);
        }
    }

    internal static long? ResolveSlotHospitalId(ExaminationSlot slot) =>
        ResolveEntitiesHospitalId(slot.Service, slot.Doctor, slot.Room);

    private static long? ResolveEntitiesHospitalId(
        Service? service,
        Doctor? doctor,
        HospitalRoom? room) =>
        room?.HospitalId
        ?? room?.Department?.HospitalId
        ?? doctor?.HospitalId
        ?? doctor?.Staff?.HospitalId
        ?? service?.HospitalId
        ?? service?.Department?.HospitalId;

    private async Task<Dictionary<long, string>> LoadHospitalsByIdAsync(
        IEnumerable<ExaminationSlot> slots,
        CancellationToken ct)
    {
        var hospitalIds = slots
            .Select(ResolveSlotHospitalId)
            .Where(id => id.HasValue)
            .Select(id => id!.Value)
            .Distinct()
            .ToList();

        if (hospitalIds.Count == 0)
        {
            return new Dictionary<long, string>();
        }

        return await _db.Hospitals
            .AsNoTracking()
            .Where(h => hospitalIds.Contains(h.Id))
            .ToDictionaryAsync(h => h.Id, h => h.Name, ct);
    }

    private async Task<string> LoadHospitalNameAsync(long? hospitalId, CancellationToken ct)
    {
        if (!hospitalId.HasValue)
        {
            return UnknownFacilityFallback;
        }

        var name = await _db.Hospitals
            .AsNoTracking()
            .Where(h => h.Id == hospitalId.Value)
            .Select(h => h.Name)
            .FirstOrDefaultAsync(ct);

        return !string.IsNullOrWhiteSpace(name) ? name.Trim() : UnknownFacilityFallback;
    }

    private async Task ValidateSlotEntitiesForSchedulingAsync(
        Service? service,
        Doctor? doctor,
        HospitalRoom? room,
        CancellationToken ct)
    {
        if (service is not null)
        {
            if (service.IsActive == false)
            {
                throw new ArgumentException("Dịch vụ khám đang bị tạm ngưng hoặc không hoạt động.");
            }

            if (!string.IsNullOrWhiteSpace(service.ServiceType) &&
                !string.Equals(service.ServiceType, "EXAMINATION", StringComparison.OrdinalIgnoreCase))
            {
                throw new ArgumentException("Chỉ có thể xếp lịch khung giờ cho dịch vụ khám bệnh (EXAMINATION).");
            }
        }

        if (room is not null)
        {
            if (string.Equals(room.Status, "INACTIVE", StringComparison.OrdinalIgnoreCase))
            {
                throw new ArgumentException("Buồng khám đang ngừng hoạt động.");
            }

            if (string.Equals(room.Status, "MAINTENANCE", StringComparison.OrdinalIgnoreCase))
            {
                throw new ArgumentException("Buồng khám đang trong trạng thái bảo trì.");
            }

            if (!string.IsNullOrWhiteSpace(room.RoomType) &&
                !string.Equals(room.RoomType, "EXAMINATION", StringComparison.OrdinalIgnoreCase) &&
                !string.Equals(room.RoomType, "OUTPATIENT", StringComparison.OrdinalIgnoreCase))
            {
                throw new ArgumentException($"Phòng '{room.RoomCode}' không phải là buồng khám bệnh (EXAMINATION).");
            }
        }

        if (doctor is not null && service is not null)
        {
            var isAuthorized = await DoctorServiceEligibility.HasActiveAuthorizationAsync(
                _db,
                doctor.Id,
                service.Id,
                ct);

            if (!isAuthorized)
            {
                var docName = doctor.Staff?.FullName ?? doctor.DoctorCode;
                throw new ArgumentException(
                    $"Bác sĩ {docName} chưa được phân quyền thực hiện dịch vụ '{service.ServiceCode} - {service.Name}'.");
            }
        }
    }

    private static void EnsureReferencedEntitiesHospitalScope(
        Service? service,
        Doctor? doctor,
        HospitalRoom? room,
        bool isSystemAdmin,
        long? actorHospitalId)
    {
        if (isSystemAdmin || !actorHospitalId.HasValue)
        {
            return;
        }

        var serviceHospitalId = service?.HospitalId ?? service?.Department?.HospitalId;
        if (serviceHospitalId.HasValue && serviceHospitalId.Value != actorHospitalId.Value)
        {
            throw new ForbiddenException("Bạn không có quyền sử dụng dịch vụ khám thuộc cơ sở y tế khác.");
        }

        var doctorHospitalId = doctor?.HospitalId ?? doctor?.Staff?.HospitalId;
        if (doctorHospitalId.HasValue && doctorHospitalId.Value != actorHospitalId.Value)
        {
            throw new ForbiddenException("Bạn không có quyền phân công bác sĩ thuộc cơ sở y tế khác.");
        }

        var roomHospitalId = room?.HospitalId ?? room?.Department?.HospitalId;
        if (roomHospitalId.HasValue && roomHospitalId.Value != actorHospitalId.Value)
        {
            throw new ForbiddenException("Bạn không có quyền gán buồng khám thuộc cơ sở y tế khác.");
        }
    }

    private static void EnsureSlotHospitalOwnership(
        ExaminationSlot slot,
        bool isSystemAdmin,
        long? actorHospitalId)
    {
        if (isSystemAdmin || !actorHospitalId.HasValue)
        {
            return;
        }

        var slotHospitalId = ResolveSlotHospitalId(slot);
        if (!slotHospitalId.HasValue || slotHospitalId.Value != actorHospitalId.Value)
        {
            throw new ForbiddenException("Bạn không có quyền thao tác khung giờ khám thuộc cơ sở y tế khác.");
        }
    }

    private async Task<(bool IsSystemAdmin, long? ActorHospitalId)> EnsureAdminAccessAsync(
        long? actorUserId,
        DateTime nowUtc,
        CancellationToken ct)
    {
        if (!actorUserId.HasValue || actorUserId.Value <= 0)
        {
            throw new UnauthorizedAccessException("Thông tin định danh người dùng không hợp lệ.");
        }

        var actorUser = await _db.Users
            .AsNoTracking()
            .FirstOrDefaultAsync(u => u.Id == actorUserId.Value, ct)
            ?? throw new NotFoundException("User", actorUserId.Value);

        if (actorUser.AccountStatus != AccountStatus.ACTIVE)
        {
            throw new ForbiddenException("Tài khoản quản trị không ở trạng thái hoạt động.");
        }

        if (actorUser.LockedUntil.HasValue && actorUser.LockedUntil.Value > nowUtc)
        {
            throw new ForbiddenException("Tài khoản quản trị đang bị tạm khóa.");
        }

        var actorRoleIds = await _db.UserRoles
            .AsNoTracking()
            .Where(ur => ur.UserId == actorUserId.Value)
            .Select(ur => ur.RoleId)
            .ToListAsync(ct);

        var actorRoleCodes = actorRoleIds.Count == 0
            ? []
            : await _db.Roles
                .AsNoTracking()
                .Where(r => actorRoleIds.Contains(r.Id))
                .Select(r => r.Code)
                .ToListAsync(ct);

        var isSystemAdmin = actorRoleCodes.Any(c =>
            string.Equals(c, RoleNames.SystemAdmin, StringComparison.OrdinalIgnoreCase));
        var isHospitalAdmin = actorRoleCodes.Any(c =>
            string.Equals(c, RoleNames.HospitalAdmin, StringComparison.OrdinalIgnoreCase));

        if (!isSystemAdmin && !isHospitalAdmin)
        {
            throw new ForbiddenException("Người dùng không có quyền quản trị khung giờ khám.");
        }

        var permissionCodes = actorRoleIds.Count == 0
            ? []
            : await (
                from rp in _db.RolePermissions.AsNoTracking()
                join p in _db.Permissions.AsNoTracking() on rp.PermissionId equals p.Id
                where actorRoleIds.Contains(rp.RoleId)
                select p.Code).ToListAsync(ct);

        var permSet = new HashSet<string>(permissionCodes, StringComparer.OrdinalIgnoreCase);
        if (!AllowedSlotAdminPermissions.Any(permSet.Contains))
        {
            throw new ForbiddenException("Tài khoản quản trị chưa được cấp quyền quản lý khung giờ khám.");
        }

        var actorStaff = await _db.Staff
            .AsNoTracking()
            .FirstOrDefaultAsync(s => s.UserId == actorUserId.Value, ct);

        if (actorStaff is not null &&
            !string.IsNullOrWhiteSpace(actorStaff.Status) &&
            !string.Equals(actorStaff.Status, "ACTIVE", StringComparison.OrdinalIgnoreCase))
        {
            throw new ForbiddenException("Hồ sơ nhân sự của quản trị viên không ở trạng thái hoạt động.");
        }

        if (!isSystemAdmin)
        {
            if (actorStaff is null || !actorStaff.HospitalId.HasValue)
            {
                throw new ForbiddenException("Tài khoản quản trị bệnh viện chưa được gán cơ sở y tế.");
            }

            var hospital = await _db.Hospitals
                .AsNoTracking()
                .FirstOrDefaultAsync(h => h.Id == actorStaff.HospitalId.Value, ct)
                ?? throw new NotFoundException("Hospital", actorStaff.HospitalId.Value);

            if (hospital.IsActive == false)
            {
                throw new ForbiddenException("Cơ sở y tế của quản trị viên đang ngừng hoạt động.");
            }

            return (false, actorStaff.HospitalId.Value);
        }

        return (true, actorStaff?.HospitalId);
    }

    private void TryAddSlotAuditLog(
        long? actorUserId,
        long? hospitalId,
        string action,
        long slotId,
        string reason,
        object changeDataObject,
        string? ipAddress,
        DateTime occurredAt)
    {
        try
        {
            var changeData = JsonSerializer.Serialize(changeDataObject);
            _db.AuditLogs.Add(new AuditLog
            {
                ActorUserId = actorUserId,
                HospitalId = hospitalId,
                Action = action,
                EntityType = SlotAuditEntityType,
                EntityId = slotId.ToString(CultureInfo.InvariantCulture),
                Reason = reason,
                ChangeData = changeData,
                IpAddress = !string.IsNullOrWhiteSpace(ipAddress) && IPAddress.TryParse(ipAddress, out var parsedIp)
                    ? parsedIp
                    : null,
                OccurredAt = occurredAt,
            });
        }
        catch (NotSupportedException)
        {
            // Ignored when minimal test DbContext does not configure AuditLogs DbSet
        }
    }

    private async Task<Dictionary<long, SlotClosureMetadata>> TryLoadClosureMetadataMapAsync(
        IReadOnlyList<long> closedSlotIds,
        CancellationToken ct)
    {
        var result = new Dictionary<long, SlotClosureMetadata>();
        if (closedSlotIds.Count == 0)
        {
            return result;
        }

        try
        {
            var entityIdStrings = closedSlotIds
                .Select(id => id.ToString(CultureInfo.InvariantCulture))
                .ToList();

            var logs = await _db.AuditLogs
                .AsNoTracking()
                .Where(a =>
                    a.EntityType == SlotAuditEntityType &&
                    a.EntityId != null &&
                    entityIdStrings.Contains(a.EntityId) &&
                    (a.Action == SlotClosedAuditAction || a.Action == SlotReopenedAuditAction))
                .OrderByDescending(a => a.OccurredAt)
                .ThenByDescending(a => a.Id)
                .ToListAsync(ct);

            foreach (var group in logs.GroupBy(l => l.EntityId!))
            {
                if (!long.TryParse(group.Key, NumberStyles.Integer, CultureInfo.InvariantCulture, out var slotId))
                {
                    continue;
                }

                var latest = group.First();
                if (latest.Action != SlotClosedAuditAction)
                {
                    continue;
                }

                result[slotId] = ParseClosureMetadataFromAuditLog(latest);
            }
        }
        catch (NotSupportedException)
        {
            // Ignored when minimal test DbContext does not configure AuditLogs DbSet
        }

        return result;
    }

    private static SlotClosureMetadata ParseClosureMetadataFromAuditLog(AuditLog log)
    {
        string? closedAt = log.OccurredAt.ToString("O", CultureInfo.InvariantCulture);
        string? closeReason = log.Reason;
        string? closeReasonCode = null;
        string? closeNote = null;
        string? affectedBookingsAction = null;

        if (!string.IsNullOrWhiteSpace(log.ChangeData))
        {
            try
            {
                using var doc = JsonDocument.Parse(log.ChangeData);
                var root = doc.RootElement;

                if (root.TryGetProperty("closedAt", out var closedAtEl) && closedAtEl.ValueKind == JsonValueKind.String)
                {
                    closedAt = closedAtEl.GetString() ?? closedAt;
                }

                if (root.TryGetProperty("closeReason", out var closeReasonEl) && closeReasonEl.ValueKind == JsonValueKind.String)
                {
                    closeReason = closeReasonEl.GetString() ?? closeReason;
                }
                else if (root.TryGetProperty("reasonText", out var reasonTextEl) && reasonTextEl.ValueKind == JsonValueKind.String)
                {
                    closeReason ??= reasonTextEl.GetString();
                }

                if (root.TryGetProperty("reasonCode", out var reasonCodeEl) && reasonCodeEl.ValueKind == JsonValueKind.String)
                {
                    closeReasonCode = reasonCodeEl.GetString();
                }

                if (root.TryGetProperty("note", out var noteEl) && noteEl.ValueKind == JsonValueKind.String)
                {
                    closeNote = noteEl.GetString();
                }

                if (root.TryGetProperty("affectedBookingsAction", out var actionEl) && actionEl.ValueKind == JsonValueKind.String)
                {
                    affectedBookingsAction = actionEl.GetString();
                }
            }
            catch (JsonException)
            {
                // Keep fallback metadata from log columns
            }
        }

        return new SlotClosureMetadata(
            ClosedAt: closedAt,
            CloseReason: closeReason,
            CloseReasonCode: closeReasonCode,
            CloseNote: closeNote,
            AffectedBookingsAction: affectedBookingsAction);
    }
}
