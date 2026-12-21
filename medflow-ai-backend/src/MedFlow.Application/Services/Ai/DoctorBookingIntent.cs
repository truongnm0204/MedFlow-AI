namespace MedFlow.Application.Services.Ai;

/// <summary>
/// Nhận diện ý định hỏi bác sĩ / đặt lịch / lịch trống / khoa bằng từ khoá tiếng Việt
/// KHÔNG dấu (rule B1 — không dùng LLM cho bước này). Input đã được
/// <see cref="VietnameseUnaccented.StripLower"/> trước khi truyền vào, nên mọi keyword ở đây
/// cũng viết không dấu, lowercase.
/// </summary>
internal static class DoctorBookingIntent
{
    // Hỏi về bác sĩ / đặt lịch / lịch trống — cụm từ không dấu phổ biến người bệnh hay gõ.
    private static readonly string[] BookingKeywords =
    [
        "bac si", "bac sy", "bs ", "bs.", "bac si nao",
        "dat lich", "dat kham", "dang ky kham", "dang ki kham", "dat hen",
        "lich trong", "lich con trong", "con lich", "con cho", "con slot",
        "kham voi bac si", "kham bac si", "gap bac si",
        "gio nao", "luc nao", "khi nao kham", "bao gio kham",
        "ca kham", "khung gio", "ca truc",
        "lich kham", "xep lich", "hen bac si", "hen kham",
    ];

    // Cách gọi khoa không dấu thường gặp: "khoa tieu hoa", "kham tieu hoa", "khoa tim mach"...
    // Chỉ cần pattern "khoa" hoặc "chuyen khoa" là coi như có ý hỏi khoa; việc xác định khoa cụ thể
    // do department-name matching đảm nhiệm (khớp tên khoa trong DB).
    private static readonly string[] DepartmentKeywords =
    [
        "khoa ", "khoa.", "chuyen khoa", "thuoc khoa", "kham khoa",
    ];

    /// <summary>
    /// True khi câu hỏi (đã strip dấu + lowercase) có ý hỏi bác sĩ, đặt lịch, lịch trống hoặc hỏi khoa.
    /// </summary>
    public static bool HasDoctorOrBookingIntent(string unaccentedLowerMessage)
    {
        if (string.IsNullOrWhiteSpace(unaccentedLowerMessage))
            return false;

        return ContainsAny(unaccentedLowerMessage, BookingKeywords)
            || ContainsAny(unaccentedLowerMessage, DepartmentKeywords);
    }

    /// <summary>
    /// So khớp tên bác sĩ (không dấu) trong câu hỏi. Trả về index của match đầu tiên trong
    /// câu hỏi để caller ưu tiên bác sĩ được nhắc sớm hơn; -1 khi không khớp.
    /// Match theo cụm tên không dấu, ví dụ "vo van hoa" khớp trong "dat lich voi bac si vo van hoa".
    /// </summary>
    public static int IndexOfDoctorName(string unaccentedLowerMessage, string unaccentedLowerDoctorName)
    {
        if (string.IsNullOrWhiteSpace(unaccentedLowerMessage) ||
            string.IsNullOrWhiteSpace(unaccentedLowerDoctorName))
            return -1;

        return unaccentedLowerMessage.IndexOf(unaccentedLowerDoctorName, StringComparison.Ordinal);
    }

    private static bool ContainsAny(string haystack, IEnumerable<string> needles)
    {
        foreach (var needle in needles)
        {
            if (haystack.Contains(needle, StringComparison.Ordinal))
                return true;
        }

        return false;
    }
}
