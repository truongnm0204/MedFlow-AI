# Demo clock (backend)

Dời "giờ nghiệp vụ" của backend để demo ở bất kỳ ngày/giờ nào mà không phải chờ. Không có UI; chỉ bật ở Development.

## Bật

Thêm vào `src/MedFlow.API/appsettings.Development.json` (file local, KHÔNG commit):

```json
"DemoClock": {
  "Enabled": true,
  "StartAt": "2026-12-01T08:30"
}
```

- `Enabled`: bắt buộc `true` để đăng ký `DemoTimeProvider`. Mặc định `false` trong `appsettings.json`.
- `StartAt` (tuỳ chọn): giờ Việt Nam `yyyy-MM-ddTHH:mm`; offset được tính lúc khởi động. Bỏ trống = bắt đầu ở giờ thật.
- Production luôn dùng `TimeProvider.System`, bất kể config.

Kiểm tra:

```powershell
pwsh ./database/scripts/set-demo-clock.ps1                          # in giờ nghiệp vụ hiện tại + offset
pwsh ./database/scripts/set-demo-clock.ps1 -At "2026-12-01 08:30"   # dời tới giờ VN mong muốn
pwsh ./database/scripts/set-demo-clock.ps1 -Reset                   # về giờ thật
```

Script mặc định gọi `http://localhost:5168`; đổi bằng `-BaseUrl http://localhost:<port>`.

## API

`GET /api/v1/system/clock` (anonymous) — FE dùng để tính lệch giờ:

```json
{ "nowUtc": "2026-11-30T15:30:00Z", "offsetSeconds": 86400, "isDemo": true }
```

- `nowUtc`: giờ nghiệp vụ UTC, ISO-8601 dạng `yyyy-MM-ddTHH:mm:ssZ`.
- `offsetSeconds`: offset demo tính bằng giây (dương = tương lai), luôn `0` khi không demo.
- `isDemo`: `true` chỉ khi chạy Development + `DemoClock:Enabled=true` (kể cả offset 0).

`PUT /api/v1/dev/clock` (anonymous, body `{ "at": "yyyy-MM-ddTHH:mm" }` hoặc `{ "reset": true }`) — trả cùng shape.
Endpoint trả **404** (không phải 403) khi: không phải Development, `DemoClock:Enabled=false`, hoặc request không đến từ loopback.
Mỗi lần đổi ghi audit `DEMO_CLOCK_CHANGED` (timestamp audit dùng giờ thật).

## Auth giữ giờ thật

Đăng nhập không bị văng khi dời giờ: JWT (`JwtTokenService`), refresh/session (`AuthSessionService`, `AuthSession.IsActive`), OTP + lockout (`AuthService`, `AuthOtpService`), `AuditLogger` và rate limiter dùng `TimeProvider.System` (keyed `TimeProviderKeys.System`). Chỉ nghiệp vụ dùng unkeyed business clock.

## Job nền

Job (`QueueDayCloseProcessor`, `RollingExaminationSlotGenerator`, notification outbox, lifecycle…) tự đọc business clock nên chạy theo giờ demo — không có cơ chế tạm dừng.

**Chỉ nên chỉnh giờ TIẾN.** Nhảy ngày làm job đóng ngày/no-show/sinh ca chạy theo ngày demo; dữ liệu đã ghi theo mốc đó. Muốn quay lại ngày cũ: reset DB (`database/scripts/reset-dev-db.ps1`) thay vì lùi đồng hồ.
