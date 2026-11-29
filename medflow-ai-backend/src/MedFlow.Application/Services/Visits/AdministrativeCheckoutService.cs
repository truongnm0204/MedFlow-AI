using System.Globalization;
using System.Text.Json;
using MedFlow.Application.Common.Time;
using MedFlow.Application.DTOs.Visits;
using MedFlow.Application.Interfaces.Persistence;
using MedFlow.Application.Interfaces.Services;
using MedFlow.Application.Services.Payments;
using MedFlow.Domain.Constants;
using MedFlow.Domain.Entities;
using MedFlow.Domain.Exceptions;
using Microsoft.EntityFrameworkCore;

namespace MedFlow.Application.Services.Visits;

/// <summary>
/// Administrative check-out (#876, BR-BF04-14 / BF-04 §8 / CL-9). Owner D9: blocked while the visit
/// still owes money, EXCEPT for debt moved into an OPEN payment exception (#872). Clinical Finalize
/// is never inspected or blocked here — this class only writes the administrative lifecycle columns.
/// </summary>
public sealed class AdministrativeCheckoutService : IAdministrativeCheckoutService
{
    public const string ForbiddenMessage = "Bạn không có quyền check-out hành chính cho lượt khám này.";
    public const string MissingPermissionMessage =
        "[VISIT_ADMIN_CHECKOUT_REQUIRED] Tài khoản chưa được cấp quyền check-out hành chính (VISIT_ADMIN_CHECKOUT).";
    public const string StaffMissingHospitalMessage = "Tài khoản nhân sự chưa được gán cơ sở y tế.";
    public const string InactiveStaffMessage = "Hồ sơ nhân sự của người dùng hiện không ở trạng thái hoạt động.";
    public const string InactiveHospitalMessage = "Cơ sở y tế của nhân sự hiện đang ngừng hoạt động.";
    public const string NoteTooLongMessage = "Ghi chú check-out hành chính tối đa 500 ký tự.";
    public const string ClinicalNotCompletedMessage =
        "Chưa thể check-out hành chính khi lượt khám chưa hoàn tất chuyên môn (clinical Finalize).";
    public const string DebtUndeterminedMessage =
        "Chưa xác định được công nợ của lượt khám (có khoản phí thiếu giá hoặc dữ liệu không hợp lệ). Vui lòng xử lý khoản phí trước khi check-out.";
    public const string CheckedOutAuditAction = "VISIT_ADMINISTRATIVELY_CHECKED_OUT";
    public const string EntityType = "VISIT";
    public const string CurrencyVnd = "VND";

    private static readonly string[] CheckoutRoles =
    [
        RoleNames.Reception,
        RoleNames.HospitalAdmin,
        RoleNames.SystemAdmin,
    ];

    private static readonly JsonSerializerOptions JsonOptions = new()
    {
        PropertyNamingPolicy = JsonNamingPolicy.CamelCase,
    };

    private readonly IApplicationDbContext _db;
    private readonly TimeProvider _timeProvider;

    public AdministrativeCheckoutService(IApplicationDbContext db, TimeProvider? timeProvider = null)
    {
        _db = db;
        _timeProvider = timeProvider ?? TimeProvider.System;
    }

    public async Task<AdministrativeCheckoutStatusDto> GetStatusAsync(
        long actorUserId,
        string visitIdOrCode,
        CancellationToken ct = default)
    {
        var actor = await RequireActorAsync(actorUserId, ct);
        var visit = await FindVisitAsync(visitIdOrCode, ct);
        var hospitalId = await RequireVisitHospitalAsync(actor, visit, ct);
        return await BuildStatusAsync(visit, hospitalId, ct);
    }

    public async Task<AdministrativeCheckoutStatusDto> CheckoutAsync(
        long actorUserId,
        string visitIdOrCode,
        AdministrativeCheckoutRequestDto? request,
        string? ipAddress = null,
        CancellationToken ct = default)
    {
        var actor = await RequireActorAsync(actorUserId, ct);
        var note = NormalizeNote(request?.Note);
        var parsed = VisitPaymentAccess.ParseVisitIdentifier(visitIdOrCode);
        var preloaded = await VisitPaymentAccess.FindVisitAsync(_db, parsed, ct)
            ?? throw new NotFoundException(VisitPaymentAccess.VisitNotFoundMessage);
        var hospitalId = await RequireVisitHospitalAsync(actor, preloaded, ct);

        await using var tx = await _db.BeginTransactionAsync(ct);

        if (!await _db.TryLockVisitForUpdateAsync(preloaded.Id, ct))
            throw new NotFoundException(VisitPaymentAccess.VisitNotFoundMessage);

        var visit = await _db.Visits.FirstOrDefaultAsync(v => v.Id == preloaded.Id, ct)
            ?? throw new NotFoundException(VisitPaymentAccess.VisitNotFoundMessage);

        if (string.Equals(
                visit.AdministrativeStatus?.Trim(),
                VisitAdministrativeStatuses.CheckedOut,
                StringComparison.OrdinalIgnoreCase))
        {
            await tx.CommitAsync(ct);
            return await BuildStatusAsync(visit, hospitalId, ct);
        }

        if (!IsClinicallyCompleted(visit))
            throw new ConflictException(ClinicalNotCompletedMessage);

        var debt = await AdministrativeDebtEvaluator.EvaluateAsync(_db, _timeProvider, visit, ct);
        if (debt.IsUndetermined)
            throw new ConflictException(DebtUndeterminedMessage);
        if (debt.NetOutstandingDebt > 0m)
        {
            throw new ConflictException(
                $"Còn công nợ {debt.NetOutstandingDebt.ToString("N0", CultureInfo.GetCultureInfo("vi-VN"))} {CurrencyVnd} chưa thanh toán. "
                + "Vui lòng thu đủ hoặc chuyển khoản nợ sang quy trình ngoại lệ thanh toán (#872) trước khi check-out hành chính.");
        }

        var nowLocal = HospitalClock.GetNow(_timeProvider);
        var nowUtc = _timeProvider.GetUtcNow().UtcDateTime;

        visit.AdministrativeStatus = VisitAdministrativeStatuses.CheckedOut;
        visit.AdministrativeCheckedOutAt = nowLocal;
        visit.AdministrativeCheckedOutByUserId = actorUserId;
        visit.AdministrativeNote = note;

        _db.AuditLogs.Add(new AuditLog
        {
            ActorUserId = actorUserId,
            HospitalId = hospitalId,
            Action = CheckedOutAuditAction,
            EntityType = EntityType,
            EntityId = !string.IsNullOrWhiteSpace(visit.VisitCode)
                ? visit.VisitCode.Trim()
                : visit.Id.ToString(CultureInfo.InvariantCulture),
            Reason = string.IsNullOrWhiteSpace(note) ? "Check-out hành chính lượt khám" : note,
            ChangeData = JsonSerializer.Serialize(new
            {
                visitId = visit.Id,
                visitCode = visit.VisitCode,
                previousAdministrativeStatus = VisitAdministrativeStatuses.Pending,
                targetAdministrativeStatus = VisitAdministrativeStatuses.CheckedOut,
                checkedOutAt = nowLocal,
                uncheckedClinicalStatus = visit.Status,
                clinicalCompletedAt = visit.CompletedAt,
                totalUnpaidChargeAmount = debt.TotalUnpaidChargeAmount,
                exceptionCoveredAmount = debt.ExceptionCoveredAmount,
                netOutstandingDebt = debt.NetOutstandingDebt,
                openExceptionIds = debt.OpenExceptionIds,
                note,
            }, JsonOptions),
            IpAddress = ParseIp(ipAddress),
            OccurredAt = nowUtc,
        });

        await _db.SaveChangesAsync(ct);
        await tx.CommitAsync(ct);

        return await BuildStatusAsync(visit, hospitalId, ct);
    }

    private async Task<AdministrativeCheckoutStatusDto> BuildStatusAsync(
        Visit visit,
        long hospitalId,
        CancellationToken ct)
    {
        var debt = await AdministrativeDebtEvaluator.EvaluateAsync(_db, _timeProvider, visit, ct);
        var checkedOut = string.Equals(
            visit.AdministrativeStatus?.Trim(),
            VisitAdministrativeStatuses.CheckedOut,
            StringComparison.OrdinalIgnoreCase);
        var clinicalCompleted = IsClinicallyCompleted(visit);

        var reasons = new List<string>();
        if (!checkedOut)
        {
            if (!clinicalCompleted)
                reasons.Add(ClinicalNotCompletedMessage);
            if (debt.IsUndetermined)
                reasons.Add(DebtUndeterminedMessage);
            else if (debt.NetOutstandingDebt > 0m)
            {
                reasons.Add(
                    $"Còn công nợ {debt.NetOutstandingDebt.ToString("N0", CultureInfo.GetCultureInfo("vi-VN"))} {CurrencyVnd}; "
                    + "có thể chuyển khoản nợ sang quy trình ngoại lệ thanh toán (#872).");
            }
        }

        var checkedOutByName = visit.AdministrativeCheckedOutByUserId is long userId
            ? await _db.Staff.AsNoTracking()
                .Where(s => s.UserId == userId)
                .Select(s => s.FullName)
                .FirstOrDefaultAsync(ct)
            : null;

        return new AdministrativeCheckoutStatusDto(
            visit.Id,
            visit.VisitCode,
            visit.Status,
            clinicalCompleted,
            visit.CompletedAt,
            string.IsNullOrWhiteSpace(visit.AdministrativeStatus)
                ? VisitAdministrativeStatuses.Pending
                : visit.AdministrativeStatus!,
            visit.AdministrativeCheckedOutAt,
            visit.AdministrativeCheckedOutByUserId,
            checkedOutByName,
            visit.AdministrativeNote,
            debt.TotalUnpaidChargeAmount,
            debt.ExceptionCoveredAmount,
            debt.NetOutstandingDebt,
            CurrencyVnd,
            CanCheckOut: !checkedOut && reasons.Count == 0,
            Blocked: !checkedOut && reasons.Count > 0,
            BlockingReasons: reasons,
            OpenExceptionIds: debt.OpenExceptionIds);
    }

    private static bool IsClinicallyCompleted(Visit visit) =>
        visit.CompletedAt.HasValue ||
        string.Equals(visit.Status?.Trim(), "COMPLETED", StringComparison.OrdinalIgnoreCase) ||
        string.Equals(visit.Status?.Trim(), "DONE", StringComparison.OrdinalIgnoreCase);

    private async Task<Visit> FindVisitAsync(string visitIdOrCode, CancellationToken ct)
    {
        var parsed = VisitPaymentAccess.ParseVisitIdentifier(visitIdOrCode);
        return await VisitPaymentAccess.FindVisitAsync(_db, parsed, ct)
            ?? throw new NotFoundException(VisitPaymentAccess.VisitNotFoundMessage);
    }

    private async Task<long> RequireVisitHospitalAsync(
        CheckoutActor actor,
        Visit visit,
        CancellationToken ct)
    {
        var hospitalIds = await VisitHospitalResolver.CollectAsync(_db, visit, ct);
        if (hospitalIds.Count == 0)
            throw new NotFoundException(VisitPaymentAccess.VisitNotFoundMessage);
        if (hospitalIds.Count > 1)
            throw new ConflictException(VisitPaymentAccess.HospitalConflictMessage);

        var hospitalId = hospitalIds.First();
        if (!actor.IsSystemAdmin && actor.HospitalId != hospitalId)
            throw new ForbiddenException(ForbiddenMessage);

        return hospitalId;
    }

    private static string? NormalizeNote(string? note)
    {
        if (string.IsNullOrWhiteSpace(note))
            return null;

        var trimmed = note.Trim();
        if (trimmed.Length > 500)
            throw new ValidationException(NoteTooLongMessage);

        return trimmed;
    }

    private static System.Net.IPAddress? ParseIp(string? ipAddress)
    {
        if (string.IsNullOrWhiteSpace(ipAddress))
            return null;
        return System.Net.IPAddress.TryParse(ipAddress.Trim(), out var parsed) ? parsed : null;
    }

    private async Task<CheckoutActor> RequireActorAsync(long actorUserId, CancellationToken ct)
    {
        await VisitPaymentAccess.RequireActiveUserAsync(_db, actorUserId, _timeProvider, ct);
        var (roleIds, roleCodes) = await VisitPaymentAccess.LoadActorRolesAsync(_db, actorUserId, ct);

        var isSystemAdmin = roleCodes.Contains(RoleNames.SystemAdmin);
        if (!isSystemAdmin && !CheckoutRoles.Any(roleCodes.Contains))
            throw new ForbiddenException(ForbiddenMessage);

        if (!isSystemAdmin)
        {
            var permissions = await VisitPaymentAccess.LoadRolePermissionCodesAsync(_db, roleIds, ct);
            if (!permissions.Contains(PermissionCodes.VisitAdminCheckout))
                throw new ForbiddenException(MissingPermissionMessage);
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

        return new CheckoutActor(isSystemAdmin, hospitalId);
    }

    private sealed record CheckoutActor(bool IsSystemAdmin, long? HospitalId);
}

internal sealed record AdministrativeDebt(
    decimal TotalUnpaidChargeAmount,
    decimal ExceptionCoveredAmount,
    decimal NetOutstandingDebt,
    bool IsUndetermined,
    IReadOnlyList<long> OpenExceptionIds);

internal static class AdministrativeDebtEvaluator
{
    /// <summary>
    /// Debt = ACTIVE payable lines still UNPAID, minus OPEN exceptions bound to those same charges
    /// (#872 linkage). Refund exceptions on cancelled/paid charges do not reduce debt, and paid
    /// charges are already excluded by the assessor.
    /// </summary>
    public static async Task<AdministrativeDebt> EvaluateAsync(
        IApplicationDbContext db,
        TimeProvider timeProvider,
        Visit visit,
        CancellationToken ct)
    {
        var assessment = await VisitChargeAssessor.AssessAsync(db, timeProvider, visit, ct);
        var openExceptions = await PaymentExceptionLookup.TryLoadOpenForVisitAsync(db, visit.Id, ct);

        var unpaidLines = assessment.Lines
            .Where(l => string.Equals(l.ChargeStatus, VisitChargeStatuses.Active, StringComparison.OrdinalIgnoreCase)
                && l.Payable == true
                && l.UnitPrice is > 0m
                && l.LineSettlementStatus == VisitChargesService.SettlementUnpaid)
            .ToList();

        var undetermined = assessment.Lines.Any(l =>
            string.Equals(l.ChargeStatus, VisitChargeStatuses.Active, StringComparison.OrdinalIgnoreCase)
            && l.Payable != false
            && (l.LineSettlementStatus == VisitChargesService.SettlementUndetermined
                || l.ChargeDataStatus is VisitChargesService.ChargeDataInvalid or VisitChargesService.ChargeDataUnpriced));

        var totalUnpaid = unpaidLines.Sum(l => l.UnitPrice!.Value);

        var covered = 0m;
        var appliedExceptionIds = new HashSet<long>();
        foreach (var line in unpaidLines)
        {
            if (line.ChargeId is not long chargeId)
                continue;

            var lineCoverage = openExceptions
                .Where(e => e.VisitChargeId == chargeId)
                .Sum(e => Math.Min(e.Amount, line.UnitPrice!.Value));

            if (lineCoverage <= 0m)
                continue;

            covered += Math.Min(lineCoverage, line.UnitPrice!.Value);
            foreach (var exception in openExceptions.Where(e => e.VisitChargeId == chargeId))
                appliedExceptionIds.Add(exception.Id);
        }

        covered = Math.Min(covered, totalUnpaid);
        var net = Math.Max(0m, totalUnpaid - covered);

        return new AdministrativeDebt(
            totalUnpaid,
            covered,
            net,
            undetermined,
            appliedExceptionIds.OrderBy(id => id).ToList());
    }
}
