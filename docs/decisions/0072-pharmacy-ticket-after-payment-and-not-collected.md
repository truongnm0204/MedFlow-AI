# 0072 — PHARMACY ticket after medicine payment + "Không lấy thuốc tại viện"

## Context

Sau khi đơn thuốc được thanh toán đủ, bệnh nhân vẫn phải tự xin STT tại quầy dược. Journey cổng bệnh nhân
không có số để hiển thị (`pharmacyQueue.ticketNo = null`), và không có cách đóng đơn khi bệnh nhân từ chối
nhận thuốc tại viện — đơn kẹt ở trạng thái ISSUED/PREPARING/READY vô thời hạn.

## Decision

1. **Auto-enqueue post-commit** — `PharmacyAutoEnrollmentService` chạy sau khi giao dịch thanh toán PAID đã
   commit (cash tại quầy dược + SePay webhook). Điều kiện:
   - giao dịch có ít nhất một `visit_charges.charge_type = MEDICINE`;
   - đơn thuốc hospital-fulfillment còn hiệu lực, chưa bị thay thế, và `PrescriptionPaymentSummaryReader`
     trả `PAID` (UNPRICED/PARTIAL/UNPAID bị bỏ qua + audit `AUTO_PHARMACY_SKIPPED`);
   - visit không CANCELLED/NO_SHOW; chưa có queue PHARMACY active cùng ngày.
2. **Idempotency** — khóa `auto-pharmacy:{prescriptionId}:{yyyy-MM-dd}`; gọi lặp trả entry cũ, không tạo trùng.
3. **STT** — `max(queue_number) + 1` theo (service point, queue date), tái dùng resolver/mapper của
   `VisitQueueEnrollmentService`; điểm = PHARMACY active đầu tiên/đang dùng của cơ sở.
4. **Không lấy thuốc tại viện** — `PrescriptionNotCollectedService` dùng chung cho dược sĩ (cùng cơ sở) và
   bệnh nhân/người thân (PatientAccessScope). Prescription → `NOT_COLLECTED`; queue PHARMACY mở → `SKIPPED`
   kèm lý do; visit chưa kết thúc được đóng `COMPLETED` (chỉ khi chưa phát thuốc). Lặp lại trả 200 nhưng
   không ghi audit lần hai.
5. **Sort hàng đợi soạn thuốc** — `sort=ticket` (mặc định: queue_number tăng dần, rồi prescribed_at) hoặc
   `sort=prescribed` (prescribed_at giảm dần). Payload/tab counts không đổi.

## Consequences

- Payment post-commit không phụ thuộc auto-enqueue: mọi lỗi đều bị nuốt ở call site; audit ghi nhận lý do bỏ qua.
- Không thêm thông báo PHARMACY_READY, auto-return, multi-CLS queue hay refund (ngoài phạm vi).
- Không đổi contract response thanh toán hiện có; journey chỉ đọc thêm dữ liệu queue đã có.
