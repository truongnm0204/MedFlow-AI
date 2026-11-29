# ADR-0062 — Phiếu hẹn trả kết quả CLS + đóng queue cuối ngày (G5 #873/#874)

## Context
Baseline IX Multi-day Visit, XII.3 VisitReturnSchedule, MD-1/MD-3 yêu cầu phiếu hẹn trả kết quả
cận lâm sàng tách biệt thời điểm dự kiến có kết quả và thời điểm bệnh nhân quay lại; BR-BF02-15 /
BR-BF05-11 cấm giữ lượt hàng đợi qua đêm. Trước thay đổi này hệ thống chỉ có
`diagnostic_orders.deferred_until_date`, chưa có entity/API VisitReturnSchedule và job đóng queue
chỉ chạy lazy khi có thao tác trên Visit.

## Decision
1. Thêm bảng `visit_return_schedules` (migration 042) với `expected_result_at` và
   `scheduled_return_at` riêng; `status` SCHEDULED/RESCHEDULED/ARRIVED/NO_SHOW/INCOMPLETE/CANCELLED.
   Một Visit chỉ có tối đa một phiếu đang hiệu lực (partial unique index).
2. Staff CLS (`DIAGNOSTIC_STAFF`) lập phiếu; Reception và CLS điều phối đổi lịch/arrive/no-show/in.
   Quyền mới `VISIT_RETURN_SCHEDULE` được grant trong migration cho cả hai role (áp mọi môi trường)
   và đăng ký `RoleCatalogService.PermissionCatalog`.
3. Mốc Incomplete Visit = `scheduled_return_at + return_consultation_window_days` (mặc định 7),
   **không** tính từ ngày tạo Visit. Quá mốc chỉ ghi `visits.return_incomplete_at/reason` và
   (với phiếu đang hiệu lực) chuyển phiếu sang INCOMPLETE. KHÔNG đổi status lâm sàng, KHÔNG ghi
   chẩn đoán thay bác sĩ, KHÔNG xoá kết quả CLS.
4. Background sweep phát `VISIT_RESULT_EARLY`/`VISIT_RESULT_DELAYED` (in-app, Zero-PHI) idempotent
   theo `expected_result_at`; `VISIT_RETURN_READY` hiện hữu vẫn là tín hiệu “đủ kết quả”.
5. Job cuối ngày đóng `queue_entries` `WAITING`/`READY` chưa bắt đầu: luôn đóng ngày cũ, sau 23:55
   (cấu hình `ScheduleJobs:QueueDayClose*`) đóng thêm entry của hôm nay. `IN_PROGRESS`/
   `IN_CONSULTATION`/`SERVING` giữ nguyên. Mỗi entry có audit `QUEUE_ENTRY_CLOSED_END_OF_DAY`.

## Consequences
- Không tạo queue RETURN_CONSULTATION tự động khi arrive; Reception vẫn là nơi cấp số.
- `Incomplete Visit` là marker hành chính, không phải trạng thái kết thúc hồ sơ; bác sĩ vẫn có thể
  xử lý sau đó theo luồng clinical hiện hữu.
- Migration idempotent; rollback được mô tả ở đầu file `042_*.sql`.
- G5 dùng migration 042; các nhánh G1–G4 giữ số 035–041 theo quy ước.
