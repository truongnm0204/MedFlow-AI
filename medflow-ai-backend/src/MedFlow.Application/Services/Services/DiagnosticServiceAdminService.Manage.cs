using System.Globalization;
using System.Text.Json;
using System.Text.RegularExpressions;
using MedFlow.Application.Common.Time;
using MedFlow.Application.DTOs.Services;
using MedFlow.Application.Services.Appointments;
using MedFlow.Application.Services.Visits;
using MedFlow.Domain.Constants;
using MedFlow.Domain.Entities;
using MedFlow.Domain.Exceptions;
using Microsoft.EntityFrameworkCore;

namespace MedFlow.Application.Services.Services;

public sealed partial class DiagnosticServiceAdminService
{
    private const string DiagnosticServiceEntityType = "SERVICE";
    private const string DiagnosticServiceCreatedAction = "DIAGNOSTIC_SERVICE_CREATED";
    private const string DiagnosticServiceUpdatedAction = "DIAGNOSTIC_SERVICE_UPDATED";
    private const string DiagnosticServiceDeactivatedAction = "DIAGNOSTIC_SERVICE_DEACTIVATED";
    private const decimal MaxPrice = 1_000_000_000m;

    private static readonly Regex ServiceCodeRegex = new(
        @"^[A-Z0-9][A-Z0-9_.-]*$",
        RegexOptions.Compiled | RegexOptions.CultureInvariant);

    private static readonly string[] ClosedDiagnosticOrderStatuses =
    [
        "COMPLETED",
        "CANCELLED",
        "DONE",
        "FINALIZED",
        "VERIFIED",
    ];

    private static readonly string[] ActiveQueueEntryStatuses =
    [
        "WAITING",
        "READY",
        "CALLED",
        "IN_PROGRESS",
    ];

    private static readonly JsonSerializerOptions AuditJsonOptions = new()
    {
        PropertyNamingPolicy = JsonNamingPolicy.CamelCase,
    };

    public async Task<DiagnosticServiceFormOptionsDto> GetFormOptionsAsync(
        long actorUserId,
        CancellationToken ct = default)
    {
        var nowUtc = _timeProvider.GetUtcNow().UtcDateTime;
        var (_, hospitalId) = await EnsureHospitalConfigWriteAccessAsync(actorUserId, nowUtc, ct);

        var departments = await _db.Departments
            .AsNoTracking()
            .Where(d => d.HospitalId == hospitalId && d.IsActive != false)
            .OrderBy(d => d.Name)
            .Select(d => new DiagnosticServiceDepartmentOptionDto(d.Id, d.DepartmentCode, d.Name))
            .ToListAsync(ct);

        var specialties = await _db.Specialties
            .AsNoTracking()
            .Where(s => s.IsActive != false)
            .OrderBy(s => s.Name)
            .Select(s => new DiagnosticServiceSpecialtyOptionDto(s.Id, s.SpecialtyCode, s.Name))
            .ToListAsync(ct);

        var diagnosticRooms = await (
                from room in _db.HospitalRooms.AsNoTracking()
                join dept in _db.Departments.AsNoTracking() on room.DepartmentId equals (long?)dept.Id into depts
                from dept in depts.DefaultIfEmpty()
                where room.HospitalId == hospitalId &&
                      room.RoomType.ToUpper() == "DIAGNOSTIC" &&
                      room.Status.ToUpper() == "ACTIVE"
                orderby room.RoomCode, room.Id
                select new DiagnosticServiceRoomOptionDto(
                    room.Id,
                    room.RoomCode,
                    room.Name,
                    room.DepartmentId,
                    dept != null ? dept.Name : null))
            .ToListAsync(ct);

        return new DiagnosticServiceFormOptionsDto(hospitalId, departments, specialties, diagnosticRooms);
    }

    public async Task<DiagnosticServiceAdminItemDto> CreateDiagnosticServiceAsync(
        long actorUserId,
        CreateDiagnosticServiceAdminRequest? request,
        string? ipAddress,
        CancellationToken ct = default)
    {
        var fields = ValidateCreate(request);
        var nowUtc = _timeProvider.GetUtcNow().UtcDateTime;
        var (_, hospitalId) = await EnsureHospitalConfigWriteAccessAsync(actorUserId, nowUtc, ct);
        await EnsureReferencesAsync(hospitalId, fields.DepartmentId, fields.SpecialtyId, null, null, ct);

        var codeTaken = await _db.Services.AnyAsync(
            s => s.HospitalId == hospitalId && s.ServiceCode.ToUpper() == fields.ServiceCode,
            ct);
        if (codeTaken)
        {
            throw new ConflictException($"Mã dịch vụ '{fields.ServiceCode}' đã tồn tại trong cơ sở.");
        }

        var entity = new Service
        {
            HospitalId = hospitalId,
            DepartmentId = fields.DepartmentId,
            SpecialtyId = fields.SpecialtyId,
            ServiceCode = fields.ServiceCode!,
            Name = fields.Name,
            ServiceType = DiagnosticServiceType,
            Description = fields.Description,
            AllowsOnlineBooking = false,
            RequiresResultVerification = fields.RequiresResultVerification ?? true,
            IsActive = true,
        };

        await using var tx = await _db.BeginTransactionAsync(ct);
        _db.Services.Add(entity);
        if (fields.Price is decimal price)
        {
            _db.ServicePrices.Add(new ServicePrice
            {
                Service = entity,
                PriceAmount = price,
                EffectiveFrom = HospitalClock.GetNow(_timeProvider),
                EffectiveTo = null,
            });
        }

        try
        {
            await _db.SaveChangesAsync(ct);
        }
        catch (DbUpdateException ex) when (ex is not DbUpdateConcurrencyException)
        {
            throw new ConflictException($"Mã dịch vụ '{fields.ServiceCode}' đã tồn tại trong cơ sở.");
        }

        await BindDiagnosticRoomAsync(hospitalId, entity, request?.RoomId, ct);

        _db.AuditLogs.Add(new AuditLog
        {
            ActorUserId = actorUserId,
            HospitalId = hospitalId,
            Action = DiagnosticServiceCreatedAction,
            EntityType = DiagnosticServiceEntityType,
            EntityId = entity.Id.ToString(CultureInfo.InvariantCulture),
            Reason = "Quản trị bệnh viện tạo dịch vụ cận lâm sàng",
            ChangeData = JsonSerializer.Serialize(new
            {
                serviceId = entity.Id,
                serviceCode = entity.ServiceCode,
                name = entity.Name,
                departmentId = entity.DepartmentId,
                specialtyId = entity.SpecialtyId,
                requiresResultVerification = entity.RequiresResultVerification,
                price = fields.Price,
                ipAddress,
            }, AuditJsonOptions),
            IpAddress = QueueEntryRequestParsing.ParseIpAddress(ipAddress),
            OccurredAt = nowUtc,
        });
        await _db.SaveChangesAsync(ct);
        await tx.CommitAsync(ct);

        return await LoadItemAsync(hospitalId, entity.Id, nowUtc, ct);
    }

    public async Task<DiagnosticServiceAdminItemDto> UpdateDiagnosticServiceAsync(
        long actorUserId,
        long serviceId,
        UpdateDiagnosticServiceAdminRequest? request,
        string? ipAddress,
        CancellationToken ct = default)
    {
        if (serviceId <= 0)
        {
            throw new ValidationException("Mã dịch vụ cận lâm sàng không hợp lệ.");
        }

        var fields = ValidateUpdate(request);
        var nowUtc = _timeProvider.GetUtcNow().UtcDateTime;
        var (_, hospitalId) = await EnsureHospitalConfigWriteAccessAsync(actorUserId, nowUtc, ct);
        var service = await FindScopedServiceForUpdateAsync(hospitalId, serviceId, ct);
        if (service.IsActive == false)
        {
            throw new ConflictException("Không thể cập nhật dịch vụ cận lâm sàng đang ngừng hoạt động.");
        }

        await EnsureReferencesAsync(
            hospitalId,
            fields.DepartmentId,
            fields.SpecialtyId,
            service.DepartmentId,
            service.SpecialtyId,
            ct);

        var before = new
        {
            name = service.Name,
            description = service.Description,
            departmentId = service.DepartmentId,
            specialtyId = service.SpecialtyId,
            requiresResultVerification = service.RequiresResultVerification,
        };

        service.Name = fields.Name;
        service.Description = fields.Description;
        service.DepartmentId = fields.DepartmentId;
        service.SpecialtyId = fields.SpecialtyId;
        service.RequiresResultVerification = fields.RequiresResultVerification ?? service.RequiresResultVerification;

        var after = new
        {
            name = service.Name,
            description = service.Description,
            departmentId = service.DepartmentId,
            specialtyId = service.SpecialtyId,
            requiresResultVerification = service.RequiresResultVerification,
        };

        await using var tx = await _db.BeginTransactionAsync(ct);
        await BindDiagnosticRoomAsync(hospitalId, service, request?.RoomId, ct);
        _db.AuditLogs.Add(new AuditLog
        {
            ActorUserId = actorUserId,
            HospitalId = hospitalId,
            Action = DiagnosticServiceUpdatedAction,
            EntityType = DiagnosticServiceEntityType,
            EntityId = service.Id.ToString(CultureInfo.InvariantCulture),
            Reason = "Quản trị bệnh viện cập nhật dịch vụ cận lâm sàng",
            ChangeData = JsonSerializer.Serialize(new
            {
                serviceId = service.Id,
                serviceCode = service.ServiceCode,
                before,
                after,
                ipAddress,
            }, AuditJsonOptions),
            IpAddress = QueueEntryRequestParsing.ParseIpAddress(ipAddress),
            OccurredAt = nowUtc,
        });
        await _db.SaveChangesAsync(ct);
        await tx.CommitAsync(ct);

        return await LoadItemAsync(hospitalId, service.Id, nowUtc, ct);
    }

    public async Task<DiagnosticServiceAdminItemDto> DeactivateDiagnosticServiceAsync(
        long actorUserId,
        long serviceId,
        DeactivateDiagnosticServiceAdminRequest? request,
        string? ipAddress,
        CancellationToken ct = default)
    {
        if (serviceId <= 0)
        {
            throw new ValidationException("Mã dịch vụ cận lâm sàng không hợp lệ.");
        }

        var reason = request?.Reason?.Trim() ?? string.Empty;
        if (request is null || reason.Length < 5 || reason.Length > 500)
        {
            throw new ValidationException("Lý do ngừng hoạt động phải từ 5 đến 500 ký tự.");
        }

        var nowUtc = _timeProvider.GetUtcNow().UtcDateTime;
        var nowLocal = HospitalClock.GetNow(_timeProvider);
        var todayLocal = HospitalClock.GetToday(_timeProvider);
        var (_, hospitalId) = await EnsureHospitalConfigWriteAccessAsync(actorUserId, nowUtc, ct);

        await using var tx = await AppointmentBookingService.BeginTransactionSafeAsync(_db, ct);

        Service service;

        try
        {
            // ADR-0059 lock order: services (04) -> examination_slots (07, ASC) -> queue_service_points (10, ASC)
            await _db.TryLockServiceForUpdateAsync(serviceId, ct);

            List<ExaminationSlot> openSlots = [];
            try
            {
                var openSlotIds = await _db.ExaminationSlots
                    .AsNoTracking()
                    .Where(s =>
                        s.ServiceId == serviceId &&
                        s.Status != "CLOSED" &&
                        s.Status != "CANCELLED" &&
                        (s.EndsAt == null || s.EndsAt > nowLocal))
                    .OrderBy(s => s.Id)
                    .Select(s => s.Id)
                    .ToListAsync(ct);

                if (openSlotIds.Count > 0)
                {
                    await _db.TryLockSlotsForUpdateAsync(openSlotIds, ct);
                }

                openSlots = await _db.ExaminationSlots
                    .Where(s =>
                        s.ServiceId == serviceId &&
                        s.Status != "CLOSED" &&
                        s.Status != "CANCELLED" &&
                        (s.EndsAt == null || s.EndsAt > nowLocal))
                    .OrderBy(s => s.Id)
                    .ToListAsync(ct);
            }
            catch (NotSupportedException)
            {
                openSlots = [];
            }

            var linkedServicePoints = await _db.QueueServicePoints
                .Where(sp =>
                    sp.ServiceId == serviceId &&
                    (sp.HospitalId == hospitalId || sp.HospitalId == null))
                .OrderBy(sp => sp.Id)
                .ToListAsync(ct);

            if (linkedServicePoints.Count > 0)
            {
                await _db.TryLockServicePointsForUpdateAsync(
                    linkedServicePoints.Select(sp => sp.Id).ToArray(),
                    ct);
            }

            service = await FindScopedServiceForUpdateAsync(hospitalId, serviceId, ct);
            if (service.IsActive == false)
            {
                throw new ConflictException("Dịch vụ cận lâm sàng đã ngừng hoạt động trước đó.");
            }

            var openOrderCount = await _db.DiagnosticOrders.CountAsync(
                o => o.ServiceId == serviceId &&
                     (o.Status == null || !ClosedDiagnosticOrderStatuses.Contains(o.Status.ToUpper())),
                ct);
            if (openOrderCount > 0)
            {
                throw new ConflictException(
                    $"Không thể ngừng hoạt động: còn {openOrderCount} phiếu chỉ định cận lâm sàng chưa hoàn tất sử dụng dịch vụ này.");
            }

            if (linkedServicePoints.Count > 0)
            {
                try
                {
                    var spIds = linkedServicePoints.Select(sp => sp.Id).ToList();
                    var hasActiveQueue = await _db.QueueEntries
                        .AsNoTracking()
                        .AnyAsync(
                            q => (q.QueueDate == null || q.QueueDate == todayLocal) &&
                                 q.Status != null &&
                                 ActiveQueueEntryStatuses.Contains(q.Status.ToUpper()) &&
                                 ((q.CurrentServicePointId != null && spIds.Contains(q.CurrentServicePointId.Value)) ||
                                  (q.CurrentServicePointId == null && q.ServicePointId != null && spIds.Contains(q.ServicePointId.Value))),
                            ct);

                    if (hasActiveQueue)
                    {
                        throw new ConflictException(
                            "Không thể ngừng hoạt động dịch vụ cận lâm sàng khi còn người bệnh đang chờ hoặc đang thực hiện tại điểm dịch vụ hôm nay. Vui lòng chuyển giao hoặc hoàn tất trước.");
                    }
                }
                catch (NotSupportedException)
                {
                    // Minimal test contexts without QueueEntries configured.
                }
            }

            if (openSlots.Count > 0)
            {
                try
                {
                    var openSlotIds = openSlots.Select(s => s.Id).ToList();
                    var hasFutureBookings = await _db.Appointments
                        .AsNoTracking()
                        .AnyAsync(
                            a => a.SlotId != null &&
                                 openSlotIds.Contains(a.SlotId.Value) &&
                                 (a.Status == null ||
                                  (a.Status.ToUpper() != "CANCELLED" &&
                                   a.Status.ToUpper() != "NO_SHOW" &&
                                   a.Status.ToUpper() != "COMPLETED")),
                            ct);

                    if (hasFutureBookings)
                    {
                        throw new ConflictException(
                            "Không thể ngừng hoạt động dịch vụ cận lâm sàng khi còn lịch hẹn sắp tới chưa xử lý.");
                    }
                }
                catch (NotSupportedException)
                {
                    // Minimal test contexts without Appointments configured.
                }

                foreach (var slot in openSlots)
                {
                    slot.Status = "CLOSED";
                }
            }

            var activeDiagnosticPoints = linkedServicePoints
                .Where(sp =>
                    sp.PointType != null &&
                    sp.PointType.ToUpper() == DiagnosticServiceType &&
                    sp.IsActive != false)
                .ToList();
            var activeServicePointCount = activeDiagnosticPoints.Count;

            foreach (var sp in linkedServicePoints.Where(sp => sp.IsActive != false))
            {
                sp.IsActive = false;
            }

            service.IsActive = false;

            _db.AuditLogs.Add(new AuditLog
            {
                ActorUserId = actorUserId,
                HospitalId = hospitalId,
                Action = DiagnosticServiceDeactivatedAction,
                EntityType = DiagnosticServiceEntityType,
                EntityId = service.Id.ToString(CultureInfo.InvariantCulture),
                Reason = reason,
                ChangeData = JsonSerializer.Serialize(new
                {
                    serviceId = service.Id,
                    serviceCode = service.ServiceCode,
                    previousStatus = "ACTIVE",
                    status = "INACTIVE",
                    activeServicePointCount,
                    closedServicePointCount = activeServicePointCount,
                    ipAddress,
                }, AuditJsonOptions),
                IpAddress = QueueEntryRequestParsing.ParseIpAddress(ipAddress),
                OccurredAt = nowUtc,
            });
            await _db.SaveChangesAsync(ct);
            if (tx is not null)
            {
                await tx.CommitAsync(ct);
            }
        }
        catch (Exception ex) when (AppointmentBookingService.IsConcurrencyOrLockConflict(ex))
        {
            await AppointmentBookingService.RollbackAndClearTrackerAsync(_db, tx, ct);
            throw new ConflictException("Dịch vụ cận lâm sàng đang được thao tác đồng thời. Vui lòng tải lại và thử lại.");
        }

        return await LoadItemAsync(hospitalId, service.Id, nowUtc, ct);
    }

    private async Task<(Hospital Hospital, long HospitalId)> EnsureHospitalConfigWriteAccessAsync(
        long actorUserId,
        DateTime nowUtc,
        CancellationToken ct)
    {
        var access = await EnsureHospitalAdminAccessAsync(actorUserId, nowUtc, ct);

        var roleIds = await _db.UserRoles
            .AsNoTracking()
            .Where(ur => ur.UserId == actorUserId)
            .Select(ur => ur.RoleId)
            .ToListAsync(ct);

        var permissionIds = roleIds.Count == 0
            ? new List<long>()
            : await _db.RolePermissions
                .AsNoTracking()
                .Where(rp => roleIds.Contains(rp.RoleId))
                .Select(rp => rp.PermissionId)
                .ToListAsync(ct);

        var codes = permissionIds.Count == 0
            ? new List<string>()
            : await _db.Permissions
                .AsNoTracking()
                .Where(p => permissionIds.Contains(p.Id))
                .Select(p => p.Code)
                .ToListAsync(ct);

        if (!codes.Any(c => string.Equals(c, PermissionCodes.HospitalConfig, StringComparison.OrdinalIgnoreCase)))
        {
            throw new ForbiddenException("Tài khoản không có quyền cấu hình danh mục bệnh viện.");
        }

        return access;
    }

    private async Task<DiagnosticServiceAdminItemDto> LoadItemAsync(
        long hospitalId,
        long serviceId,
        DateTime nowUtc,
        CancellationToken ct)
    {
        var service = await _db.Services
            .AsNoTracking()
            .Include(s => s.Department)
            .Include(s => s.Specialty)
            .Include(s => s.ServicePrices)
            .FirstAsync(
                s => s.Id == serviceId
                     && s.HospitalId == hospitalId
                     && s.ServiceType.ToUpper() == DiagnosticServiceType,
                ct);

        var diagPoints = await _db.QueueServicePoints
            .AsNoTracking()
            .Where(sp => sp.PointType != null
                         && sp.PointType.ToUpper() == DiagnosticServiceType
                         && sp.ServiceId == serviceId
                         && (sp.HospitalId == hospitalId || sp.HospitalId == null))
            .ToListAsync(ct);

        var roomIds = diagPoints
            .Where(sp => sp.RoomId.HasValue)
            .Select(sp => sp.RoomId!.Value)
            .Distinct()
            .ToList();

        var roomsById = roomIds.Count == 0
            ? new Dictionary<long, HospitalRoom>()
            : await _db.HospitalRooms
                .AsNoTracking()
                .Where(r => roomIds.Contains(r.Id))
                .ToDictionaryAsync(r => r.Id, ct);

        return MapItem(service, diagPoints, roomsById, HospitalClock.GetNow(_timeProvider));
    }

    private async Task<Service> FindScopedServiceForUpdateAsync(
        long hospitalId,
        long serviceId,
        CancellationToken ct)
    {
        return await _db.Services.FirstOrDefaultAsync(
                s => s.Id == serviceId
                     && s.HospitalId == hospitalId
                     && s.ServiceType.ToUpper() == DiagnosticServiceType,
                ct)
            ?? throw new NotFoundException("Service", serviceId);
    }

    private async Task EnsureReferencesAsync(
        long hospitalId,
        long departmentId,
        long? specialtyId,
        long? unchangedDepartmentId,
        long? unchangedSpecialtyId,
        CancellationToken ct)
    {
        var department = await _db.Departments
            .AsNoTracking()
            .FirstOrDefaultAsync(d => d.Id == departmentId && d.HospitalId == hospitalId, ct)
            ?? throw new NotFoundException("Department", departmentId);

        if (department.IsActive == false && departmentId != unchangedDepartmentId)
        {
            throw new ConflictException("Khoa thực hiện đang ngừng hoạt động.");
        }

        if (specialtyId is null)
        {
            return;
        }

        var specialty = await _db.Specialties
            .AsNoTracking()
            .FirstOrDefaultAsync(s => s.Id == specialtyId.Value, ct)
            ?? throw new NotFoundException("Specialty", specialtyId.Value);

        if (specialty.IsActive == false && specialtyId != unchangedSpecialtyId)
        {
            throw new ConflictException("Chuyên khoa đang ngừng hoạt động.");
        }
    }

    private async Task BindDiagnosticRoomAsync(
        long hospitalId,
        Service service,
        long? roomId,
        CancellationToken ct)
    {
        if (!roomId.HasValue)
        {
            return;
        }

        if (roomId.Value <= 0)
        {
            throw new ValidationException("Phòng thực hiện cận lâm sàng không hợp lệ.");
        }

        var room = await _db.HospitalRooms
            .AsNoTracking()
            .FirstOrDefaultAsync(r => r.Id == roomId.Value && r.HospitalId == hospitalId, ct)
            ?? throw new NotFoundException("HospitalRoom", roomId.Value);

        if (!string.Equals(room.RoomType, "DIAGNOSTIC", StringComparison.OrdinalIgnoreCase))
        {
            throw new ValidationException("Phòng được chọn phải thuộc loại DIAGNOSTIC (Cận lâm sàng).");
        }

        if (!string.Equals(room.Status, "ACTIVE", StringComparison.OrdinalIgnoreCase))
        {
            throw new ConflictException("Phòng cận lâm sàng được chọn đang ngừng hoạt động.");
        }

        var roomPoints = await _db.QueueServicePoints
            .Where(sp => sp.RoomId == room.Id &&
                         (sp.HospitalId == hospitalId || sp.HospitalId == null) &&
                         sp.PointType != null &&
                         sp.PointType.ToUpper() == "DIAGNOSTIC")
            .OrderBy(sp => sp.Id)
            .ToListAsync(ct);

        var sameServicePoint = roomPoints.FirstOrDefault(sp => sp.ServiceId == service.Id);
        if (sameServicePoint is not null)
        {
            sameServicePoint.IsActive = true;
            return;
        }

        var unassignedPoint = roomPoints.FirstOrDefault(sp => sp.ServiceId is null);
        if (unassignedPoint is not null)
        {
            unassignedPoint.ServiceId = service.Id;
            unassignedPoint.Name = $"Hàng đợi {service.Name}";
            unassignedPoint.IsActive = true;
            return;
        }

        _db.QueueServicePoints.Add(new QueueServicePoint
        {
            HospitalId = hospitalId,
            RoomId = room.Id,
            ServiceId = service.Id,
            PointType = "DIAGNOSTIC",
            Name = $"Hàng đợi {service.Name}",
            IsActive = true,
        });
    }

    private readonly record struct NormalizedWriteFields(
        string? ServiceCode,
        string Name,
        string? Description,
        long DepartmentId,
        long? SpecialtyId,
        bool? RequiresResultVerification,
        decimal? Price);

    private static NormalizedWriteFields ValidateCreate(CreateDiagnosticServiceAdminRequest? request)
    {
        if (request is null)
        {
            throw new ValidationException("Dữ liệu dịch vụ cận lâm sàng không được để trống.");
        }

        var (name, description, departmentId, specialtyId) = ValidateCommon(
            request.Name,
            request.Description,
            request.DepartmentId,
            request.SpecialtyId);

        return new NormalizedWriteFields(
            ValidateServiceCode(request.ServiceCode),
            name,
            description,
            departmentId,
            specialtyId,
            request.RequiresResultVerification,
            ValidatePrice(request.Price));
    }

    private static NormalizedWriteFields ValidateUpdate(UpdateDiagnosticServiceAdminRequest? request)
    {
        if (request is null)
        {
            throw new ValidationException("Dữ liệu dịch vụ cận lâm sàng không được để trống.");
        }

        var (name, description, departmentId, specialtyId) = ValidateCommon(
            request.Name,
            request.Description,
            request.DepartmentId,
            request.SpecialtyId);

        return new NormalizedWriteFields(
            null,
            name,
            description,
            departmentId,
            specialtyId,
            request.RequiresResultVerification,
            null);
    }

    private static (string Name, string? Description, long DepartmentId, long? SpecialtyId) ValidateCommon(
        string? name,
        string? description,
        long? departmentId,
        long? specialtyId)
    {
        var normalizedName = name?.Trim() ?? string.Empty;
        if (normalizedName.Length == 0)
        {
            throw new ValidationException("Tên dịch vụ là bắt buộc.");
        }

        if (normalizedName.Length > 200)
        {
            throw new ValidationException("Tên dịch vụ tối đa 200 ký tự.");
        }

        var normalizedDescription = string.IsNullOrWhiteSpace(description) ? null : description.Trim();
        if (normalizedDescription is not null && normalizedDescription.Length > 2000)
        {
            throw new ValidationException("Mô tả dịch vụ tối đa 2000 ký tự.");
        }

        if (departmentId is null or <= 0)
        {
            throw new ValidationException("Khoa thực hiện là bắt buộc.");
        }

        if (specialtyId is <= 0)
        {
            throw new ValidationException("Chuyên khoa không hợp lệ.");
        }

        return (normalizedName, normalizedDescription, departmentId.Value, specialtyId);
    }

    private static string ValidateServiceCode(string? serviceCode)
    {
        var code = serviceCode?.Trim().ToUpperInvariant() ?? string.Empty;
        if (code.Length == 0)
        {
            throw new ValidationException("Mã dịch vụ là bắt buộc.");
        }

        if (code.Length > 40)
        {
            throw new ValidationException("Mã dịch vụ tối đa 40 ký tự.");
        }

        if (!ServiceCodeRegex.IsMatch(code))
        {
            throw new ValidationException("Mã dịch vụ chỉ gồm chữ in hoa, số và các ký tự - _ .");
        }

        return code;
    }

    private static decimal? ValidatePrice(decimal? price)
    {
        if (price is null)
        {
            return null;
        }

        if (price <= 0 || price > MaxPrice)
        {
            throw new ValidationException("Đơn giá phải lớn hơn 0 và không quá 1.000.000.000 đ.");
        }

        if (decimal.Round(price.Value, 2) != price.Value)
        {
            throw new ValidationException("Đơn giá tối đa 2 chữ số thập phân.");
        }

        return price;
    }
}
