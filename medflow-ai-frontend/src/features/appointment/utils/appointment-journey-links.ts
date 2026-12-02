/**
 * Link hành động của lộ trình. Chỉ trả URL khi đúng contract; ngược lại null để UI bỏ nút.
 */

/** Route EMR bệnh nhân khai báo trong app-router.tsx: `/patient/emr/:recordId`. */
export function patientMedicalRecordHref(
  medicalRecordId: number | null | undefined,
): string | null {
  if (
    typeof medicalRecordId !== 'number' ||
    !Number.isInteger(medicalRecordId) ||
    medicalRecordId <= 0
  ) {
    return null;
  }
  return `/patient/emr/${medicalRecordId}`;
}

/** bookingUrl chỉ nhận path nội bộ ('/' nhưng không phải '//host') hoặc https tuyệt đối. */
export function safeBookingHref(bookingUrl: string | null | undefined): string | null {
  const url = bookingUrl?.trim();
  if (!url) return null;
  if (url.startsWith('/') && !url.startsWith('//')) return url;
  if (/^https:\/\//i.test(url)) return url;
  return null;
}
