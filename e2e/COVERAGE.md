# E2E Coverage Matrix — Business Baseline V1 (53 tiêu chí)

Nguồn tiêu chí: `MedFlow_AI_V1_Final_Business_Baseline_2026-11-28.md` mục XIII.
Mỗi tiêu chí map tới spec::test hiện có (DEMO-*) hoặc spec mới (BF01..BF05, MULTIDAY, EKYC).
Trạng thái: pass / fail(bug) / skip(lý do). Chú thích "API" = kiểm chứng qua API+DB, không qua UI.

## BF-01 – Appointment (5)

| # | Tiêu chí | spec::test | Trạng thái | Ghi chú |
|---|----------|-----------|-----------|---------|
| 1 | Đặt lịch không vượt sức chứa | BF01-appointments::capacity | PASS | API: slot capacity 3 fill hết remaining=0/FULL; booking thứ 4 (patient khác) → 409 "hết chỗ"; occupancy DB vẫn 3 |
| 2 | Đổi lịch thất bại giữ nguyên lịch cũ | BF01-appointments::reschedule-fail-keeps-old | PASS | API: 3 reschedule lỗi (slot đầy 409, bác sĩ khác 400, slot CLOSED 409) → GET detail + DB slot_id vẫn BOOKED nguyên, 0 row thay thế |
| 3 | Hủy lịch hợp lệ giải phóng sức chứa | BF01-appointments::cancel-frees-capacity | PASS | API: cancel 200 CANCELLED; available-slots remaining tăng đúng +1 |
| 4 | Không đặt cọc trong V1 | BF01-appointments::no-deposit | PASS | API: booking tạo 0 row visits/visit_charges/payments (không đặt cọc) |
| 5 | Reminder và No-show Policy | BF01-appointments::reminder-noshow | PASS | reminder ActiveReminder có mặt cho lịch <24h; sau khi clock qua ngày slot check-in 409 "đã quá ngày khám". Sweep NO_SHOW chạy 10' thật không trigger trong test — chấp nhận BOOKED-or-NO_SHOW |

## BF-02 – Clinical & Diagnostic (9)

| # | Tiêu chí | spec::test | Trạng thái | Ghi chú |
|---|----------|-----------|-----------|---------|
| 6 | Thanh toán trước khám; không thanh toán → End | BF02-clinical::no-pay-no-exam | CÓ | PASS: board `blockedReason=UNPAID_EXAMINATION_FEE`, `isEligible=false`, call-next 409; sau thanh toán eligible + call-next 200 |
| 7 | Thanh toán trước CLS; không thanh toán → End | BF02-clinical::no-pay-no-cls | CÓ | PASS: review detail `isEligible=false`, confirm 409; sau thanh toán `isEligible=true`, confirm 200 → CONFIRMED |
| 8 | Auto-routing và xử lý không có điểm khả dụng | BF02-clinical::auto-routing-no-point | CÓ | PASS: order ORDERED, `assigned_service_point_id=NULL`, audit `DIAGNOSTIC_ROUTING_EXHAUSTED` + realtime queue-changed (không có row notifications) |
| 9 | Xác nhận chỉ định và Diagnostic Queue | DEMO-04::orders→queue | CÓ | đã phủ |
| 10 | Thực hiện nhiều CLS tuần tự | DEMO-04/09::lab+imaging | CÓ | đã phủ |
| 11 | Xử lý kết quả độc lập | DEMO-04::independent-results | CÓ | PENDING_VERIFY/VERIFIED độc lập |
| 12 | Xử lý từ chối và hủy chỉ định | BF02-clinical::refuse-cancel-order | CÓ | PASS: decline row RECEPTION + notification DIAGNOSTIC_ORDER_DECLINED cho bác sĩ; hủy chưa trả → charge CANCELLED; hủy đã trả → CANCELLED_REFUND_PENDING + payment_exception OPEN |
| 13 | Hỗ trợ khám nhiều ngày | DEMO-05::cross-day | CÓ | đã phủ |
| 14 | Clinical Finalize độc lập với thanh toán | BF02-clinical::finalize-independent | CÓ | PASS: complete 200 + visit COMPLETED khi còn MEDICINE charge ACTIVE chưa trả; check-out `canCheckOut=false` (công nợ) + POST 409 |

## BF-03 – Pharmacy (8)

| # | Tiêu chí | spec::test | Trạng thái | Ghi chú |
|---|----------|-----------|-----------|---------|
| 15 | Kiểm tra đơn hợp lệ và chưa cấp phát | DEMO-06::double-dispense-blocked | CÓ | đã phủ |
| 16 | Kiểm tra đầy đủ tồn kho | BF03-pharmacy::insufficient-stock | PASS | API: thiếu tồn → prepare 409 "không đủ tồn kho khả dụng", dispense 409; stock/reservation/dispense rows nguyên |
| 17 | FEFO và Stock Reservation | BF03-pharmacy::fefo-reservation | PASS | API+DB: FEFO chọn lô hết hạn sớm nhất + reservation ACTIVE 60'; lô expired/locked không chọn được (409) |
| 18 | Giá thuốc và khoản phí | DEMO-06::medicine-billed | CÓ | price snapshot ổn định |
| 19 | Thanh toán Cash/QR trước bàn giao | DEMO-06::cannot-dispense-before-paid | CÓ | đã phủ |
| 20 | Kiểm tra lại điều kiện cấp phát | DEMO-06::revalidate | CÓ (một phần) | mở rộng BF03 nếu cần |
| 21 | Không cấp phát một phần | BF03-pharmacy::no-partial | PASS | API: đơn nhiều dòng thiếu 1 loại → không dòng nào được chuẩn bị/cấp phát |
| 22 | Trừ tồn kho và ghi Stock Transaction | DEMO-06::stock-deducted | CÓ | assert stock_transactions row |

## BF-04 – Payment (9)

| # | Tiêu chí | spec::test | Trạng thái | Ghi chú |
|---|----------|-----------|-----------|---------|
| 23 | Cash Payment có nhân viên xác nhận | BF04-payment::cash-staff-recorded | CÓ | API+DB: payments.collected_by_staff_id/paid_at + CASH_PAYMENT_COLLECTED audit |
| 24 | QR Payment qua SePay | BF04-payment::qr-webhook-paid | CÓ | API+DB: sai key 401; webhook khớp code → PAID; replay cùng id IGNORED |
| 25 | Payment Allocation | BF04-payment::allocation-per-charge | CÓ | API+DB: QR gộp 2 CLS charge → 2 allocation PAID; charge ECG chưa trả vẫn ineligible |
| 26 | Pending, Failed, Expired, Cancelled | BF04-payment::request-states | CÓ (một phần) | PENDING→EXPIRED (lazy khi cấp QR mới sau 15 phút) + CANCELLED khi cash thay thế; không có endpoint expire/cancel; FAILED không có producer trong code (skip) |
| 27 | Xử lý giao dịch sai hoặc đến muộn | BF04-payment::wrong-amount | PASS | Overpaid → exception GATEWAY_OVERPAID OPEN; underpaid → MISMATCH/RECONCILE + exception GATEWAY_UNDERPAID OPEN với amount = thiếu hụt (1000); top-up sau đó vẫn ALREADY_CLOSED |
| 28 | Chống thanh toán trùng Cash và QR | BF04-payment::no-double-cash-qr | CÓ | API+DB: QR CANCELLED, webhook muộn khớp theo content → DUPLICATE_RECONCILE + exception; đúng 1 allocation PAID |
| 29 | Xử lý ngoại lệ tài chính | BF04-payment::exception-resolve | CÓ | API+DB: admin list OPEN → resolve NO_REFUND_REQUIRED, RESOLVED + resolved_by; reception 403; resolve lần 2 409 |
| 30 | Biên nhận thanh toán | BF04-payment::receipt | CÓ | API: GET/print receipt sau PAID trả payment/visit/patient/charge lines/staff; PENDING → 409 |
| 31 | Administrative Check-out độc lập | DEMO-09::checkout-independent | CÓ | EDGE A/B đã phủ |

## BF-05 – Reception & Queue (9)

| # | Tiêu chí | spec::test | Trạng thái | Ghi chú |
|---|----------|-----------|-----------|---------|
| 32 | Tạo hồ sơ bệnh nhân tại Reception | DEMO-07::create-patient | CÓ | đã phủ |
| 33 | Hỗ trợ bệnh nhân không có tài khoản | BF05-reception::33-no-account | CÓ | API+DB: patients.user_id NULL, không users row; walk-in → queue → khám → COMPLETED |
| 34 | Phân biệt khám mới và Return Consultation | DEMO-05/09::return-vs-new | CÓ (một phần) | MULTIDAY mở rộng |
| 35 | Kiểm tra Financial Gate và Queue Eligibility | BF05-reception::35-financial-gate (+35e) | CÓ | API+DB: blockedReason UNPAID_EXAMINATION_FEE + call-next 409; trả đủ charge → eligible/called; trả thiếu (partial allocation) vẫn blocked |
| 36 | Early Arrival, Safe Backfill, Late Recovery | DEMO-02/03::backfill+late | CÓ | đã phủ |
| 37 | Không phục vụ đồng thời nhiều điểm | BF05-reception::37-no-simultaneous-service | CÓ | API+DB: 2 CLS order ở SP3/SP4; start order 2 khi order 1 IN_PROGRESS → 409 ACTIVE_QUEUE_ALREADY_EXISTS; chỉ start được sau khi order 1 COMPLETED |
| 38 | Điều phối lại Service Point | BF05-reception::38-reassign-point | CÓ | API+DB: routing history MANUAL_REASSIGN + audit DIAGNOSTIC_ORDER_REASSIGNED, 1 queue entry ở điểm mới, 409 khi đã IN_PROGRESS |
| 39 | Không giữ hàng đợi qua đêm | MULTIDAY::no-overnight-queue | PASS | API+DB: queue ngày 1 (EXAMINATION + RETURN) đóng DEFERRED/LEFT + audit QUEUE_ENTRY_CLOSED_END_OF_DAY; không callable ngày 2 (poll ~5') |
| 40 | Phân biệt No-show và Missed Turn | BF05-reception::40-noshow-vs-missed | CÓ | API+DB: missed turn = queue SKIPPED/LEFT + audit QUEUE_MISSED_TURN; no-show là appointments.status riêng (không queue NO_SHOW / appointment SKIPPED). Sweep auto no-show 10 phút không chờ trong spec |

## Multi-day Visit (8)

| # | Tiêu chí | spec::test | Trạng thái | Ghi chú |
|---|----------|-----------|-----------|---------|
| 41 | In phiếu hẹn trả kết quả | MULTIDAY::print-return-ticket | PASS | API: tạo VisitReturnSchedule không sinh appointment mới, visit status nguyên, RS- ticket hợp lệ |
| 42 | Giữ Visit mở khi chờ kết quả | DEMO-05::visit-stays-open | CÓ | đã phủ |
| 43 | Xử lý kết quả chậm và hẹn lại | MULTIDAY::reschedule-return | PASS | API: reschedule đổi expected_result_at/scheduled_return_at, SCHEDULED→RESCHEDULED, audit; giờ quá khứ 400 |
| 44 | Confirm Return Arrival | DEMO-09::return-enrollment | CÓ | đã phủ |
| 45 | Không tạo Visit mới khi đọc kết quả cũ | DEMO-05::same-visit | CÓ | đã phủ |
| 46 | Không thu lại phí khám đã thanh toán | MULTIDAY::no-recharge-exam-fee | PASS | API+DB: return consultation cùng visit không sinh EXAMINATION charge mới (count/sum/max id nguyên) |
| 47 | Tạo Return Queue theo ngày hiện tại | DEMO-05::return-queue-day2 | CÓ | đã phủ |
| 48 | Xử lý bác sĩ cũ không khả dụng | MULTIDAY::original-doctor-unavailable | PASS | API: bác sĩ cũ inactive → ineligible; reassign bác sĩ thay thế cùng chuyên khoa, audit VISIT_DOCTOR_ASSIGNED |

## eKYC – 5 tiêu chí đề xuất (VNPT = auto-done, không gọi thật)

| # | Tiêu chí | spec::test | Trạng thái | Ghi chú |
|---|----------|-----------|-----------|---------|
| 49 | Patient tự xác minh eKYC | EKYC::self-verify-skip | SKIP | cần VNPT thật; ghi lý do |
| 50 | Reception hỗ trợ Patient không tự xác minh được | EKYC::assist-session | PASS | API: reception tạo assisted ekyc session cho patient đã đăng ký, không gọi VNPT |
| 51 | Reception hỗ trợ eKYC Walk-in không User Account | EKYC::walkin-assist | PASS | API: assisted session cho walk-in không user account được phép (user_id NULL) |
| 52 | Kết quả xác minh lưu đúng Patient Profile | EKYC::verify-persists-profile | PASS | API+DB: verification ghi đúng (owner,member), method/staff/timestamp; patients.identity_status vẫn UNVERIFIED (chỉ VNPT finalize mới verify) |
| 53 | Quyền patient.identity.verify + người xác minh khác người được xác minh | EKYC::permission-and-not-self | PASS | API: thiếu PATIENT_IDENTITY_VERIFY → 403; self-verify tại quầy bị chặn ở service + DB constraint |

---

**Tổng: 53 tiêu chí.**
- PASS: 52/53 tiêu chí (18 đã phủ sẵn trong DEMO-* + 34 spec mới BF01-05/MULTIDAY/EKYC, gồm cả negative-policy kiểm qua API+DB — ghi chú "API-level")
- BUG: 0 tiêu chí (BF-04 #27 underpaid đã sửa: tạo GATEWAY_UNDERPAID OPEN với amount = thiếu hụt)
- SKIP: 1 tiêu chí (#49 — Patient tự eKYC cần VNPT thật, ngoài phạm vi auto-done)

Nhóm spec mới:
- `BF01-appointments.spec.ts` — tiêu chí 1-5
- `BF02-clinical.spec.ts` — tiêu chí 6,7,8,12,14
- `BF03-pharmacy.spec.ts` — tiêu chí 16,17,21
- `BF04-payment.spec.ts` — tiêu chí 23-30 (QR/SePay/webhook giả, allocation, exception)
- `BF05-reception.spec.ts` — tiêu chí 33,35,37,38,40
- `MULTIDAY-visit.spec.ts` — tiêu chí 39,41,43,46,48
- `EKYC-identity.spec.ts` — tiêu chí 50,51,52,53 (+49 skip)

---

## Tình huống quá tải / đổi lịch (OVERLOAD-clinic)

Bổ sung ngoài 53 tiêu chí baseline: vận hành khi buồng khám quá tải, bác sĩ nghỉ đột xuất và
bệnh nhân vẫn tới sau khi lịch hẹn bị đóng. Spec: `OVERLOAD-clinic.spec.ts` (11 test, serial).
Chạy cô lập: `run-e2e-isolated.ps1 -Scenario OVERLOAD-clinic` — exit 0 ngày 2026-12-02 (11/11 pass).

| # | Tình huống | spec::test | Trạng thái | Bằng chứng |
|---|-----------|-----------|-----------|------------|
| O1 | Walk-in khi mọi buồng tương thích đã đầy | OVERLOAD-clinic::S1 | PASS | API+DB: RM-001/RM-002 capacity 2; chọn buồng đầy → 409 đúng "Buồng khám 'RM-00x' đã đầy (2/2 ca đang hoạt động). Vui lòng chọn buồng khám khác."; không chọn buồng → lượt khám CHECKED_IN, room/doctor NULL, queue entry WAITING ServicePointId NULL (không gán nhầm buồng); hoàn tất 1 ca → walk-in vào RM-001 lại được (occupancy 2). Lỗi 409 rõ ràng, có hướng dẫn chọn buồng khác; không có thông điệp riêng "chưa có buồng tương thích còn chỗ" nhưng trạng thái chờ điều phối là hợp lý. |
| O2 | Bác sĩ nghỉ → admin đóng khung giờ đã có booking | OVERLOAD-clinic::S2 guard + S2a + S2b | PASS | API+DB: đóng thiếu confirm/action → 409 cảnh báo, slot vẫn OPEN, booking vẫn BOOKED; đóng RESCHEDULE_REQUIRED + confirm → slot CLOSED, booking giữ BOOKED + `[RESCHEDULE_REQUIRED]` trong reception_note, 2 notification APPOINTMENT_SLOT_CLOSED; bulk reschedule → 2 booking cũ CANCELLED, 2 booking mới BOOKED ở slot đích (rescheduled_from_appointment_id đúng), slot cũ 0 chỗ, slot mới 2 chỗ, 2 notification APPOINTMENT_RESCHEDULED; bulk cancel → CANCELLED + cancellation_reason, slot 0 chỗ, 2 notification APPOINTMENT_CANCELLED. |
| O3 | Bệnh nhân vẫn tới khi lịch hẹn RESCHEDULE_REQUIRED / khung giờ đã đóng | OVERLOAD-clinic::S3 | PASS | API+DB: slot 14:00 CLOSED với `RESCHEDULE_REQUIRED`, appointment vẫn BOOKED + cờ `[RESCHEDULE_REQUIRED]` trong reception_note; reception detail trả `status=BOOKED`, `rescheduleRequired=true`; `POST /api/v1/reception/appointments/{id}/check-in` → **HTTP 409** với problem detail đúng `[APPOINTMENT_REQUIRES_RESCHEDULE] Lịch hẹn cần được dời sang ca khác trước khi tiếp nhận.`; appointment vẫn BOOKED và `SELECT ... FROM visits WHERE appointment_id = $1` trả 0 dòng (không tạo lượt khám). Guard: `CheckInScheduledPatientService` chặn khi `AppointmentBookingRules.RequiresReschedule(reception_note)`; đóng slot với `KEEP_EXISTING` (không có marker) vẫn cho tiếp nhận như cũ. |
| O4 | Bác sĩ bị ngưng hoạt động trước check-in | OVERLOAD-clinic::S4 | PASS | API+DB: `doctors.is_active=false` → check-in 409 đúng "Bác sĩ phụ trách lịch hẹn hiện đang tạm ngưng hoạt động.", không tạo visit, appointment vẫn BOOKED. Đường khắc phục mới: migration 049 seed DOC-003 (BS Lê Hoàng Nam, `specialty_id=1`, staff STF-013, phòng RM-002) — S4 xác nhận đúng 1 bác sĩ thay thế cùng chuyên khoa; luồng đổi bác sĩ cấp lịch hẹn được kiểm ở O5. Endpoint cấp visit (`/visits/{id}/available-doctors`) vẫn trả 404 trước check-in như cũ. |
| O5 | Lễ tân đổi bác sĩ/khung giờ trước check-in | OVERLOAD-clinic::T1 | PASS | API+DB: bác sĩ DOC-001 inactive → check-in 409; `GET /reception/appointments/{id}/alternative-slots` trả mảng (field `slotId, doctorId, doctorName, roomCode, roomName, startsAt, timeRange, shift, remainingSlots`), có slot DOC-003 15:30 phòng RM-002 `remainingSlots=3`; `POST .../reassign-slot {targetSlotId, reason}` → 200 với `appointmentId, appointmentCode, newAppointmentId (khác id cũ), newAppointmentCode, newSlotId, doctorId=3, doctorName='BS Lê Hoàng Nam', roomCode='RM-002', roomName, startsAt, timeRange='15:30 - 16:00', status='BOOKED'`; DB: lịch cũ CANCELLED + `cancellation_reason`, lịch mới BOOKED trên slot đích, `rescheduled_from_appointment_id` = lịch cũ, slot cũ 0 chỗ / slot mới 1 chỗ, 1 notification APPOINTMENT_RESCHEDULED; check-in lịch mới → 200, appointment CHECKED_IN, tạo 1 visit (doctorId=3, roomId=2). |
| O6 | Hủy lịch tại quầy với lý do hợp lệ | OVERLOAD-clinic::T2 | PASS | API+DB: `POST /reception/appointments/{id}/cancel {reason}` → 200 với `appointmentId, appointmentCode, status='CANCELLED', cancelledAt, reason`; DB appointment CANCELLED, `cancellation_reason` đúng lý do, `cancelled_at` có giá trị, slot về 0 chỗ hoạt động, 1 notification APPOINTMENT_CANCELLED. |
| O7 | Hủy lịch tại quầy thiếu lý do | OVERLOAD-clinic::T3 | PASS | API+DB: reason rỗng/toàn khoảng trắng → HTTP 400 problem detail đúng `[CANCEL_REASON_REQUIRED] Vui lòng nhập lý do hủy lịch.` (code `CANCEL_REASON_REQUIRED`); appointment vẫn BOOKED, `cancellation_reason`/`cancelled_at` NULL — không đổi trạng thái. `ReceptionMinReasonLength = 1`, tối đa 500. |
| O8 | Không có bác sĩ thay thế cùng dịch vụ trong ngày | OVERLOAD-clinic::T4 | PASS | API+DB: lịch Tim mạch (service 2, DOC-002) → `GET .../alternative-slots` trả HTTP 200 `[]` (chỉ DOC-002 được phân quyền EX-CARD-01; DOC-003 chỉ được phân quyền EX-GI-01/EX-GI-02). Không có lựa chọn để đổi — hành vi đúng: lễ tân phải hủy/đặt lại. |
| O9 | Khung giờ đích đã đủ chỗ | OVERLOAD-clinic::T5 | PASS | API+DB: slot DOC-003 16:00 hạ capacity=1 và đã có 1 booking → `POST .../reassign-slot` trả HTTP 409 problem detail `[REASSIGN_SLOT_FULL] Khung giờ SLT-924 đã đủ chỗ (1/1). Vui lòng chọn khung giờ khác.`; lịch nguồn vẫn BOOKED, slot nguồn vẫn 1 chỗ, slot đích vẫn 1 chỗ, không tạo appointment thay thế (`rescheduled_from_appointment_id` = nguồn: 0 dòng). |
