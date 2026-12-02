# 0070 — Scheduled check-in early window (`checkin_early_minutes`)

- Ngày: 2026-12-02
- Trạng thái: accepted
- Lane: high-risk (DB policy seed + reception check-in contract + >1 layer)

## Context

Reception chỉ được check-in lịch hẹn đúng ngày diễn ra (`slot.StartsAt` cùng ngày với business
`today`). Điều tra "check-in lịch ngày mai vẫn thành công":

- Chỉ có MỘT đường ghi lượt khám cho lịch hẹn: `ReceptionCheckInController` (POST `/reception/appointments/{idOrCode}/check-in`
  + các alias, body `/reception/check-in`) → `CheckInScheduledPatientService`. `ScanController` /
  `PatientScanResolveService` chỉ đọc; walk-in (`CreateWalkInVisitService`) luôn `AppointmentId = null`;
  không có endpoint kiosk/quick-check-in.
- Service nhận `TimeProvider` qua DI. `AddApplication` đăng ký `TimeProvider.System`, `Program.cs`
  `Replace` bằng factory `DemoTimeProvider` (Development + `DemoClock:Enabled`) và không có đăng ký
  unkeyed `TimeProvider` nào sau đó → check-in dùng đúng demo business clock.
- Tái hiện sống (backend Development + `DemoClock__Enabled=true`): clock `2026-12-02 08:00`, lịch
  `2026-12-03` → `409 "Chưa đến ngày hẹn khám..."`. Đặt clock `2026-12-03 08:00` → check-in thành công.
  Vậy "ngày mai" quan sát được là ngày mai **theo lịch thật/FE**, còn theo business clock (demo) nó là
  hôm nay — không có bypass backend.

Rủi ro thật còn lại: cửa sổ check-in sớm N phút có thể vượt qua nửa đêm (lịch 00:30 ngày mai, check-in
23:00 hôm nay) nếu chỉ so giờ mở cửa mà bỏ qua kiểm tra ngày.

## Decision

1. Thêm policy `hospital_policies` `APPOINTMENT/checkin_early_minutes` = `{"minutes": N}` (mặc định 120,
   phạm vi 0..1440). Migration `052` seed default cho mọi hospital hiện có. Hospital admin sửa qua
   `GET|PUT /api/v1/admin/appointment-policy` (`checkinEarlyMinutes`, optional trong PUT: bỏ trống =
   giữ giá trị hiện hành, additive cho FE cũ).
2. Một hàm kiểm tra duy nhất `CheckinScheduleRule.EnsureAllowed(slotStartsAt, nowLocal, earlyMinutes)`:
   - (a) ngày của slot (hospital-local) phải bằng `today` từ business clock → sai ngày trả 409 như cũ;
   - (b) chỉ cho check-in khi `nowLocal >= slot start - N phút`, sớm hơn trả
     `409 [CHECKIN_TOO_EARLY] Chưa đến giờ check-in. Sớm nhất từ HH:mm.`
   Thứ tự (a) trước (b) bảo đảm cửa sổ sớm không bao giờ mở sang ngày trước.
3. `CheckInScheduledPatientService` gọi hàm này trước transaction và **lại** gọi sau khi khóa
   `appointments` (chống race với reassign-slot). Đây là đường duy nhất tạo `Visit` cho appointment.
4. Chi tiết lịch hẹn (`GET /api/v1/reception/appointments/{idOrCode}`) trả thêm
   `checkInOpensAt` = `slot.StartsAt - N phút` (null khi không có slot) để FE hiển thị/disable nút check-in.
5. Walk-in không áp dụng.

## Contract FE

- `ProblemDetails.code = CHECKIN_TOO_EARLY`, HTTP 409, `detail` chứa `Sớm nhất từ HH:mm`.
- `ReceptionAppointmentDetailDto.checkInOpensAt`: ISO 8601 hospital-local (`yyyy-MM-ddTHH:mm:ss`), nullable.
- `AppointmentPolicyDto.checkinEarlyMinutes` / `UpdateAppointmentPolicyRequest.checkinEarlyMinutes` (nullable).

## Consequences

- Mọi đường check-in lịch hẹn dùng chung một luật; qua ngày vẫn bị chặn kể cả khi demo clock bật.
- Policy thay đổi có hiệu lực ngay cho lần check-in kế tiếp và cho `checkInOpensAt` của detail.
