using System.Globalization;
using System.Net;
using System.Text.Json;
using MedFlow.Application.DTOs.Scan;
using MedFlow.Application.Interfaces.Persistence;
using MedFlow.Application.Interfaces.Services;
using MedFlow.Application.Services.Payments;
using MedFlow.Domain.Constants;
using MedFlow.Domain.Entities;
using MedFlow.Domain.Exceptions;
using Microsoft.EntityFrameworkCore;

namespace MedFlow.Application.Services.Scan;

/// <summary>
/// Resolve mã quét (PR-1: chỉ <c>RS-</c> của phiếu hẹn trả kết quả CLS). Lớp 2 của authz:
/// role RECEPTION/DIAGNOSTIC_STAFF + permission VISIT_RETURN_SCHEDULE + cùng hospital_id.
/// Mọi lần quét (kể cả 403/404) ghi đúng một dòng audit <c>SCAN_CODE_RESOLVED</c>.
/// </summary>
public sealed class ScanResolveService : IScanResolveService
{
    public const string ResolvedAction = "SCAN_CODE_RESOLVED";
    public const string ScanCodeEntityType = "SCAN_CODE";
    public const string OutcomeOk = "OK";
    public const string OutcomeForbidden = "FORBIDDEN";
    public const string OutcomeNotFound = "NOT_FOUND";

    public const string NotFoundMessage =
        "Không tìm thấy mã quét hoặc mã không thuộc cơ sở y tế của bạn.";

    public const string ProcessedMessage =
        "Phiếu hẹn đã được xử lý trước đó hoặc lượt khám đã kết thúc.";

    public const string ExpiredMessage =
        "Phiếu hẹn đã hết hiệu lực vì lượt khám quá hạn chưa hoàn tất.";

    public const string RevokedMessage = "Mã quét đã bị thu hồi.";

    private static readonly JsonSerializerOptions AuditJsonOptions = new()
    {
        PropertyNamingPolicy = JsonNamingPolicy.CamelCase,
    };

    private readonly IApplicationDbContext _db;
    private readonly TimeProvider _timeProvider;

    public ScanResolveService(IApplicationDbContext db, TimeProvider? timeProvider = null)
    {
        _db = db;
        _timeProvider = timeProvider ?? TimeProvider.System;
    }

    public async Task<ScanResolveResponseDto> ResolveAsync(
        long actorUserId,
        string? rawCode,
        string? ipAddress = null,
        CancellationToken ct = default)
    {
        if (!ScanCodeFormat.TryParse(rawCode, out var prefix, out var code))
        {
            throw new ValidationException(
                "Mã quét không hợp lệ. Vui lòng quét mã trên phiếu hẹn (dạng RS-XXXXXXXXXX).");
        }

        if (prefix != ScanCodePrefixes.ReturnSchedule)
        {
            throw new ValidationException(
                "Mã quét chưa được hỗ trợ ở bước này. Vui lòng quét phiếu hẹn trả kết quả (RS-XXXXXXXXXX).");
        }

        var nowUtc = _timeProvider.GetUtcNow().UtcDateTime;

        long hospitalId;
        try
        {
            hospitalId = await EnsureAccessAsync(actorUserId, ct);
        }
        catch (ForbiddenException)
        {
            await WriteAuditAsync(
                actorUserId,
                hospitalId: null,
                OutcomeForbidden,
                state: null,
                entityId: null,
                maskedCode: null,
                nowUtc,
                ipAddress,
                ct);
            throw;
        }

        var scanCode = await _db.ScanCodes
            .AsNoTracking()
            .FirstOrDefaultAsync(s => s.Code == code, ct);

        if (scanCode is null || scanCode.TargetType != ScanCodeTargetTypes.ReturnSchedule)
        {
            await WriteNotFoundAuditAsync(actorUserId, hospitalId, code, nowUtc, ipAddress, ct);
            throw new NotFoundException(NotFoundMessage);
        }

        var schedule = await _db.VisitReturnSchedules
            .AsNoTracking()
            .FirstOrDefaultAsync(s => s.Id == scanCode.TargetId, ct);

        if (schedule is null || schedule.HospitalId != hospitalId)
        {
            await WriteNotFoundAuditAsync(actorUserId, hospitalId, code, nowUtc, ipAddress, ct);
            throw new NotFoundException(NotFoundMessage);
        }

        if (scanCode.RevokedAt.HasValue)
        {
            await WriteAuditAsync(
                actorUserId,
                hospitalId,
                OutcomeOk,
                ScanResolveStates.Revoked,
                scanCode.Id.ToString(CultureInfo.InvariantCulture),
                maskedCode: null,
                nowUtc,
                ipAddress,
                ct);

            return new ScanResolveResponseDto(
                Type: ScanCodeTargetTypes.ReturnSchedule,
                Code: scanCode.Code,
                State: ScanResolveStates.Revoked,
                StateMessage: RevokedMessage,
                Target: null,
                AllowedActions: ScanResolveStateMapper.AllowedActions(ScanResolveStates.Revoked));
        }

        var visit = await _db.Visits
            .AsNoTracking()
            .FirstOrDefaultAsync(v => v.Id == schedule.VisitId, ct);

        if (visit is null)
        {
            await WriteNotFoundAuditAsync(actorUserId, hospitalId, code, nowUtc, ipAddress, ct);
            throw new NotFoundException(NotFoundMessage);
        }

        Patient? patient = null;
        if (visit.PatientId is long patientId)
        {
            patient = await _db.Patients
                .AsNoTracking()
                .FirstOrDefaultAsync(p => p.Id == patientId, ct);
        }

        var state = ScanResolveStateMapper.Map(schedule, visit);

        await WriteAuditAsync(
            actorUserId,
            hospitalId,
            OutcomeOk,
            state,
            scanCode.Id.ToString(CultureInfo.InvariantCulture),
            maskedCode: null,
            nowUtc,
            ipAddress,
            ct);

        return new ScanResolveResponseDto(
            Type: ScanCodeTargetTypes.ReturnSchedule,
            Code: scanCode.Code,
            State: state,
            StateMessage: ResolveStateMessage(state),
            Target: new ScanResolveTargetDto(
                ScheduleCode: schedule.ScheduleCode,
                VisitCode: visit.VisitCode,
                PatientCode: patient?.PatientCode,
                PatientName: patient?.FullName,
                Status: schedule.Status,
                StatusLabel: VisitReturnScheduleStatuses.GetLabel(schedule.Status),
                ScheduledReturnAt: schedule.ScheduledReturnAt,
                ExpectedResultAt: schedule.ExpectedResultAt),
            AllowedActions: ScanResolveStateMapper.AllowedActions(state));
    }

    private static string? ResolveStateMessage(string state) => state switch
    {
        ScanResolveStates.Processed => ProcessedMessage,
        ScanResolveStates.Expired => ExpiredMessage,
        ScanResolveStates.Revoked => RevokedMessage,
        _ => null,
    };

    private async Task<long> EnsureAccessAsync(long actorUserId, CancellationToken ct)
    {
        await VisitPaymentAccess.RequireActiveUserAsync(_db, actorUserId, _timeProvider, ct);
        var (roleIds, roleCodes) = await VisitPaymentAccess.LoadActorRolesAsync(_db, actorUserId, ct);

        var isReception = roleCodes.Contains(RoleNames.Reception);
        var isDiagnosticStaff = roleCodes.Contains(RoleNames.DiagnosticStaff);
        if (!isReception && !isDiagnosticStaff)
        {
            throw new ForbiddenException(
                "Chỉ nhân viên Quầy Tiếp Đón hoặc Cận lâm sàng được quét mã phiếu hẹn.");
        }

        var permissionCodes = await VisitPaymentAccess.LoadRolePermissionCodesAsync(_db, roleIds, ct);
        if (!permissionCodes.Contains(PermissionCodes.VisitReturnSchedule))
        {
            throw new ForbiddenException(
                "[VISIT_RETURN_SCHEDULE_REQUIRED] Tài khoản chưa được cấp quyền điều phối phiếu hẹn trả kết quả (VISIT_RETURN_SCHEDULE).");
        }

        var staff = await _db.Staff
            .AsNoTracking()
            .FirstOrDefaultAsync(s => s.UserId == actorUserId, ct)
            ?? throw new ForbiddenException("Tài khoản nhân viên chưa được gán hồ sơ nhân sự.");

        if (!string.Equals(staff.Status, "ACTIVE", StringComparison.OrdinalIgnoreCase) ||
            !staff.HospitalId.HasValue ||
            staff.HospitalId.Value <= 0)
        {
            throw new ForbiddenException("Hồ sơ nhân sự chưa hoạt động hoặc chưa được gán cơ sở y tế.");
        }

        var hospital = await _db.Hospitals
            .AsNoTracking()
            .FirstOrDefaultAsync(h => h.Id == staff.HospitalId.Value, ct)
            ?? throw new NotFoundException("Hospital", staff.HospitalId.Value);

        if (hospital.IsActive == false)
        {
            throw new ForbiddenException("Cơ sở y tế của nhân sự hiện đang ngừng hoạt động.");
        }

        return hospital.Id;
    }

    private Task WriteNotFoundAuditAsync(
        long actorUserId,
        long hospitalId,
        string code,
        DateTime nowUtc,
        string? ipAddress,
        CancellationToken ct)
        => WriteAuditAsync(
            actorUserId,
            hospitalId,
            OutcomeNotFound,
            state: null,
            entityId: null,
            maskedCode: ScanCodeFormat.Mask(code),
            nowUtc,
            ipAddress,
            ct);

    private async Task WriteAuditAsync(
        long? actorUserId,
        long? hospitalId,
        string outcome,
        string? state,
        string? entityId,
        string? maskedCode,
        DateTime nowUtc,
        string? ipAddress,
        CancellationToken ct)
    {
        object changeData = maskedCode is null
            ? new
            {
                targetType = ScanCodeTargetTypes.ReturnSchedule,
                state,
                outcome,
            }
            : new
            {
                targetType = ScanCodeTargetTypes.ReturnSchedule,
                state,
                outcome,
                code = maskedCode,
            };

        _db.AuditLogs.Add(new AuditLog
        {
            ActorUserId = actorUserId,
            HospitalId = hospitalId,
            Action = ResolvedAction,
            EntityType = ScanCodeEntityType,
            EntityId = entityId,
            ChangeData = JsonSerializer.Serialize(changeData, AuditJsonOptions),
            IpAddress = IPAddress.TryParse(ipAddress, out var ip) ? ip : null,
            OccurredAt = DateTime.SpecifyKind(nowUtc, DateTimeKind.Utc),
        });

        await _db.SaveChangesAsync(ct);
    }
}
