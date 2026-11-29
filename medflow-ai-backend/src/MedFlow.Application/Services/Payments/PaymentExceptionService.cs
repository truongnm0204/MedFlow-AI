using System.Globalization;
using System.Text.Json;
using MedFlow.Application.Common.Time;
using MedFlow.Application.DTOs.Payments;
using MedFlow.Application.Interfaces.Persistence;
using MedFlow.Application.Interfaces.Services;
using MedFlow.Domain.Constants;
using MedFlow.Domain.Entities;
using MedFlow.Domain.Exceptions;
using Microsoft.EntityFrameworkCore;

namespace MedFlow.Application.Services.Payments;

/// <summary>
/// Payment exception handling (#872). Owner D5: Hospital Admin resolves financial exceptions;
/// every resolution persists reason + amount + method + receipt code; the source payment and
/// payment_allocations rows are never deleted or mutated.
/// </summary>
public sealed class PaymentExceptionService : IPaymentExceptionService
{
    public const string ForbiddenMessage = "Bạn không có quyền xử lý ngoại lệ thanh toán.";
    public const string MissingPermissionMessage =
        "[PAYMENT_EXCEPTION_RESOLVE_REQUIRED] Tài khoản chưa được cấp quyền xử lý ngoại lệ thanh toán (PAYMENT_EXCEPTION_RESOLVE).";
    public const string MissingCheckoutPermissionMessage =
        "[VISIT_ADMIN_CHECKOUT_REQUIRED] Tài khoản chưa được cấp quyền check-out hành chính (VISIT_ADMIN_CHECKOUT) để chuyển khoản nợ sang ngoại lệ thanh toán.";
    public const string StaffMissingHospitalMessage = "Tài khoản nhân sự chưa được gán cơ sở y tế.";
    public const string InactiveStaffMessage = "Hồ sơ nhân sự của người dùng hiện không ở trạng thái hoạt động.";
    public const string InactiveHospitalMessage = "Cơ sở y tế của nhân sự hiện đang ngừng hoạt động.";
    public const string NotFoundMessage = "Không tìm thấy ngoại lệ thanh toán.";
    public const string ReasonRequiredMessage = "Vui lòng nhập lý do (1–500 ký tự) khi mở ngoại lệ thanh toán.";
    public const string ChargeNotFoundMessage = "Không tìm thấy khoản phí của lượt khám.";
    public const string ChargeNotPayableMessage = "[EXCEPTION_CHARGE_REQUIRES_UNPAID_ACTIVE] Chỉ chuyển khoản phí đang ACTIVE và chưa thanh toán sang quy trình ngoại lệ.";
    public const string ChargeAlreadyInExceptionMessage = "[EXCEPTION_ALREADY_OPEN] Khoản phí này đã nằm trong một ngoại lệ thanh toán đang mở.";
    public const string AlreadyResolvedMessage = "Ngoại lệ thanh toán đã được xử lý trước đó.";
    public const string InvalidMethodMessage = "Cách xử lý ngoại lệ không hợp lệ.";
    public const string ReceiptRequiredMessage = "Mã chứng từ là bắt buộc (1–50 ký tự) khi xử lý ngoại lệ thanh toán.";
    public const string NoteRequiredMessage = "Ghi chú xử lý là bắt buộc (1–500 ký tự) để lưu đầy đủ lý do.";
    public const string InvalidRefundAmountMessage = "Số tiền hoàn không hợp lệ (phải lớn hơn 0 và không vượt quá số tiền ngoại lệ).";
    public const string InvalidNonRefundAmountMessage = "Ngoại lệ không hoàn tiền không được khai báo số tiền hoàn lớn hơn 0.";
    public const string ResolveRaceMessage = "Ngoại lệ thanh toán vừa được xử lý bởi thao tác khác. Vui lòng tải lại.";
    public const string ResolvedAuditAction = "PAYMENT_EXCEPTION_RESOLVED";
    public const string OpenedAuditAction = "PAYMENT_EXCEPTION_OPENED";
    public const string EntityType = "PAYMENT_EXCEPTION";

    private const int MaxReasonLength = 500;
    private const int MaxNoteLength = 500;
    private const int MaxReceiptCodeLength = 50;

    private static readonly JsonSerializerOptions JsonOptions = new()
    {
        PropertyNamingPolicy = JsonNamingPolicy.CamelCase,
    };

    private readonly IApplicationDbContext _db;
    private readonly TimeProvider _timeProvider;

    public PaymentExceptionService(IApplicationDbContext db, TimeProvider? timeProvider = null)
    {
        _db = db;
        _timeProvider = timeProvider ?? TimeProvider.System;
    }

    public async Task<PaymentExceptionListResponseDto> ListAsync(
        long actorUserId,
        string? status,
        long? visitId,
        int? page,
        int? pageSize,
        CancellationToken ct = default)
    {
        var actor = await RequireActorAsync(actorUserId, ExceptionActorOperation.Resolve, ct);
        var normalizedStatus = NormalizeStatusFilter(status);

        var pageNo = page is > 0 ? page.Value : 1;
        var size = pageSize is > 0 ? Math.Min(pageSize.Value, 100) : 20;

        var query = _db.PaymentExceptions.AsNoTracking();
        if (!actor.IsSystemAdmin)
            query = query.Where(e => e.HospitalId == actor.HospitalId);
        if (normalizedStatus is not null)
            query = query.Where(e => e.Status == normalizedStatus);
        if (visitId is > 0)
            query = query.Where(e => e.VisitId == visitId);

        var total = await query.CountAsync(ct);
        var rows = await query
            .OrderByDescending(e => e.OpenedAt)
            .ThenByDescending(e => e.Id)
            .Skip((pageNo - 1) * size)
            .Take(size)
            .ToListAsync(ct);

        return new PaymentExceptionListResponseDto(
            pageNo,
            size,
            total,
            await MapAsync(rows, ct));
    }

    public async Task<PaymentExceptionDto> GetAsync(
        long actorUserId,
        string idOrCode,
        CancellationToken ct = default)
    {
        var actor = await RequireActorAsync(actorUserId, ExceptionActorOperation.Resolve, ct);
        var entity = await FindAsync(idOrCode, ct);
        EnsureScope(actor, entity);
        return (await MapAsync([entity], ct))[0];
    }

    public async Task<PaymentExceptionDto> CreateFromChargeAsync(
        long actorUserId,
        CreatePaymentExceptionFromChargeRequestDto? request,
        string? ipAddress = null,
        CancellationToken ct = default)
    {
        var actor = await RequireActorAsync(actorUserId, ExceptionActorOperation.Create, ct);

        if (request is null || request.VisitChargeId is not > 0)
            throw new ValidationException(ChargeNotFoundMessage);

        var reason = NormalizeRequiredText(request.Reason, MaxReasonLength, ReasonRequiredMessage);

        var parsed = VisitPaymentAccess.ParseVisitIdentifier(request.VisitIdOrCode);
        var visit = await VisitPaymentAccess.FindVisitAsync(_db, parsed, ct)
            ?? throw new NotFoundException(VisitPaymentAccess.VisitNotFoundMessage);

        var hospitalIds = await VisitHospitalResolver.CollectAsync(_db, visit, ct);
        if (hospitalIds.Count == 0)
            throw new NotFoundException(VisitPaymentAccess.VisitNotFoundMessage);
        if (hospitalIds.Count > 1)
            throw new ConflictException(VisitPaymentAccess.HospitalConflictMessage);

        var hospitalId = hospitalIds.First();
        if (!actor.IsSystemAdmin && actor.HospitalId != hospitalId)
            throw new ForbiddenException(ForbiddenMessage);

        var chargeId = request.VisitChargeId.Value;
        await using var tx = await _db.BeginTransactionAsync(ct);

        if (!await _db.TryLockVisitForUpdateAsync(visit.Id, ct))
            throw new NotFoundException(VisitPaymentAccess.VisitNotFoundMessage);
        if (!await _db.TryLockVisitChargeForUpdateAsync(chargeId, ct))
            throw new NotFoundException(ChargeNotFoundMessage);

        var charge = await _db.VisitCharges
            .FirstOrDefaultAsync(c => c.Id == chargeId && c.VisitId == visit.Id, ct)
            ?? throw new NotFoundException(ChargeNotFoundMessage);

        var assessment = await VisitChargeAssessor.AssessAsync(_db, _timeProvider, visit, ct);
        var line = assessment.Lines.FirstOrDefault(l => l.ChargeId == chargeId)
            ?? throw new NotFoundException(ChargeNotFoundMessage);

        if (!string.Equals(line.ChargeStatus, VisitChargeStatuses.Active, StringComparison.OrdinalIgnoreCase) ||
            line.LineSettlementStatus != VisitChargesService.SettlementUnpaid ||
            line.UnitPrice is not > 0m)
        {
            throw new ConflictException(ChargeNotPayableMessage);
        }

        var existing = await _db.PaymentExceptions.AsNoTracking()
            .FirstOrDefaultAsync(e => e.VisitChargeId == chargeId
                && e.Status == PaymentExceptionStatuses.Open, ct);
        if (existing is not null)
            throw new ConflictException(ChargeAlreadyInExceptionMessage);

        var nowLocal = HospitalClock.GetNow(_timeProvider);
        var nowUtc = _timeProvider.GetUtcNow().UtcDateTime;

        var exception = PaymentException.CreateManualDebtTransfer(
            hospitalId,
            visit.Id,
            charge.Id,
            charge.UnitPrice ?? line.UnitPrice.Value,
            reason,
            actorUserId,
            nowLocal);

        _db.PaymentExceptions.Add(exception);
        _db.AuditLogs.Add(new AuditLog
        {
            ActorUserId = actorUserId,
            HospitalId = hospitalId,
            Action = OpenedAuditAction,
            EntityType = EntityType,
            EntityId = exception.ExceptionCode,
            Reason = reason,
            ChangeData = JsonSerializer.Serialize(new
            {
                exceptionCode = exception.ExceptionCode,
                category = exception.Category,
                status = exception.Status,
                amount = exception.Amount,
                visitId = visit.Id,
                visitCode = visit.VisitCode,
                visitChargeId = charge.Id,
                source = "MANUAL_DEBT_TRANSFER",
            }, JsonOptions),
            IpAddress = ParseIp(ipAddress),
            OccurredAt = nowUtc,
        });

        await _db.SaveChangesAsync(ct);
        await tx.CommitAsync(ct);

        return (await MapAsync([exception], ct))[0];
    }

    public async Task<PaymentExceptionDto> ResolveAsync(
        long actorUserId,
        string idOrCode,
        ResolvePaymentExceptionRequestDto? request,
        string? ipAddress = null,
        CancellationToken ct = default)
    {
        var actor = await RequireActorAsync(actorUserId, ExceptionActorOperation.Resolve, ct);
        if (request is null)
            throw new ValidationException(InvalidMethodMessage);

        var entity = await FindAsync(idOrCode, ct);
        EnsureScope(actor, entity);

        if (!string.Equals(entity.Status, PaymentExceptionStatuses.Open, StringComparison.OrdinalIgnoreCase))
            throw new ConflictException(AlreadyResolvedMessage);

        var method = NormalizeMethod(request.Method);
        var receiptCode = NormalizeRequiredText(
            request.ReceiptCode,
            MaxReceiptCodeLength,
            ReceiptRequiredMessage);
        var note = NormalizeRequiredText(request.Note, MaxNoteLength, NoteRequiredMessage);

        var isRefund = PaymentExceptionResolutionMethods.RefundMethods
            .Contains(method, StringComparer.OrdinalIgnoreCase);

        decimal? refundAmount;
        if (isRefund)
        {
            if (request.RefundAmount is not decimal amount || amount <= 0m || amount > entity.Amount)
                throw new ValidationException(InvalidRefundAmountMessage);
            refundAmount = amount;
        }
        else
        {
            if (request.RefundAmount is > 0m)
                throw new ValidationException(InvalidNonRefundAmountMessage);
            refundAmount = request.RefundAmount is null ? null : 0m;
        }

        var nowLocal = HospitalClock.GetNow(_timeProvider);
        var nowUtc = _timeProvider.GetUtcNow().UtcDateTime;
        var refundedAt = refundAmount is > 0m ? nowLocal : (DateTime?)null;

        var updated = await _db.PaymentExceptions
            .Where(e => e.Id == entity.Id && e.Status == PaymentExceptionStatuses.Open)
            .ExecuteUpdateAsync(setters => setters
                .SetProperty(e => e.Status, PaymentExceptionStatuses.Resolved)
                .SetProperty(e => e.ResolvedAt, nowLocal)
                .SetProperty(e => e.ResolvedByUserId, actorUserId)
                .SetProperty(e => e.ResolutionMethod, method)
                .SetProperty(e => e.RefundAmount, refundAmount)
                .SetProperty(e => e.RefundReceiptCode, receiptCode)
                .SetProperty(e => e.RefundedAt, refundedAt)
                .SetProperty(e => e.ResolutionNote, note)
                .SetProperty(e => e.UpdatedAt, nowLocal), ct);

        if (updated == 0)
            throw new ConflictException(ResolveRaceMessage);

        _db.AuditLogs.Add(new AuditLog
        {
            ActorUserId = actorUserId,
            HospitalId = entity.HospitalId,
            Action = ResolvedAuditAction,
            EntityType = EntityType,
            EntityId = entity.ExceptionCode,
            Reason = note,
            ChangeData = JsonSerializer.Serialize(new
            {
                exceptionCode = entity.ExceptionCode,
                category = entity.Category,
                previousStatus = PaymentExceptionStatuses.Open,
                targetStatus = PaymentExceptionStatuses.Resolved,
                amount = entity.Amount,
                refundAmount,
                refundMethod = method,
                refundReceiptCode = receiptCode,
                refundedAt,
                resolutionNote = note,
                paymentId = entity.PaymentId,
                visitId = entity.VisitId,
                visitChargeId = entity.VisitChargeId,
            }, JsonOptions),
            IpAddress = ParseIp(ipAddress),
            OccurredAt = nowUtc,
        });
        await _db.SaveChangesAsync(ct);

        var refreshed = await FindAsync(entity.Id.ToString(CultureInfo.InvariantCulture), ct);
        return (await MapAsync([refreshed], ct))[0];
    }

    private async Task<PaymentException> FindAsync(string idOrCode, CancellationToken ct)
    {
        if (string.IsNullOrWhiteSpace(idOrCode))
            throw new ValidationException(NotFoundMessage);

        var trimmed = idOrCode.Trim();
        if (trimmed.StartsWith('#'))
            trimmed = trimmed[1..].Trim();

        if (long.TryParse(trimmed, NumberStyles.Integer, CultureInfo.InvariantCulture, out var id) && id > 0)
        {
            return await _db.PaymentExceptions.AsNoTracking().FirstOrDefaultAsync(e => e.Id == id, ct)
                ?? throw new NotFoundException(NotFoundMessage);
        }

        var code = trimmed.ToUpperInvariant();
        return await _db.PaymentExceptions.AsNoTracking()
            .FirstOrDefaultAsync(e => e.ExceptionCode == code, ct)
            ?? throw new NotFoundException(NotFoundMessage);
    }

    private static string? NormalizeStatusFilter(string? status)
    {
        if (string.IsNullOrWhiteSpace(status))
            return PaymentExceptionStatuses.Open;

        var normalized = status.Trim().ToUpperInvariant();
        if (normalized is "ALL")
            return null;
        if (normalized is not (PaymentExceptionStatuses.Open or PaymentExceptionStatuses.Resolved))
            throw new ValidationException("Trạng thái ngoại lệ không hợp lệ (OPEN, RESOLVED, ALL).");
        return normalized;
    }

    private static string NormalizeMethod(string? method)
    {
        if (string.IsNullOrWhiteSpace(method))
            throw new ValidationException(InvalidMethodMessage);

        var normalized = method.Trim().ToUpperInvariant();
        if (!PaymentExceptionResolutionMethods.All.Contains(normalized, StringComparer.OrdinalIgnoreCase))
            throw new ValidationException(InvalidMethodMessage);

        return normalized;
    }

    private static string NormalizeRequiredText(string? value, int maxLength, string message)
    {
        if (string.IsNullOrWhiteSpace(value))
            throw new ValidationException(message);

        var trimmed = value.Trim();
        if (trimmed.Length > maxLength)
            throw new ValidationException(message);

        return trimmed;
    }

    private static System.Net.IPAddress? ParseIp(string? ipAddress)
    {
        if (string.IsNullOrWhiteSpace(ipAddress))
            return null;
        return System.Net.IPAddress.TryParse(ipAddress.Trim(), out var parsed) ? parsed : null;
    }

    private async Task<ExceptionActor> RequireActorAsync(
        long actorUserId,
        ExceptionActorOperation operation,
        CancellationToken ct)
    {
        await VisitPaymentAccess.RequireActiveUserAsync(_db, actorUserId, _timeProvider, ct);
        var (roleIds, roleCodes) = await VisitPaymentAccess.LoadActorRolesAsync(_db, actorUserId, ct);

        var isSystemAdmin = roleCodes.Contains(RoleNames.SystemAdmin);
        var isHospitalAdmin = roleCodes.Contains(RoleNames.HospitalAdmin);
        var isReception = roleCodes.Contains(RoleNames.Reception);

        // Owner #876: RECEPTION may only MOVE DEBT into the exception process during check-out.
        // Listing, viewing and resolving stay Hospital Admin / System Admin only.
        var allowedByRole = operation == ExceptionActorOperation.Create
            ? isSystemAdmin || isHospitalAdmin || isReception
            : isSystemAdmin || isHospitalAdmin;

        if (!allowedByRole)
            throw new ForbiddenException(ForbiddenMessage);

        if (!isSystemAdmin)
        {
            var permissions = await VisitPaymentAccess.LoadRolePermissionCodesAsync(_db, roleIds, ct);
            if (operation == ExceptionActorOperation.Create && isReception)
            {
                if (!permissions.Contains(PermissionCodes.VisitAdminCheckout))
                    throw new ForbiddenException(MissingCheckoutPermissionMessage);
            }
            else if (!permissions.Contains(PermissionCodes.PaymentExceptionResolve))
            {
                throw new ForbiddenException(MissingPermissionMessage);
            }
        }

        var staff = await _db.Staff.AsNoTracking()
            .FirstOrDefaultAsync(s => s.UserId == actorUserId, ct);

        if (staff is not null &&
            !string.Equals(staff.Status?.Trim(), "ACTIVE", StringComparison.OrdinalIgnoreCase))
        {
            throw new ForbiddenException(InactiveStaffMessage);
        }

        long? hospitalId = staff?.HospitalId;
        if (!isSystemAdmin)
        {
            if (hospitalId is null)
                throw new ForbiddenException(StaffMissingHospitalMessage);

            var hospital = await _db.Hospitals.AsNoTracking()
                .FirstOrDefaultAsync(h => h.Id == hospitalId.Value, ct);
            if (hospital is null || hospital.IsActive == false)
                throw new ForbiddenException(InactiveHospitalMessage);
        }

        return new ExceptionActor(isSystemAdmin, hospitalId);
    }

    private static void EnsureScope(ExceptionActor actor, PaymentException entity)
    {
        if (actor.IsSystemAdmin)
            return;

        if (entity.HospitalId is null || entity.HospitalId != actor.HospitalId)
            throw new NotFoundException(NotFoundMessage);
    }

    private async Task<IReadOnlyList<PaymentExceptionDto>> MapAsync(
        IReadOnlyList<PaymentException> rows,
        CancellationToken ct)
    {
        if (rows.Count == 0)
            return [];

        var visitIds = rows.Where(e => e.VisitId.HasValue).Select(e => e.VisitId!.Value).Distinct().ToList();
        var visitCodes = visitIds.Count == 0
            ? new Dictionary<long, string?>()
            : await _db.Visits.AsNoTracking()
                .Where(v => visitIds.Contains(v.Id))
                .Select(v => new { v.Id, v.VisitCode })
                .ToDictionaryAsync(v => v.Id, v => v.VisitCode, ct);

        var paymentIds = rows.Where(e => e.PaymentId.HasValue).Select(e => e.PaymentId!.Value).Distinct().ToList();
        var paymentCodes = paymentIds.Count == 0
            ? new Dictionary<long, string?>()
            : await _db.Payments.AsNoTracking()
                .Where(p => paymentIds.Contains(p.Id))
                .Select(p => new { p.Id, p.PaymentCode })
                .ToDictionaryAsync(p => p.Id, p => p.PaymentCode, ct);

        var gatewayIds = rows.Where(e => e.PaymentGatewayEventId.HasValue)
            .Select(e => e.PaymentGatewayEventId!.Value).Distinct().ToList();
        var gateways = gatewayIds.Count == 0
            ? new Dictionary<long, (string ExternalId, string Outcome)>()
            : await _db.PaymentGatewayEvents.AsNoTracking()
                .Where(g => gatewayIds.Contains(g.Id))
                .Select(g => new { g.Id, g.ExternalId, g.Outcome })
                .ToDictionaryAsync(g => g.Id, g => (g.ExternalId, g.Outcome), ct);

        var userIds = rows
            .SelectMany(e => new[] { e.OpenedByUserId, e.ResolvedByUserId })
            .Where(id => id.HasValue)
            .Select(id => id!.Value)
            .Distinct()
            .ToList();
        var staffNames = userIds.Count == 0
            ? new Dictionary<long, string?>()
            : (await _db.Staff.AsNoTracking()
                .Where(s => s.UserId.HasValue && userIds.Contains(s.UserId.Value))
                .Select(s => new { UserId = s.UserId!.Value, s.FullName })
                .ToListAsync(ct))
                .GroupBy(s => s.UserId)
                .ToDictionary(g => g.Key, g => (string?)g.First().FullName);

        return rows.Select(e => new PaymentExceptionDto(
            e.Id,
            e.ExceptionCode,
            e.Category,
            e.Status,
            e.Amount,
            e.Currency,
            e.Reason,
            e.HospitalId,
            e.VisitId,
            e.VisitId.HasValue && visitCodes.TryGetValue(e.VisitId.Value, out var visitCode) ? visitCode : null,
            e.VisitChargeId,
            e.PaymentId,
            e.PaymentId.HasValue && paymentCodes.TryGetValue(e.PaymentId.Value, out var paymentCode) ? paymentCode : null,
            e.PaymentGatewayEventId,
            e.PaymentGatewayEventId.HasValue && gateways.TryGetValue(e.PaymentGatewayEventId.Value, out var gateway)
                ? gateway.ExternalId
                : null,
            e.PaymentGatewayEventId.HasValue && gateways.TryGetValue(e.PaymentGatewayEventId.Value, out var gatewayOutcome)
                ? gatewayOutcome.Outcome
                : null,
            e.OpenedAt,
            e.OpenedByUserId,
            e.OpenedByUserId.HasValue && staffNames.TryGetValue(e.OpenedByUserId.Value, out var openedBy)
                ? openedBy
                : null,
            e.ResolvedAt,
            e.ResolvedByUserId,
            e.ResolvedByUserId.HasValue && staffNames.TryGetValue(e.ResolvedByUserId.Value, out var resolvedBy)
                ? resolvedBy
                : null,
            e.ResolutionMethod,
            e.RefundAmount,
            e.RefundReceiptCode,
            e.RefundedAt,
            e.ResolutionNote)).ToList();
    }

    private sealed record ExceptionActor(bool IsSystemAdmin, long? HospitalId);

    private enum ExceptionActorOperation
    {
        Create,
        Resolve,
    }
}
