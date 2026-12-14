using System.Security.Cryptography;
using System.Text.Json;
using System.Text.Json.Serialization;
using MedFlow.Application.Common.Time;
using MedFlow.Application.DTOs.Diagnostic;
using MedFlow.Application.Interfaces.Persistence;
using MedFlow.Application.Interfaces.Services;
using MedFlow.Application.Services.Appointments;
using MedFlow.Application.Services.Patients;
using MedFlow.Domain.Constants;
using MedFlow.Domain.Entities;
using MedFlow.Domain.Enums;
using MedFlow.Domain.Exceptions;
using Microsoft.EntityFrameworkCore;

namespace MedFlow.Application.Services.Diagnostic;

/// <summary>
/// Upload/list/download/soft-delete of diagnostic result attachments.
///
/// Authorization is two-layer: the controller applies <c>[Authorize]</c>, while this service
/// re-checks role + hospital + assigned room (staff) or visit ownership (doctor/patient) before
/// exposing PHI. Bytes are only reachable through <see cref="DownloadAsync"/>, which audits every
/// successful open; responses never contain storage paths/URLs.
/// </summary>
public sealed class DiagnosticResultFileService : IDiagnosticResultFileService
{
    public const string FileEntityType = "DIAGNOSTIC_RESULT_FILE";
    public const string ViewedAction = "DIAGNOSTIC_RESULT_FILE_VIEWED";
    public const string UploadedAction = "DIAGNOSTIC_RESULT_FILE_UPLOADED";
    public const string DeletedAction = "DIAGNOSTIC_RESULT_FILE_DELETED";

    public static readonly TimeSpan DeleteWindow = TimeSpan.FromMinutes(30);

    private const int MaxIdentifierLength = 40;
    private const string NotFoundMessage = "Không tìm thấy tệp kết quả cận lâm sàng.";

    private static readonly JsonSerializerOptions AuditJsonOptions = new(JsonSerializerDefaults.Web)
    {
        DefaultIgnoreCondition = JsonIgnoreCondition.WhenWritingNull,
    };

    private readonly IApplicationDbContext _db;
    private readonly IDiagnosticResultFileStorage _storage;
    private readonly TimeProvider _timeProvider;

    public DiagnosticResultFileService(
        IApplicationDbContext db,
        IDiagnosticResultFileStorage storage,
        TimeProvider? timeProvider = null)
    {
        _db = db;
        _storage = storage;
        _timeProvider = timeProvider ?? TimeProvider.System;
    }

    public async Task<DiagnosticResultFileListResponseDto> UploadAsync(
        long actorUserId,
        string idOrCode,
        IReadOnlyList<DiagnosticResultFileUpload> files,
        string? ipAddress = null,
        CancellationToken ct = default)
    {
        if (files is null || files.Count == 0)
        {
            throw new ValidationException("[INVALID_FILE_TYPE] Vui lòng chọn ít nhất một tệp PDF/JPG/PNG.");
        }

        if (files.Count > DiagnosticResultFileValidator.MaxFilesPerUpload)
        {
            throw new ValidationException(
                $"[TOO_MANY_FILES] Mỗi lượt chỉ được tải lên tối đa {DiagnosticResultFileValidator.MaxFilesPerUpload} tệp.");
        }

        var actor = await LoadActorAsync(actorUserId, ct);
        var staff = await EnsureDiagnosticStaffAccessAsync(actor, ct);
        var hospitalId = staff.HospitalId!.Value;
        var nowUtc = _timeProvider.GetUtcNow().UtcDateTime;
        var nowLocal = HospitalClock.GetNow(_timeProvider);

        var order = await ResolveOrderAsync(idOrCode, ct);
        var context = await LoadOrderContextAsync(order, ct);

        if (context.HospitalId.HasValue && context.HospitalId.Value != hospitalId)
        {
            throw new ForbiddenException("Phiếu chỉ định cận lâm sàng không thuộc cơ sở y tế của bạn.");
        }

        var roomScope = await DiagnosticRoomScopeReader.LoadAsync(_db, actorUserId, nowLocal, ct);
        roomScope.EnsureAllows(
            ResolveEffectiveServicePointId(order, context.QueueEntry),
            "Phiếu chỉ định cận lâm sàng không thuộc phòng CLS được phân công của bạn.");

        await EnsureOrderAndVisitMutableForFileMutationAsync(order, context, ct);

        var resultId = await TryResolveResultIdAsync(order.Id, ct);

        var pending = new List<(DiagnosticResultFile Entity, string StorageKey)>(files.Count);
        try
        {
            foreach (var upload in files)
            {
                var entity = await ValidateAndStoreFileAsync(
                    upload,
                    hospitalId,
                    order.Id,
                    resultId,
                    actor.UserId,
                    nowLocal,
                    ct);
                pending.Add(entity);
            }

            _db.DiagnosticResultFiles.AddRange(pending.Select(item => item.Entity));
            await _db.SaveChangesAsync(ct);
        }
        catch
        {
            foreach (var item in pending)
            {
                await TryDeleteStoredFileAsync(item.StorageKey, ct);
            }

            throw;
        }

        foreach (var item in pending)
        {
            _db.AuditLogs.Add(new AuditLog
            {
                ActorUserId = actor.UserId,
                HospitalId = staff.HospitalId,
                Action = UploadedAction,
                EntityType = FileEntityType,
                EntityId = item.Entity.Id.ToString(System.Globalization.CultureInfo.InvariantCulture),
                Reason = $"Tải tệp kết quả cận lâm sàng cho phiếu #{order.Id}.",
                ChangeData = JsonSerializer.Serialize(new
                {
                    orderId = order.Id,
                    orderCode = order.OrderCode,
                    visitId = order.VisitId,
                    fileId = item.Entity.Id,
                    fileName = item.Entity.FileName,
                    mimeType = item.Entity.MimeType,
                    sizeBytes = item.Entity.SizeBytes,
                    checksumSha256 = item.Entity.ChecksumSha256,
                }, AuditJsonOptions),
                IpAddress = ParseIp(ipAddress),
                OccurredAt = nowUtc,
            });
        }

        await _db.SaveChangesAsync(ct);

        return new DiagnosticResultFileListResponseDto(
            pending.Select(item => Map(item.Entity, order.OrderCode)).ToList());
    }

    public async Task<DiagnosticResultFileListResponseDto> ListAsync(
        long actorUserId,
        string idOrCode,
        CancellationToken ct = default)
    {
        var actor = await LoadActorAsync(actorUserId, ct);
        var order = await ResolveOrderAsync(idOrCode, ct);
        var context = await LoadOrderContextAsync(order, ct);
        await EnsureOrderReadAccessAsync(actor, order, context, fileHospitalId: null, ct);

        var files = await _db.DiagnosticResultFiles.AsNoTracking()
            .Where(f => f.DiagnosticOrderId == order.Id &&
                        f.Status == DiagnosticResultFileStatuses.Active)
            .OrderByDescending(f => f.UploadedAt)
            .ThenByDescending(f => f.Id)
            .ToListAsync(ct);

        return new DiagnosticResultFileListResponseDto(
            files.Select(file => Map(file, order.OrderCode)).ToList());
    }

    public async Task<DiagnosticResultFileContentDto> DownloadAsync(
        long actorUserId,
        long fileId,
        string? ipAddress = null,
        CancellationToken ct = default)
    {
        var actor = await LoadActorAsync(actorUserId, ct);
        var file = await LoadActiveFileAsync(fileId, ct);
        var order = await ResolveOrderByIdAsync(file.DiagnosticOrderId, ct);
        var context = await LoadOrderContextAsync(order, ct);

        await EnsureOrderReadAccessAsync(actor, order, context, file.HospitalId, ct);

        if (!await _storage.ExistsAsync(file.StorageKey, ct))
        {
            throw new NotFoundException(NotFoundMessage);
        }

        _db.AuditLogs.Add(new AuditLog
        {
            ActorUserId = actor.UserId,
            HospitalId = file.HospitalId,
            Action = ViewedAction,
            EntityType = FileEntityType,
            EntityId = file.Id.ToString(System.Globalization.CultureInfo.InvariantCulture),
            Reason = $"Mở tệp kết quả cận lâm sàng #{file.Id} của phiếu #{order.Id}.",
            ChangeData = JsonSerializer.Serialize(new
            {
                orderId = order.Id,
                orderCode = order.OrderCode,
                visitId = order.VisitId,
                patientId = context.Visit?.PatientId,
                fileId = file.Id,
                fileName = file.FileName,
                mimeType = file.MimeType,
                sizeBytes = file.SizeBytes,
            }, AuditJsonOptions),
            IpAddress = ParseIp(ipAddress),
            OccurredAt = _timeProvider.GetUtcNow().UtcDateTime,
        });
        await _db.SaveChangesAsync(ct);

        var stream = await _storage.OpenReadAsync(file.StorageKey, ct);
        return new DiagnosticResultFileContentDto(stream, file.MimeType, file.FileName);
    }

    public async Task<DiagnosticResultFileDto> DeleteAsync(
        long actorUserId,
        long fileId,
        string? ipAddress = null,
        CancellationToken ct = default)
    {
        var actor = await LoadActorAsync(actorUserId, ct);
        var file = await LoadActiveFileAsync(fileId, ct);
        var nowLocal = HospitalClock.GetNow(_timeProvider);

        var isUploaderInWindow =
            file.UploadedByUserId == actor.UserId &&
            nowLocal - file.UploadedAt <= DeleteWindow;

        if (!isUploaderInWindow)
        {
            await EnsureAdminCanManageFileAsync(actor, file, ct);
        }

        var order = await ResolveOrderByIdAsync(file.DiagnosticOrderId, ct);
        var context = await LoadOrderContextAsync(order, ct);
        await EnsureOrderAndVisitMutableForFileMutationAsync(order, context, ct);

        file.Status = DiagnosticResultFileStatuses.Deleted;
        var previousStatus = DiagnosticResultFileStatuses.Active;

        _db.AuditLogs.Add(new AuditLog
        {
            ActorUserId = actor.UserId,
            HospitalId = file.HospitalId,
            Action = DeletedAction,
            EntityType = FileEntityType,
            EntityId = file.Id.ToString(System.Globalization.CultureInfo.InvariantCulture),
            Reason = $"Xoá mềm tệp kết quả cận lâm sàng #{file.Id}.",
            ChangeData = JsonSerializer.Serialize(new
            {
                orderId = file.DiagnosticOrderId,
                fileId = file.Id,
                fileName = file.FileName,
                previousStatus,
                status = DiagnosticResultFileStatuses.Deleted,
            }, AuditJsonOptions),
            IpAddress = ParseIp(ipAddress),
            OccurredAt = _timeProvider.GetUtcNow().UtcDateTime,
        });
        await _db.SaveChangesAsync(ct);

        return Map(file, null);
    }

    private async Task<(DiagnosticResultFile Entity, string StorageKey)> ValidateAndStoreFileAsync(
        DiagnosticResultFileUpload upload,
        long hospitalId,
        long orderId,
        long? resultId,
        long actorUserId,
        DateTime uploadedAt,
        CancellationToken ct)
    {
        if (!DiagnosticResultFileValidator.IsAllowedDeclaredContentType(upload.ContentType))
        {
            throw new ValidationException(
                $"[INVALID_FILE_TYPE] Tệp '{upload.FileName}' không phải định dạng PDF/JPG/PNG hợp lệ.");
        }

        if (upload.Length > DiagnosticResultFileValidator.MaxFileSizeBytes)
        {
            throw new ValidationException(
                $"[TOO_LARGE] Tệp '{upload.FileName}' vượt quá 10MB.");
        }

        await using var input = await upload.OpenReadStream(ct);
        using var buffer = new MemoryStream();
        var chunk = new byte[81920];
        long totalBytes = 0;
        while (true)
        {
            var read = await input.ReadAsync(chunk, ct);
            if (read == 0)
            {
                break;
            }

            totalBytes += read;
            if (totalBytes > DiagnosticResultFileValidator.MaxFileSizeBytes)
            {
                throw new ValidationException(
                    $"[TOO_LARGE] Tệp '{upload.FileName}' vượt quá 10MB.");
            }

            await buffer.WriteAsync(chunk.AsMemory(0, read), ct);
        }

        if (totalBytes == 0)
        {
            throw new ValidationException(
                $"[INVALID_FILE_TYPE] Tệp '{upload.FileName}' rỗng.");
        }

        var bytes = buffer.GetBuffer().AsSpan(0, (int)buffer.Length);
        var mimeType = DiagnosticResultFileValidator.DetectMimeType(bytes);
        if (mimeType is null)
        {
            throw new ValidationException(
                $"[INVALID_FILE_TYPE] Tệp '{upload.FileName}' không phải định dạng PDF/JPG/PNG hợp lệ.");
        }

        var sanitizedFileName = DiagnosticResultFileValidator.SanitizeFileName(upload.FileName, mimeType);
        var checksum = Convert.ToHexString(SHA256.HashData(bytes)).ToLowerInvariant();

        var extension = DiagnosticResultFileValidator.ExtensionFor(mimeType);
        buffer.Position = 0;
        var storageKey = await _storage.SaveAsync(hospitalId, orderId, extension, buffer, ct);

        var entity = new DiagnosticResultFile
        {
            HospitalId = hospitalId,
            DiagnosticOrderId = orderId,
            DiagnosticResultId = resultId,
            FileName = sanitizedFileName,
            MimeType = mimeType,
            SizeBytes = totalBytes,
            StorageKey = storageKey,
            ChecksumSha256 = checksum,
            UploadedByUserId = actorUserId,
            UploadedAt = uploadedAt,
            Status = DiagnosticResultFileStatuses.Active,
        };

        return (entity, storageKey);
    }

    private async Task<ActorContext> LoadActorAsync(long actorUserId, CancellationToken ct)
    {
        if (actorUserId <= 0)
        {
            throw new UnauthorizedAccessException("Thông tin định danh người dùng không hợp lệ.");
        }

        var user = await _db.Users.AsNoTracking().FirstOrDefaultAsync(u => u.Id == actorUserId, ct)
            ?? throw new NotFoundException("User", actorUserId);

        var nowUtc = _timeProvider.GetUtcNow().UtcDateTime;
        if (user.AccountStatus != AccountStatus.ACTIVE ||
            (user.LockedUntil.HasValue && user.LockedUntil.Value > nowUtc))
        {
            throw new ForbiddenException("Tài khoản người dùng hiện không ở trạng thái hoạt động hợp lệ.");
        }

        var roleCodes = await (
                from userRole in _db.UserRoles.AsNoTracking()
                join role in _db.Roles.AsNoTracking() on userRole.RoleId equals role.Id
                where userRole.UserId == actorUserId
                select role.Code)
            .ToListAsync(ct);

        var staff = await _db.Staff.AsNoTracking().FirstOrDefaultAsync(s => s.UserId == actorUserId, ct);
        var doctor = staff is null
            ? null
            : await _db.Doctors.AsNoTracking().FirstOrDefaultAsync(d => d.StaffId == staff.Id, ct);

        return new ActorContext(
            actorUserId,
            roleCodes.ToHashSet(StringComparer.OrdinalIgnoreCase),
            staff,
            doctor);
    }

    private async Task<Staff> EnsureDiagnosticStaffAccessAsync(ActorContext actor, CancellationToken ct)
    {
        if (!actor.Roles.Contains(RoleNames.DiagnosticStaff))
        {
            throw new ForbiddenException("Người dùng không có quyền thực hiện nghiệp vụ Cận lâm sàng.");
        }

        var staff = actor.Staff
            ?? throw new ForbiddenException("Tài khoản nhân viên cận lâm sàng chưa được gắn hồ sơ nhân sự.");

        if (!staff.HospitalId.HasValue)
        {
            throw new ForbiddenException("Tài khoản nhân viên cận lâm sàng chưa được gán cơ sở y tế.");
        }

        if (!string.Equals(staff.Status, "ACTIVE", StringComparison.OrdinalIgnoreCase))
        {
            throw new ForbiddenException("Hồ sơ nhân sự của nhân viên cận lâm sàng đã ngừng hoạt động.");
        }

        var hasWritePermission = await (
                from userRole in _db.UserRoles.AsNoTracking()
                join rolePermission in _db.RolePermissions.AsNoTracking() on userRole.RoleId equals rolePermission.RoleId
                join permission in _db.Permissions.AsNoTracking() on rolePermission.PermissionId equals permission.Id
                where userRole.UserId == actor.UserId &&
                      permission.Code == PermissionCodes.DiagnosticResultWrite
                select permission.Id)
            .AnyAsync(ct);

        if (!hasWritePermission)
        {
            throw new ForbiddenException("Nhân viên cận lâm sàng không có quyền tải tệp kết quả cận lâm sàng.");
        }

        return staff;
    }

    private async Task EnsureOrderReadAccessAsync(
        ActorContext actor,
        DiagnosticOrder order,
        OrderAccessContext context,
        long? fileHospitalId,
        CancellationToken ct)
    {
        var orderHospitalId = context.HospitalId;
        var effectiveHospitalId = fileHospitalId ?? orderHospitalId;

        if (actor.Roles.Contains(RoleNames.SystemAdmin))
        {
            return;
        }

        if (actor.Roles.Contains(RoleNames.HospitalAdmin))
        {
            var adminStaff = actor.Staff;
            var adminHospitalId = adminStaff?.HospitalId;
            if (!adminHospitalId.HasValue || (effectiveHospitalId.HasValue && effectiveHospitalId.Value != adminHospitalId.Value))
            {
                throw new ForbiddenException("Quản trị bệnh viện không có quyền xem tệp kết quả thuộc cơ sở khác.");
            }

            return;
        }

        if (actor.Roles.Contains(RoleNames.DiagnosticStaff))
        {
            var staff = actor.Staff
                ?? throw new ForbiddenException("Tài khoản nhân viên cận lâm sàng chưa được gắn hồ sơ nhân sự.");
            if (!staff.HospitalId.HasValue ||
                !string.Equals(staff.Status, "ACTIVE", StringComparison.OrdinalIgnoreCase) ||
                (effectiveHospitalId.HasValue && effectiveHospitalId.Value != staff.HospitalId.Value))
            {
                throw new ForbiddenException("Bạn không có quyền xem tệp kết quả cận lâm sàng của cơ sở khác.");
            }

            var nowLocal = HospitalClock.GetNow(_timeProvider);
            var roomScope = await DiagnosticRoomScopeReader.LoadAsync(_db, actor.UserId, nowLocal, ct);
            roomScope.EnsureAllows(
                ResolveEffectiveServicePointId(order, context.QueueEntry),
                "Phiếu chỉ định cận lâm sàng không thuộc phòng CLS được phân công của bạn.");
            return;
        }

        if (actor.Roles.Contains(RoleNames.Doctor))
        {
            var staff = actor.Staff;
            var doctor = actor.Doctor;
            if (staff is null || doctor is null ||
                !string.Equals(staff.Status, "ACTIVE", StringComparison.OrdinalIgnoreCase) ||
                doctor.IsActive == false)
            {
                throw new ForbiddenException("Tài khoản bác sĩ không hợp lệ hoặc đã ngừng hoạt động.");
            }

            var doctorHospitalId = doctor.HospitalId ?? staff.HospitalId;
            if (!doctorHospitalId.HasValue ||
                (effectiveHospitalId.HasValue && effectiveHospitalId.Value != doctorHospitalId.Value))
            {
                throw new ForbiddenException("Bác sĩ không có quyền xem tệp kết quả cận lâm sàng thuộc cơ sở khác.");
            }

            var isAssignedDoctor = context.Visit?.AssignedDoctorId == doctor.Id;
            var isOrderingDoctor = order.OrderingDoctorId == doctor.Id;
            if (!isAssignedDoctor && !isOrderingDoctor)
            {
                throw new ForbiddenException("Bác sĩ không phụ trách lượt khám hoặc phiếu chỉ định này.");
            }

            return;
        }

        if (actor.Roles.Contains(RoleNames.Patient))
        {
            if (context.Visit?.PatientId is not long visitPatientId)
            {
                throw new ForbiddenException("Bạn không có quyền xem tệp kết quả cận lâm sàng này.");
            }

            var self = await _db.Patients.AsNoTracking()
                .FirstOrDefaultAsync(p => p.UserId == actor.UserId, ct);
            if (self is null || !string.Equals(self.Status, "ACTIVE", StringComparison.OrdinalIgnoreCase))
            {
                throw new ForbiddenException("Hồ sơ bệnh nhân không hợp lệ hoặc đã ngừng hoạt động.");
            }

            if (self.Id == visitPatientId)
            {
                if (!await IsOrderResultPublishedForPatientAsync(order.Id, ct))
                {
                    throw new ForbiddenException("Kết quả cận lâm sàng chưa được công bố cho bệnh nhân.");
                }

                return;
            }

            var nowLocal = AppointmentBookingRules.GetVietnamNow(_timeProvider);
            var canViewRelative = await _db.PatientFamilyLinks.AsNoTracking()
                .WherePhiMemberOf(self.Id, nowLocal)
                .AnyAsync(link => link.MemberPatientId == visitPatientId, ct);
            if (!canViewRelative)
            {
                throw new ForbiddenException("Bạn không có quyền xem tệp kết quả cận lâm sàng của hồ sơ khác.");
            }

            if (!await IsOrderResultPublishedForPatientAsync(order.Id, ct))
            {
                throw new ForbiddenException("Kết quả cận lâm sàng chưa được công bố cho bệnh nhân.");
            }

            return;
        }

        throw new ForbiddenException("Người dùng không có quyền xem tệp kết quả cận lâm sàng.");
    }

    private async Task EnsureAdminCanManageFileAsync(ActorContext actor, DiagnosticResultFile file, CancellationToken ct)
    {
        if (actor.Roles.Contains(RoleNames.SystemAdmin))
        {
            return;
        }

        if (actor.Roles.Contains(RoleNames.HospitalAdmin))
        {
            var adminStaff = actor.Staff;
            if (adminStaff?.HospitalId == file.HospitalId)
            {
                return;
            }
        }

        throw new ForbiddenException(
            "Chỉ người tải lên trong 30 phút hoặc quản trị bệnh viện mới được xoá tệp kết quả này.");
    }

    private async Task<DiagnosticResultFile> LoadActiveFileAsync(long fileId, CancellationToken ct)
    {
        var file = await _db.DiagnosticResultFiles
            .FirstOrDefaultAsync(f => f.Id == fileId, ct)
            ?? throw new NotFoundException(NotFoundMessage);

        if (!string.Equals(file.Status, DiagnosticResultFileStatuses.Active, StringComparison.OrdinalIgnoreCase))
        {
            throw new NotFoundException(NotFoundMessage);
        }

        return file;
    }

    private async Task<DiagnosticOrder> ResolveOrderAsync(string idOrCode, CancellationToken ct)
    {
        var trimmed = (idOrCode ?? string.Empty).Trim();
        if (trimmed.StartsWith('#'))
        {
            trimmed = trimmed[1..].TrimStart();
        }

        if (trimmed.Length == 0 || trimmed.Length > MaxIdentifierLength)
        {
            throw new ValidationException("Mã phiếu chỉ định cận lâm sàng không hợp lệ.");
        }

        if (long.TryParse(trimmed, out var orderId) && orderId > 0)
        {
            return await ResolveOrderByIdAsync(orderId, ct);
        }

        var code = trimmed.ToUpperInvariant();
        return await _db.DiagnosticOrders
                   .AsNoTracking()
                   .FirstOrDefaultAsync(o => o.OrderCode != null && o.OrderCode.ToUpper() == code, ct)
               ?? throw new NotFoundException("DiagnosticOrder", trimmed);
    }

    private async Task<DiagnosticOrder> ResolveOrderByIdAsync(long orderId, CancellationToken ct)
        => await _db.DiagnosticOrders.AsNoTracking().FirstOrDefaultAsync(o => o.Id == orderId, ct)
           ?? throw new NotFoundException("DiagnosticOrder", orderId);

    private async Task<long?> TryResolveResultIdAsync(long orderId, CancellationToken ct)
    {
        var result = await _db.DiagnosticResults.AsNoTracking()
            .Where(r => r.DiagnosticOrderId == orderId)
            .OrderByDescending(r => r.Id)
            .FirstOrDefaultAsync(ct);
        return result?.Id;
    }

    private async Task<OrderAccessContext> LoadOrderContextAsync(DiagnosticOrder order, CancellationToken ct)
    {
        var visit = order.VisitId.HasValue
            ? await _db.Visits.AsNoTracking().FirstOrDefaultAsync(v => v.Id == order.VisitId.Value, ct)
            : null;

        var queueEntry = order.QueueEntryId.HasValue
            ? await _db.QueueEntries.AsNoTracking().FirstOrDefaultAsync(q => q.Id == order.QueueEntryId.Value, ct)
            : null;

        var service = order.ServiceId.HasValue
            ? await _db.Services.AsNoTracking().FirstOrDefaultAsync(s => s.Id == order.ServiceId.Value, ct)
            : null;

        Department? department = service?.DepartmentId is long departmentId
            ? await _db.Departments.AsNoTracking().FirstOrDefaultAsync(d => d.Id == departmentId, ct)
            : null;

        var orderingDoctor = order.OrderingDoctorId.HasValue
            ? await _db.Doctors.AsNoTracking().Include(d => d.Staff)
                .FirstOrDefaultAsync(d => d.Id == order.OrderingDoctorId.Value, ct)
            : null;

        var visitDoctor = visit?.AssignedDoctorId is long assignedDoctorId
            ? await _db.Doctors.AsNoTracking().Include(d => d.Staff)
                .FirstOrDefaultAsync(d => d.Id == assignedDoctorId, ct)
            : null;

        var servicePointId = queueEntry?.CurrentServicePointId
                             ?? queueEntry?.ServicePointId
                             ?? order.AssignedServicePointId;
        var servicePoint = servicePointId.HasValue
            ? await _db.QueueServicePoints.AsNoTracking().FirstOrDefaultAsync(sp => sp.Id == servicePointId.Value, ct)
            : null;

        var pointRoom = servicePoint?.RoomId is long pointRoomId
            ? await _db.HospitalRooms.AsNoTracking().FirstOrDefaultAsync(r => r.Id == pointRoomId, ct)
            : null;
        var visitRoom = visit?.ExaminationRoomId is long visitRoomId
            ? await _db.HospitalRooms.AsNoTracking().FirstOrDefaultAsync(r => r.Id == visitRoomId, ct)
            : null;

        var hospitalId =
            service?.HospitalId
            ?? department?.HospitalId
            ?? servicePoint?.HospitalId
            ?? pointRoom?.HospitalId
            ?? visitRoom?.HospitalId
            ?? orderingDoctor?.HospitalId
            ?? orderingDoctor?.Staff?.HospitalId
            ?? visitDoctor?.HospitalId
            ?? visitDoctor?.Staff?.HospitalId;

        return new OrderAccessContext(
            order,
            visit,
            queueEntry,
            service,
            orderingDoctor,
            visitDoctor,
            servicePoint,
            hospitalId);
    }

    private static long? ResolveEffectiveServicePointId(DiagnosticOrder order, QueueEntry? queueEntry)
        => queueEntry?.CurrentServicePointId
           ?? queueEntry?.ServicePointId
           ?? order.AssignedServicePointId;

    private async Task EnsureOrderAndVisitMutableForFileMutationAsync(
        DiagnosticOrder order,
        OrderAccessContext context,
        CancellationToken ct)
    {
        var orderStatus = AppointmentBookingRules.NormalizeStatusKey(order.Status);
        if (orderStatus == "CANCELLED")
        {
            throw new ConflictException(
                "Phiếu chỉ định cận lâm sàng đã bị hủy, không thể tải lên hoặc xóa tệp kết quả.");
        }

        var queueStatus = context.QueueEntry is not null
            ? AppointmentBookingRules.NormalizeStatusKey(context.QueueEntry.Status)
            : string.Empty;
        if (queueStatus is "CANCELLED" or "SKIPPED")
        {
            throw new ConflictException(
                "Lượt hàng đợi cận lâm sàng đã bị hủy hoặc qua lượt, không thể tải lên hoặc xóa tệp kết quả.");
        }

        if (context.Visit is not null)
        {
            var visitStatus = AppointmentBookingRules.NormalizeStatusKey(context.Visit.Status);
            if (visitStatus is "CANCELLED" or "NO_SHOW" or "COMPLETED" or "DONE")
            {
                throw new ConflictException(
                    "Lượt khám đã đóng hoặc hoàn tất, không thể tải lên hoặc xóa tệp kết quả.");
            }

            var latestRecord = await _db.MedicalRecords.AsNoTracking()
                .Where(m => m.VisitId == context.Visit.Id)
                .OrderByDescending(m => m.Id)
                .FirstOrDefaultAsync(ct);
            var mrStatus = latestRecord is not null
                ? AppointmentBookingRules.NormalizeStatusKey(latestRecord.Status)
                : string.Empty;
            if (mrStatus is "FINALIZED" or "LOCKED" or "CLOSED")
            {
                throw new ConflictException(
                    "Hồ sơ bệnh án đã khóa hoàn tất, không thể tải lên hoặc xóa tệp kết quả.");
            }
        }

        if (await IsOrderResultPublishedForPatientAsync(order.Id, ct))
        {
            throw new ConflictException(
                "Kết quả cận lâm sàng đã được xác nhận/khóa cuối, không thể tải lên thêm hoặc xóa tệp đính kèm.");
        }
    }

    private async Task<bool> IsOrderResultPublishedForPatientAsync(long orderId, CancellationToken ct)
    {
        var result = await _db.DiagnosticResults.AsNoTracking()
            .Where(r => r.DiagnosticOrderId == orderId)
            .OrderByDescending(r => r.Id)
            .FirstOrDefaultAsync(ct);

        if (result is null)
        {
            return false;
        }

        var latestVersion = await _db.DiagnosticResultVersions.AsNoTracking()
            .Where(v => v.DiagnosticResultId == result.Id)
            .OrderByDescending(v => v.VersionNo ?? 0)
            .ThenByDescending(v => v.Id)
            .FirstOrDefaultAsync(ct);

        return DiagnosticOrderLifecycleHelper.IsResultRowFinalized(result, latestVersion);
    }

    private static DiagnosticResultFileDto Map(DiagnosticResultFile file, string? orderCode)
        => DiagnosticOrderLifecycleHelper.MapResultFileDto(file, orderCode);

    private async Task TryDeleteStoredFileAsync(string storageKey, CancellationToken ct)
    {
        try
        {
            await _storage.DeleteAsync(storageKey, ct);
        }
        catch
        {
            // Best-effort cleanup; the metadata row was never committed.
        }
    }

    private static System.Net.IPAddress? ParseIp(string? ipAddress)
        => System.Net.IPAddress.TryParse(ipAddress, out var parsed) ? parsed : null;

    private sealed record ActorContext(
        long UserId,
        IReadOnlySet<string> Roles,
        Staff? Staff,
        Doctor? Doctor);

    private sealed record OrderAccessContext(
        DiagnosticOrder Order,
        Visit? Visit,
        QueueEntry? QueueEntry,
        Service? Service,
        Doctor? OrderingDoctor,
        Doctor? VisitDoctor,
        QueueServicePoint? ServicePoint,
        long? HospitalId);
}
