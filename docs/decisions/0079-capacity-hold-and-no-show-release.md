# ADR 0079 — Capacity hold until NO_SHOW/cancel, NO_SHOW releases capacity

- Status: accepted (partially supersedes ADR 0071)
- Date: 2026-12-09

## Context

Owner chốt 02/12/2026 quy tắc 1, 5, 6 cho luồng công suất bác sĩ: lịch hẹn đã đặt giữ chỗ cho đến khi hủy hoặc vắng mặt, check-in không được kéo qua giờ đóng cửa tiếp nhận, và công suất phải phản ánh bệnh nhân thực tế còn chiếm chỗ. Audit sau đó phát hiện một lỗ hổng: appointment chuyển sang `NO_SHOW` (tự động bởi sweep job hoặc thủ công) vẫn chiếm công suất ngày/ca của bác sĩ vĩnh viễn — bệnh nhân vắng mặt không đến nhưng chỗ của họ không bao giờ được trả, khiến bác sĩ nhanh chạm giới hạn ảo và lễ tân không thể tiếp nhận bệnh nhân mới vào công suất thực tế đang trống.

## Decision

1. **NO_SHOW trả công suất ngay khi chuyển trạng thái thành công** (a): `NO_SHOW` bị loại khỏi mọi phép đếm công suất — doctor-level (day/shift trong `DoctorCapacityGuard`) lẫn slot-level (`EnsureSlotHasCapacityAsync`, bookable-slot listing), giống `CANCELLED`. Chỉ `CANCELLED` và `NO_SHOW` không tính; mọi trạng thái khác (bao gồm `BOOKED`, `CHECKED_IN`, `COMPLETED`) vẫn tính.
2. **Lịch hẹn chưa check-in vẫn giữ chỗ** (b): appointment ở trạng thái `BOOKED` chiếm công suất cho đến khi bị hủy hợp lệ hoặc chuyển `NO_SHOW`. Không có cơ chế trả chỗ sớm.
3. **Giới hạn ca tính theo ca gốc, không tự đổi ca** (c): lịch hẹn tính vào ca của slot đã đặt (`slot.starts_at`); walk-in tính vào ca tại giờ tiếp nhận (`visit.checked_in_at`). Không có logic gán lại ca.
4. **Slot-level không mở lại slot đã hết giờ**: dù NO_SHOW không còn chiếm chỗ slot, các điều kiện `StartsAt > nowLocal` và booking lead time hiện hữu giữ nguyên — slot đã qua giờ bắt đầu không bao giờ bookable trở lại.
5. **Lưu vết bằng audit log hiện có** (`APPOINTMENT_AUTO_NO_SHOW` và audit thủ công); không thêm cột `capacity_released_at` hay bất kỳ trường theo dõi riêng nào.
6. **NO_SHOW quay lại xử lý như walk-in mới**: bệnh nhân đã NO_SHOW trong ngày vẫn được tạo lượt khám vãng lai mới — `NO_SHOW` không còn là active-blocker ở visit-level (`IsActiveVisitStatus`). Không khôi phục lịch hẹn cũ.
7. **Slot cuối ngày không kéo check-in qua giờ đóng cửa tiếp nhận** — giữ nguyên cơ chế cutoff tại `EndsAt` đã chốt ở nhánh trước.
8. **COMPLETED vẫn tính công suất ngày/ca**: bệnh nhân đã khám xong vẫn là một đơn vị công suất đã dùng của bác sĩ trong ngày đó.

Quan hệ với ADR 0071: quyết định này **supersedes một phần** ADR 0071 — cụ thể loại bỏ câu "`NO_SHOW` stays counted for the elapsed day/shift so history is not retroactively released". Phần còn lại của 0071 giữ nguyên hiệu lực: effective-dated settings, single gate `DoctorCapacityGuard`, mã lỗi 409 `DOCTOR_DAILY_CAPACITY_REACHED` / `DOCTOR_SHIFT_CAPACITY_REACHED`, admin API `/api/v1/admin/doctor-capacities`, effective doctor resolution (`visit.assigned_doctor_id ?? slot.doctor_id`), và queue entries không bao giờ được đếm.

## Consequences

- Số "đã dùng" (daily/shift used) của một ngày đã qua **có thể giảm** sau khi appointment chuyển NO_SHOW; báo cáo và màn hình công suất phải đọc theo trạng thái hiện tại của appointment/visit, không phải snapshot lịch sử.
- Walk-in và đặt lịch mới có thể lấp vào chỗ vừa được NO_SHOW trả — đây là hành vi mong muốn, công suất phản ánh thực tế.
- KPI đếm số lượt NO_SHOW (no-show rate) không đổi: đó là số liệu riêng, đếm sự kiện vắng mặt chứ không phải công suất đang chiếm.
- Race check-in ↔ sweep NO_SHOW được serialize bởi row lock hiện hữu; khi NO_SHOW thắng, check-in bị từ chối và bệnh nhân đi theo luồng walk-in mới.
