using MedFlow.Application.Interfaces.Persistence;
using MedFlow.Domain.Constants;
using MedFlow.Domain.Entities;
using MedFlow.Domain.Exceptions;
using Microsoft.EntityFrameworkCore;

namespace MedFlow.Application.Services.Scan;

/// <summary>
/// Get-or-create mã quét cho một bản ghi nguồn (idempotent, dùng chung cho AP/VS/DO/RS).
/// Hai request song song: bên thua unique index <c>ux_scan_codes_active_target</c> đọc lại dòng đã có;
/// vướng trùng <c>code</c> thì sinh lại tối đa <see cref="MaxAttempts"/> lần.
/// </summary>
public static class ScanCodeIssuer
{
    public const int MaxAttempts = 3;
    public const string ConflictMessage =
        "Không thể cấp mã quét do xung đột dữ liệu. Vui lòng thử lại.";

    public static async Task<ScanCode> GetOrCreateAsync(
        IApplicationDbContext db,
        IScanCodeValueGenerator generator,
        string targetType,
        long targetId,
        long hospitalId,
        long? actorUserId,
        DateTime createdAtLocal,
        CancellationToken ct = default)
    {
        ArgumentNullException.ThrowIfNull(db);
        ArgumentNullException.ThrowIfNull(generator);

        if (!ScanCodeTargetTypes.All.Contains(targetType))
        {
            throw new ArgumentOutOfRangeException(
                nameof(targetType),
                targetType,
                "Loại đích của mã quét không hợp lệ.");
        }

        if (targetId <= 0)
        {
            throw new ArgumentOutOfRangeException(nameof(targetId), targetId, "Mã bản ghi nguồn không hợp lệ.");
        }

        if (hospitalId <= 0)
        {
            throw new ArgumentOutOfRangeException(nameof(hospitalId), hospitalId, "Cơ sở y tế không hợp lệ.");
        }

        var prefix = ScanCodeTargetTypes.PrefixOf(targetType);

        for (var attempt = 1; attempt <= MaxAttempts; attempt++)
        {
            var existing = await db.ScanCodes
                .AsNoTracking()
                .FirstOrDefaultAsync(
                    s => s.TargetType == targetType && s.TargetId == targetId && s.RevokedAt == null,
                    ct);

            if (existing is not null)
            {
                return existing;
            }

            var entity = new ScanCode
            {
                Code = generator.Generate(prefix),
                TargetType = targetType,
                TargetId = targetId,
                HospitalId = hospitalId,
                CreatedAt = createdAtLocal,
                CreatedByUserId = actorUserId,
            };

            var entry = db.ScanCodes.Add(entity);
            try
            {
                await db.SaveChangesAsync(ct);
                return entity;
            }
            catch (DbUpdateException)
            {
                // Bỏ entity hỏng khỏi change tracker trước khi đọc lại/sinh mã mới.
                entry.State = EntityState.Detached;

                var concurrent = await db.ScanCodes
                    .AsNoTracking()
                    .FirstOrDefaultAsync(
                        s => s.TargetType == targetType && s.TargetId == targetId && s.RevokedAt == null,
                        ct);

                if (concurrent is not null)
                {
                    return concurrent;
                }

                if (attempt == MaxAttempts)
                {
                    throw new ConflictException(ConflictMessage);
                }
            }
        }

        throw new ConflictException(ConflictMessage);
    }
}
