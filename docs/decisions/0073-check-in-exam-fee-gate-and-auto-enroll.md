# 0073 — Chặn "Chờ khám" khi chưa trả phí khám; thu tại check-in; tự cấp STT sau thanh toán (item 215)

- Ngày: 2026-12-03
- Trạng thái: accepted
- Lane: high-risk (payment behavior + queue contract)

## Context

Trước thay đổi này, `CheckInScheduledPatientService` đặt `Visit.Status = "WAITING"` và kích hoạt/tạo
`QueueEntry` `EXAMINATION` `WAITING` ngay khi check-in nếu có phòng + bác sĩ — không kiểm tra phí khám.
Bệnh nhân chưa trả phí khám vẫn được gọi số và vào phòng khám; quy định Pay-Before-Service (ADR-0059)
chỉ được thực thi gián tiếp ở hàng đợi (cờ `isExaminationFeePaid`, cảnh báo `blockedReason`) chứ không
chặn việc cấp số.

Đồng thời luật xác định "phí khám đã trả" đã tồn tại trong `ExaminationQueueService.LoadExaminationFeePaidVisitIdsAsync`
(charge `EXAMINATION` ACTIVE + allocations PAID, hoặc WAIVED). Task yêu cầu tái sử dụng đúng luật này.

## Decision

1. **Một nguồn luật duy nhất** — `ExaminationFeeSettlementRules` (`Services/Visits/Queueing/ExaminationFeeSettlement.cs`):
   - Charge `EXAMINATION` ACTIVE được settle `PAID` qua `payment_allocations` (hoặc legacy single-charge PAID)
     hoặc `WAIVED` ⇒ đủ phí khám.
   - Trả về `Amount`, `AmountDue`, `ChargeId`, `Status` để check-in/journey hiển thị số tiền còn thiếu.
   - `ExaminationQueueService` dùng lại hàm này thay vì luật riêng.

2. **Gate tại check-in (reception + kiosk dùng chung service)**:
   - Sau khi tạo/khôi phục `Visit`, luôn đảm bảo có charge `EXAMINATION` ACTIVE từ snapshot giá đã xác nhận
     (`ConfirmedPriceAmount`/`ExaminationPriceResolver`) để có thể thu ngay.
   - Chưa đủ phí: `Visit.Status = "CHECKED_IN"`, **không** tạo/kích hoạt `QueueEntry` `EXAMINATION` `WAITING`,
     **không** cấp STT. Entry đặt trước (RESERVED) được giữ nguyên (không set `VisitId`, không đổi `QueueNumber`/`Status`).
     Response trả `isExaminationFeePaid = false`, `queueNumber = null`, `ticketNo = null`, `examinationFeePendingAmount`.
   - Đã đủ (PAID/WAIVED, kể cả trả trước): giữ nguyên hành vi cũ — visit `WAITING`, entry `WAITING`, STT.

3. **Post-commit auto-enroll** — `ExaminationQueueAutoEnroller` (`IExaminationQueueAutoEnroller`):
   - Hook sau khi thanh toán PAID: `CollectCashPaymentService` (cash), `SePayWebhookService` (QR webhook).
   - Chỉ xử lý khi giao dịch bao gồm charge `EXAMINATION` của visit và phí khám đã đủ; chỉ áp dụng cho visit
     `CHECKED_IN` chưa có entry khám đang hoạt động.
   - Kích hoạt entry RESERVED hoặc tạo entry mới, cấp STT `max(queue_number)+1` theo điểm khám + ngày
     (fallback unrouted như check-in), set visit `WAITING` khi có đủ bác sĩ + phòng, ghi audit
     `EXAM_QUEUE_ENQUEUED`.
   - Idempotent theo `queue_entries.idempotency_key = auto-exam:{visitId}:{yyyy-MM-dd}`; lỗi không rollback
     giao dịch thanh toán đã commit.

4. **Journey** bổ sung bước `CHECK_IN_PAYMENT_PENDING` ("ĐÃ CHECK-IN - CHỜ THANH TOÁN PHÍ KHÁM") khi visit
   `CHECKED_IN` có charge phí khám ACTIVE chưa đủ và chưa có hàng đợi khám. `nextAction` chỉ bệnh nhân đến
   quầy lễ tân kèm số tiền còn thiếu. Queue DTO giữ cờ `isExaminationFeePaid`.

5. Không thay đổi thuật toán điều phối hàng đợi hiện có (Early Backfill, ân hạn 15 phút, Late Recovery,
   NO_SHOW). Không thêm migration/data model.

## Consequences

- **Được**: "Chờ khám" chỉ xuất hiện sau khi phí khám đã đủ; lễ tân thu ngay tại check-in (charge được tạo
  cùng lúc); sau thanh toán cash/QR bệnh nhân được cấp STT tự động, journey chuyển sang chờ khám.
- **Mất**: `CheckInScheduledPatientResponseDto.QueueNumber/TicketNo` trở thành nullable và
  `queueStatus` có thể là `PENDING_PAYMENT`/`RESERVED` khi chưa trả phí. Frontend phải xử lý trạng thái
  "đã check-in, chưa có STT".
- **Rủi ro còn lại**: nếu không xác định được điểm khám, entry được tạo không gắn điểm (unrouted) như
  check-in hiện tại; tranh chấp STT đồng thời dựa vào unique index `(service_point_id, queue_date, queue_number)`.
