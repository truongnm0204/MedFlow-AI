# Định nghĩa KPI — Bác sĩ, Lễ tân, Quản trị bệnh viện

Tài liệu này là nguồn sự thật duy nhất cho các chỉ số KPI trả về từ dashboard
(`/api/v1/doctor/kpi-dashboard`, `/api/v1/reception/kpi-dashboard`,
`/api/v1/admin/kpi-dashboard`). Mọi công thức dưới đây được cài đặt đúng như mô tả;
khi thay đổi công thức phải cập nhật tài liệu này trước.

## 1. Nguyên tắc chung

### 1.1. Đồng hồ server

- Mọi mốc thời gian dùng **giờ server** theo `HospitalClock` (`Asia/Ho_Chi_Minh`, UTC+7).
- Ngày `d` là khoảng nửa mở `[d 00:00, d+1 00:00)` theo giờ bệnh viện.
- `period=DAY` (mặc định): `date` là ngày cần xem (mặc định hôm nay theo server).
- `period=WEEK`: tuần ISO chứa `date`, từ **Thứ Hai 00:00** đến **Chủ Nhật 23:59:59**
  (range nửa mở `[Thứ Hai, Thứ Hai + 7 ngày)`).
- KPI chụp nhanh (snapshot) như “đang chờ”, “đang làm CLS” được đánh giá tại thời điểm
  gọi API, **không** phụ thuộc `period/date`. Các KPI tích lũy (số lượt, thời lượng,
  tỷ lệ, tiền) dùng đúng khoảng `period/date`.
- Trường `range.fromDate` / `range.toDate` trong response là ngày bệnh viện đã resolve;
  `generatedAtUtc` / `generatedAtLocal` là mốc sinh response.

### 1.2. Phân biệt 4 thực thể — chống đếm trùng

| Thực thể | Bảng nguồn | Ý nghĩa | Dùng cho KPI nào | Quy tắc chống đếm trùng |
|---|---|---|---|---|
| **Appointment** (lịch hẹn) | `appointments` | Một lượt đặt lịch cho một `examination_slots`; có thể chưa đến, đã hủy, vắng mặt | Lịch chưa check-in, mẫu số no-show, công suất đặt chỗ | Đếm `appointments.id`; **không** cộng Appointment với Visit. Mỗi Appointment tối đa một Visit (`uq_visits_appointment_id`). |
| **Visit** (lượt khám) | `visits` | Một lần bệnh nhân thực sự check-in và được khám; walk-in không có Appointment | Số lượt khám, walk-in vs hẹn, check-in theo giờ, hoàn tất, sử dụng phòng | Đếm `visits.id`; **không** đếm Queue Entry thay cho Visit. Một Visit có thể có nhiều Queue Entry (khám, CLS, quay lại). |
| **Queue Entry** (lượt xếp hàng) | `queue_entries` | Một ticket tại một điểm phục vụ/loại hàng đợi | Đang chờ, thời gian chờ, thời lượng khám, arrival class, Early Backfill/Late Recovery | Đếm `queue_entries.id` theo từng loại hàng đợi; khi cần “số ca” phải `DISTINCT visit_id`. Không cộng dồn nhiều Queue Entry của cùng Visit thành nhiều Visit. |
| **Payment** (thanh toán) | `payments` | Một giao dịch thu tiền; có thể phân bổ cho nhiều `visit_charges` | Doanh thu đã thu, số giao dịch, tiền mặt/QR | Đếm `payments.id` có `status='PAID'`; **không** cộng `visit_charges` hay `payment_allocations` để tính tiền (sẽ nhân bản). |

Quy ước trạng thái:

- Visit “hợp lệ” cho thống kê lượt khám: `status` khác `CANCELLED` và `NO_SHOW`.
- Visit “hoàn tất”: `status ∈ {COMPLETED, DONE}` **và** `completed_at` nằm trong khoảng.
- Appointment “hợp lệ”: `status` khác `CANCELLED`; no-show là `status = NO_SHOW`.
- Queue Entry “khám lâm sàng”: `queue_type` rỗng hoặc `EXAMINATION`/`RETURN_CONSULTATION`
  (không tính `DIAGNOSTIC` khi đếm chờ/khám).
- So sánh trạng thái không phân biệt hoa thường, chuẩn hóa theo
  `AppointmentBookingRules.NormalizeStatusKey`.

## 2. KPI Bác sĩ — `GET /api/v1/doctor/kpi-dashboard`

Phạm vi: đúng bác sĩ đang đăng nhập (`doctors.staff_id` của user), bệnh viện của bác sĩ.
`period/date` áp dụng cho các KPI tích lũy; snapshot luôn là hiện tại.

| Mã | Tên KPI | Công thức | Bảng nguồn | Phạm vi thời gian | Đơn vị | Cách phân biệt / chống trùng |
|---|---|---|---|---|---|---|
| `assignedPatients` | Số BN được phân bổ | `COUNT(DISTINCT visits.patient_id)` với `visits.assigned_doctor_id = bác sĩ`, `checked_in_at` trong kỳ, Visit hợp lệ | `visits` | Kỳ | bệnh nhân | Đếm bệnh nhân distinct, không đếm lượt. Walk-in và hẹn đều tính nếu được phân bổ. |
| `waitingNow` | Đang chờ (snapshot) | `COUNT(DISTINCT queue_entries.id)` loại khám, `queue_date = hôm nay`, `status ∈ {WAITING, READY}` và Visit liên kết thuộc bác sĩ | `queue_entries` + `visits` | Hiện tại | lượt xếp hàng | Mỗi ticket một lần; không đếm Queue Entry CLS. |
| `inDiagnosticsNow` | Đang làm CLS (snapshot) | Đếm `DISTINCT visit_id` của Visit thuộc bác sĩ đang `AWAITING_DIAGNOSTIC`/`AWAITING_RESULTS`, cộng Visit có Queue Entry `DIAGNOSTIC` hôm nay chưa `COMPLETED`/`CANCELLED` | `visits`, `queue_entries` | Hiện tại | lượt khám | Union theo `visit_id`, không cộng trùng Visit vừa chờ kết quả vừa có ticket CLS. |
| `averageConsultationMinutes` | Thời lượng khám trung bình | `AVG(queue_entries.completed_at − queue_entries.started_at)` cho Queue Entry khám của Visit thuộc bác sĩ, `started_at` trong kỳ, `completed_at >= started_at` | `queue_entries` | Kỳ | phút (1 chữ số thập phân) | Một mẫu = một Queue Entry khám hoàn tất. Không dùng `visits.checked_in_at → completed_at` (đó là thời gian cả hành trình). `null` nếu không có mẫu. |
| `averageWaitMinutes` | Thời gian chờ trung bình | `AVG((called_at ?? started_at) − arrived_at)` cho Queue Entry khám của Visit thuộc bác sĩ, `arrived_at` trong kỳ, mốc kết thúc `>= arrived_at` | `queue_entries` | Kỳ | phút (1 chữ số thập phân) | Mỗi Queue Entry là một mẫu chờ; không cộng thời gian chờ CLS. `null` nếu không có mẫu. |
| `completedInPeriod` | Hoàn tất trong kỳ/tuần | `COUNT(DISTINCT visits.id)` với `completed_at` trong kỳ, Visit thuộc bác sĩ (`assigned_doctor_id` hoặc `completed_by_doctor_id`), `status ∈ {COMPLETED, DONE}` | `visits` | Kỳ (tuần khi `period=WEEK`) | lượt khám | Một Visit một lần; không dùng Queue Entry. |
| `diagnosticOrderRatePercent` | Tỷ lệ chỉ định CLS | `100 × tử / mẫu`; tử = số Visit trong mẫu số có ít nhất một `diagnostic_orders` không `CANCELLED` và `selection_status <> DECLINED`; mẫu = số Visit `assigned_doctor_id = bác sĩ`, `checked_in_at` trong kỳ, hợp lệ | `visits`, `diagnostic_orders` | Kỳ | % (1 chữ số thập phân) | Tử đếm `DISTINCT visit_id`, không đếm số phiếu CLS. Mẫu số 0 → 0%. |
| `visitsByHour` | Số ca theo giờ | Gom `DISTINCT visit_id` theo giờ bệnh viện của `queue_entries.started_at` **sớm nhất trong kỳ** của Queue Entry khám; trả đủ 24 điểm `00`–`23` | `queue_entries` + `visits` | Kỳ | ca/giờ | Mỗi Visit chỉ vào một giờ (lần bắt đầu khám đầu tiên), tránh đếm lại ca quay lại nhiều lần. |

## 3. KPI Lễ tân — `GET /api/v1/reception/kpi-dashboard`

Phạm vi: bệnh viện của nhân viên lễ tân. `period/date` áp dụng cho toàn bộ bảng.
Danh sách `appointmentsAwaitingCheckIn` là snapshot theo kỳ đang xem (với kỳ hiện tại
tương đương “hôm nay”).

| Mã | Tên KPI | Công thức | Bảng nguồn | Phạm vi thời gian | Đơn vị | Cách phân biệt / chống trùng |
|---|---|---|---|---|---|---|
| `appointmentsAwaitingCheckIn` | Lịch chưa check-in | Đếm Appointment có `slot.starts_at` trong kỳ, `status` rỗng/`BOOKED`/`CONFIRMED`, và **không** có Visit liên kết hợp lệ (Visit khác `CANCELLED`/`NO_SHOW`) | `appointments` + `visits` | Kỳ | lịch hẹn | Đếm Appointment; một Appointment tối đa một Visit nên không nhân đôi. |
| `intakeCapacity.slotCapacity` | Công suất tiếp nhận — sức chứa | `SUM(examination_slots.capacity)` của slot trong kỳ, bệnh viện, `status = OPEN`, `capacity > 0` | `examination_slots` | Kỳ | chỗ | Slot là đơn vị cấu hình; không đếm appointment thay slot. |
| `intakeCapacity.bookedAppointments` | Công suất tiếp nhận — đã đặt | Đếm Appointment không `CANCELLED` trên các slot thuộc `slotCapacity` | `appointments` | Kỳ | lịch hẹn | Đếm Appointment; no-show vẫn đã chiếm chỗ nên vẫn tính. |
| `intakeCapacity.intakeVisits` | Công suất tiếp nhận — thực tế | Đếm `DISTINCT visits.id` có `checked_in_at` trong kỳ, Visit hợp lệ (gồm walk-in và hẹn) | `visits` | Kỳ | lượt khám | Đếm Visit, không đếm Queue Entry. |
| `intakeCapacity.utilizationPercent` | Công suất tiếp nhận — tỷ lệ | `100 × intakeVisits / slotCapacity`; `slotCapacity = 0` → 0%. Có thể > 100% nếu walk-in vượt slot | tính toán | Kỳ | % (1 chữ số thập phân) | Tử và mẫu cùng phạm vi bệnh viện/kỳ. |
| `earlyBackfillCount` | Số lượt Early Backfill | Đếm `DISTINCT audit_logs.entity_id` với `action = QUEUE_EARLY_ARRIVAL_BACKFILL`, `hospital_id` của bệnh viện, `occurred_at` (UTC) trong kỳ, và `change_data.actionMode = SAFE_BACKFILL` | `audit_logs` (`entity_id` = `queue_entries.id`) | Kỳ (mốc audit UTC quy đổi từ kỳ giờ bệnh viện) | sự kiện | Chỉ đếm `SAFE_BACKFILL`; loại `HOLD_FOR_SLOT`. Distinct theo Queue Entry để một ticket bị bấm nhiều lần không nhân đôi. |
| `lateRecoveryCount` | Số lượt Late Recovery | Đếm `DISTINCT queue_entries.id` có `arrival_class = LATE`, `queue_date` trong kỳ, thuộc Visit/Appointment của bệnh viện | `queue_entries` | Kỳ | lượt đến muộn | Mỗi ticket một lần. Không suy ra từ giờ; dùng đúng phân loại server đã lưu khi check-in (`QueueArrivalClassifier`). |
| `dueAppointments` | Lịch đã đến hạn | Đếm Appointment có slot trong kỳ, `slot.starts_at < thời điểm gọi API`, `status` khác `CANCELLED` | `appointments` | Kỳ | lịch hẹn | Mẫu số no-show; không tính lịch tương lai. |
| `noShowAppointments` | Số lịch vắng mặt | Đếm Appointment trong `dueAppointments` có `status = NO_SHOW` | `appointments` | Kỳ | lịch hẹn | Chỉ trạng thái đã được job/UC ghi nhận; **không** suy no-show từ việc quá giờ (ADR 0004). |
| `noShowRatePercent` | Tỷ lệ No-show | `100 × noShowAppointments / dueAppointments`; mẫu 0 → 0% | tính toán | Kỳ | % (1 chữ số thập phân) | Tử là tập con của mẫu; không cộng no-show vào arrival breakdown. |
| `walkInVisits` | Walk-in | Đếm Visit có `appointment_id IS NULL`, `checked_in_at` trong kỳ, hợp lệ | `visits` | Kỳ | lượt khám | Đếm Visit; không tính Queue Entry. |
| `scheduledVisits` | Có hẹn | Đếm Visit có `appointment_id IS NOT NULL`, `checked_in_at` trong kỳ, hợp lệ | `visits` | Kỳ | lượt khám | `walkInVisits + scheduledVisits` = tổng lượt check-in hợp lệ. |
| `arrivalBreakdown` | Đúng giờ / sớm / muộn | Đếm `DISTINCT queue_entries.id` khám theo `arrival_class`: `EARLY`, `ON_TIME_OR_GRACE`, `LATE`; `queue_date` trong kỳ; chỉ ticket gắn Visit/Appointment bệnh viện | `queue_entries` | Kỳ | lượt xếp hàng | Ba nhóm loại trừ lẫn nhau. Không gồm `WALK_IN` (đã phản ánh ở `walkInVisits`) và **không** gộp no-show vào đây. |
| `checkInsByHour` | Check-in theo giờ | Gom `DISTINCT visits.id` theo giờ bệnh viện của `checked_in_at`, Visit hợp lệ; trả đủ 24 điểm `00`–`23` | `visits` | Kỳ | lượt/giờ | Mỗi Visit một giờ; không đếm Queue Entry. |
| `paymentsCollected.count` | Thu tiền — số giao dịch | Đếm `payments.id` có `status = PAID`, `paid_at` trong kỳ, Visit thuộc bệnh viện | `payments` | Kỳ | giao dịch | Đếm Payment; không đếm Charge/Allocation. |
| `paymentsCollected.totalAmount` | Thu tiền — tổng | `SUM(payments.amount)` của tập trên | `payments` | Kỳ | VND | Không join `visit_charges` để tránh nhân bản. |
| `paymentsCollected.cashAmount` | Thu tiền — tiền mặt | Tổng `amount` của tập trên với `payment_method = CASH` | `payments` | Kỳ | VND | Phân rã theo phương thức, tổng các nhóm = `totalAmount`. |
| `paymentsCollected.vietQrAmount` | Thu tiền — VietQR | Tổng `amount` của tập trên với `payment_method = VIETQR` | `payments` | Kỳ | VND | Như trên. |
| `paymentsCollected.otherAmount` | Thu tiền — khác | `totalAmount − cashAmount − vietQrAmount` | `payments` | Kỳ | VND | Như trên. |

## 4. KPI Quản trị bệnh viện — `GET /api/v1/admin/kpi-dashboard`

Phạm vi: bệnh viện của quản trị viên. `period/date` áp dụng cho cả hai nhóm KPI.

| Mã | Tên KPI | Công thức | Bảng nguồn | Phạm vi thời gian | Đơn vị | Cách phân biệt / chống trùng |
|---|---|---|---|---|---|---|
| `roomUtilization.activeRooms` | Phòng đang hoạt động | Đếm `hospital_rooms.id` của bệnh viện có `status = ACTIVE` | `hospital_rooms` | Cấu hình hiện tại | phòng | Đếm phòng; không đếm slot/visit. |
| `roomUtilization.roomsUsed` | Phòng có sử dụng | Đếm `DISTINCT visits.examination_room_id` với `checked_in_at` trong kỳ, Visit hợp lệ, phòng thuộc bệnh viện | `visits` + `hospital_rooms` | Kỳ | phòng | Một phòng dùng nhiều lượt chỉ tính một; không đếm Queue Entry. |
| `roomUtilization.utilizationPercent` | Mức sử dụng phòng khám | `100 × roomsUsed / activeRooms`; mẫu 0 → 0% | tính toán | Kỳ | % (1 chữ số thập phân) | Tử là tập con của mẫu. |
| `doctorCapacity.activeDoctors` | Bác sĩ đang hoạt động | Đếm Doctor `is_active = true` và Staff `status = ACTIVE` thuộc bệnh viện | `doctors` + `staff` | Cấu hình hiện tại | bác sĩ | Đếm Doctor; không đếm slot/staff trùng. |
| `doctorCapacity.doctorsWithSlots` | Bác sĩ có ca | Đếm `DISTINCT examination_slots.doctor_id` trong kỳ, `status = OPEN` | `examination_slots` | Kỳ | bác sĩ | Một bác sĩ nhiều slot chỉ tính một. |
| `doctorCapacity.slotCapacity` | Công suất bác sĩ | `SUM(examination_slots.capacity)` của slot trong kỳ, `status = OPEN`, `capacity > 0`, bác sĩ thuộc bệnh viện | `examination_slots` | Kỳ | chỗ | Slot là đơn vị cấu hình công suất. |
| `doctorCapacity.bookedAppointments` | Công suất bác sĩ — đã đặt | Đếm Appointment không `CANCELLED` trên các slot thuộc `slotCapacity` | `appointments` | Kỳ | lịch hẹn | Đếm Appointment. |
| `doctorCapacity.slotUtilizationPercent` | Công suất bác sĩ — tỷ lệ | `100 × bookedAppointments / slotCapacity`; mẫu 0 → 0% | tính toán | Kỳ | % (1 chữ số thập phân) | Tử/mẫu cùng tập slot. |
| `doctorCapacity.completedVisits` | Lượt hoàn tất | Đếm `DISTINCT visits.id` có `completed_at` trong kỳ, `status ∈ {COMPLETED, DONE}`, bác sĩ thuộc bệnh viện | `visits` | Kỳ | lượt khám | Một Visit một lần; không dùng Queue Entry. |
| `doctorCapacity.completedVisitsPerDoctor` | Lượt hoàn tất / bác sĩ | `completedVisits / activeDoctors`; mẫu 0 → 0 | tính toán | Kỳ | lượt/bác sĩ (1 chữ số thập phân) | Chỉ chia cho bác sĩ đang hoạt động. |

## 5. Định nghĩa nghiệp vụ cho dữ liệu hiện có

### 5.1. Early Backfill

- **Bản chất**: lễ tân chủ động cho bệnh nhân đến sớm vào hàng đợi sẵn sàng khi còn
  khoảng trống an toàn trước lịch hẹn được bảo vệ kế tiếp (UC28, ADR 0014).
- **Nguồn tin cậy**: `audit_logs.action = 'QUEUE_EARLY_ARRIVAL_BACKFILL'` kèm
  `change_data.actionMode = 'SAFE_BACKFILL'`; `entity_type = 'QUEUE_ENTRY'`,
  `entity_id` là `queue_entries.id`.
- **Không dùng**: `queue_entries.backfilled_at` làm nguồn duy nhất vì trường này bị xóa khi
  `HOLD_FOR_SLOT`, `SKIPPED` hoặc khôi phục lượt; audit giữ lịch sử đầy đủ.
- **Một lượt** = một `entity_id` distinct trong kỳ; nhiều thao tác trên cùng ticket không
  nhân đôi.

### 5.2. Late Recovery

- **Bản chất**: bệnh nhân có hẹn đến muộn quá ân hạn (`grace_minutes`) nhưng vẫn được
  giữ số thứ tự và xếp theo giờ check-in thực tế, sau các lịch hẹn đúng giờ (ADR 0016).
- **Nguồn tin cậy**: `queue_entries.arrival_class = 'LATE'` do `QueueArrivalClassifier`
  ghi lúc check-in; `queue_date` trong kỳ. Trạng thái ticket hiện tại
  (`WAITING/READY/CALLED/IN_PROGRESS/COMPLETED/SKIPPED`) không làm thay đổi việc đã từng
  đến muộn, nhưng ticket `CANCELLED` + `presence_status = NOT_ARRIVED` (no-show tự động)
  không có `arrival_class = LATE` nên không bị tính.
- **Một lượt** = một `queue_entries.id` distinct; không đếm theo Queue Entry CLS.

### 5.3. No-show

- **Bản chất**: lịch hẹn đã quá hạn nhưng bệnh nhân không đến; hệ thống chỉ ghi nhận
  `appointments.status = 'NO_SHOW'` qua UC xử lý vắng mặt/job tự động (ADR 0004, 0055).
- **Không suy diễn** từ `slot.starts_at < now` tại tầng đọc: lịch `BOOKED` quá giờ vẫn là
  `BOOKED` cho tới khi UC/job ghi nhận.
- **Mẫu số**: `dueAppointments` = lịch không hủy, slot trong kỳ, slot đã bắt đầu.
  **Tử số**: các lịch đó có `status = NO_SHOW`.
- No-show là KPI của **Appointment**, tách khỏi `arrivalBreakdown` của Queue Entry.

## 6. Hợp đồng API (tham chiếu cho FE)

- `GET /api/v1/doctor/kpi-dashboard?period=DAY|WEEK&date=yyyy-MM-dd` — role `DOCTOR`.
- `GET /api/v1/reception/kpi-dashboard?period=DAY|WEEK&date=yyyy-MM-dd` — role
  `RECEPTION` hoặc `HOSPITAL_ADMIN`.
- `GET /api/v1/admin/kpi-dashboard?period=DAY|WEEK&date=yyyy-MM-dd` — role `HOSPITAL_ADMIN`.
- `period` rỗng = `DAY`; `date` rỗng = hôm nay theo giờ server. `period` khác
  `DAY`/`WEEK` trả `400`.
- Response chứa `range` (`fromDate`, `toDate`, `period`, `generatedAtUtc`,
  `generatedAtLocal`) và `stats` với đúng các mã KPI ở trên.
