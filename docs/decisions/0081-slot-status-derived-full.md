# ADR 0081 — Slot status là cờ admin OPEN/CLOSED; FULL suy ra từ occupancy trực tiếp

- Status: accepted
- Date: 2026-12-11

## Context

`examination_slots.status` lưu một trong `OPEN` / `FULL` / `CLOSED`, nhưng audit cho thấy không có write path nào cập nhật `FULL` khi slot đầy hay trả về `OPEN` khi có chỗ trống lại — cột này thực chất chỉ được ghi một lần lúc tạo slot. Hệ quả là hai lỗi production đã xác nhận:

- **BK-BN6**: admin mở rộng capacity của một slot đang stored-`FULL` (ví dụ 3→4) nhưng slot vẫn chặn booking với 409 và biến mất khỏi danh sách available, dù thực tế còn 1 chỗ trống.
- **T0833**: appointment chuyển `NO_SHOW` đã trả công suất (ADR 0079) nhưng slot stored-`FULL` vẫn không bookable — ghế trống thật không bao giờ được dùng lại.

Đồng thời demo DB không thể migrate (dữ liệu legacy stored-`FULL` tồn tại), nên code phải xử stored-`FULL`-còn-chỗ là bookable. Mọi điểm quyết định (booking, listing, reassign) vốn đã tính occupancy trực tiếp — đếm active bookings loại trừ `CANCELLED`/`NO_SHOW` theo ADR 0079, `COMPLETED` vẫn chiếm chỗ.

## Decision

1. **Stored status chỉ còn là cờ điều khiển của admin** (option b): `OPEN` = mở booking, `CLOSED` = admin đóng tay. `FULL` không còn là trạng thái lưu trữ có nghĩa — nó là giá trị **suy ra** thuần túy từ occupancy trực tiếp (`activeBookings >= capacity`).
2. **Rule bookable — `AppointmentBookingRules.IsAdminClosed`**: slot bookable khi stored status là `OPEN` **hoặc** `FULL` (legacy). Null/rỗng/trạng thái lạ không bookable. `CLOSED` không bao giờ tự mở lại — chỉ admin reopen tay.
3. **Không recompute-on-write**: không có sweep/job nào ghi lại `examination_slots.status` theo occupancy. Occupancy đã được tính live ở mọi điểm quyết định; write-path recompute chỉ thêm cơ hội lệch dữ liệu.
4. **Admin write normalize**: khi admin tạo/sửa/reopen slot, mọi input status không phải `CLOSED` đều persist thành `OPEN` (`ExaminationSlotAdminService.NormalizeStoredSlotStatus`). Request validation vẫn chấp nhận `FULL` cho tương thích API, nhưng giá trị không bao giờ được lưu.
5. **Display suy ra live**: admin list/detail hiển thị `FULL` khi `maxCapacity > 0 && booked >= maxCapacity`, bất kể stored status; non-`CLOSED` còn chỗ hiển thị `OPEN`. Metrics (`openCount`, capacity dashboards, doctor schedule views) đếm cả stored `OPEN` lẫn `FULL` là slot active.
6. **Tất cả consumer filter** của slot bookable/active (booking service, slot service, quick-slot, reschedule, reception reassign, doctor catalog/schedule, KPI dashboards) chấp nhận `(OPEN || FULL)` thay vì chỉ `OPEN`.

## Consequences

- Legacy stored-`FULL` rows trong demo/prod DB tự khỏi mà không cần migration: chúng bookable trở lại đúng theo occupancy thật, và bị normalize thành `OPEN` ở lần admin edit đầu tiên.
- BK-BN6: widen capacity trên slot stored-`FULL` persist `OPEN` và slot xuất hiện lại trong available listing ngay lập tức.
- T0833: `NO_SHOW` giải phóng ghế theo occupancy trực tiếp — không cần bất kỳ write nào vào slot; slot stored-`FULL` với ghế trống bookable ngay.
- Hiển thị `FULL` cho người dùng vẫn đúng trực quan: slot thật sự đầy (booked >= capacity) hiển thị FULL cho admin/reception dù stored status là `OPEN`.
- Không có race condition mới: quyết định bookable vẫn serialize qua capacity check + unique constraints hiện hữu; stored status không còn tham gia invariant nên không cần transactional consistency giữa occupancy và status.
- `IsAdminClosed` conservative-by-design: status null/unknown vẫn block booking — dữ liệu xấu không tự trở nên bookable.
