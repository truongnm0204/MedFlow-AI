namespace MedFlow.Domain.Constants;

/// <summary>Loại bản ghi nguồn gắn với một mã quét (cột <c>scan_codes.target_type</c>).</summary>
public static class ScanCodeTargetTypes
{
    public const string ReturnSchedule = "RETURN_SCHEDULE";
    public const string Appointment = "APPOINTMENT";
    public const string Visit = "VISIT";
    public const string DiagnosticOrder = "DIAGNOSTIC_ORDER";

    public static readonly IReadOnlySet<string> All = new HashSet<string>(StringComparer.Ordinal)
    {
        ReturnSchedule,
        Appointment,
        Visit,
        DiagnosticOrder,
    };

    /// <summary>Tiền tố in trên phiếu tương ứng với loại đích.</summary>
    public static string PrefixOf(string targetType) => targetType switch
    {
        ReturnSchedule => ScanCodePrefixes.ReturnSchedule,
        Appointment => ScanCodePrefixes.Appointment,
        Visit => ScanCodePrefixes.Visit,
        DiagnosticOrder => ScanCodePrefixes.DiagnosticOrder,
        _ => throw new ArgumentOutOfRangeException(
            nameof(targetType),
            targetType,
            "Loại đích của mã quét không hợp lệ."),
    };
}

/// <summary>
/// Tiền tố mã quét. PR-1 phát hành <see cref="ReturnSchedule"/>; PR-3 thêm AP/VS/DO.
/// Bảng ký tự 25 loại <c>0 O 1 I L D W</c> để máy quét USB/bộ gõ tiếng Việt (Telex/VNI)
/// không làm méo chuỗi.
/// </summary>
public static class ScanCodePrefixes
{
    public const string ReturnSchedule = "RS";
    public const string Appointment = "AP";
    public const string Visit = "VS";
    public const string DiagnosticOrder = "DO";

    public const string Alphabet = "23456789BCFGHJKMNPQRSTVXZ";
    public const int RandomLength = 10;

    public static readonly IReadOnlySet<string> All = new HashSet<string>(StringComparer.Ordinal)
    {
        ReturnSchedule,
        Appointment,
        Visit,
        DiagnosticOrder,
    };
}

/// <summary>Trạng thái mã quét trả cho FE, suy ra từ bản ghi nguồn (không lưu DB).</summary>
public static class ScanResolveStates
{
    public const string Active = "ACTIVE";
    public const string Processed = "PROCESSED";
    public const string Expired = "EXPIRED";
    public const string Revoked = "REVOKED";
}

/// <summary>Hành động FE được phép gợi ý từ kết quả quét (BE không tạo endpoint hành động mới).</summary>
public static class ScanResolveActions
{
    public const string Arrive = "ARRIVE";
    public const string Checkin = "CHECKIN";
    public const string View = "VIEW";
}
