# MedFlowAI E2E survey — patient care journey (DEMO-01..07)

Status: **static survey only**. No app was started, no Playwright run, no database created or written.
Sources read: `medflow-ai-frontend/src`, `medflow-ai-backend/src`, `database/migrations`, `docs/decisions`.

---

## 0. Scenario ID mapping (read first)

`DEMO-01..07` is **not defined anywhere in this repository** (grep over all branches, tracked files,
`docs/`, `database/`). The task brief only names the IDs. The mapping below is therefore a
**derived assumption** based on the implemented journey; adjust the section headers if the
coordinator has a canonical list.

| ID | Scenario | Journey steps |
|---|---|---|
| DEMO-01 | Patient books an appointment online (doctor mode) | 1 |
| DEMO-02 | Reception checks in a scheduled appointment | 2 |
| DEMO-03 | Reception registers a walk-in + routes doctor/room | 2–4 |
| DEMO-04 | Doctor calls, examines, orders CLS | 5–6 |
| DEMO-05 | Patient pays CLS; diagnostic receives/executes/enters result | 6–7 |
| DEMO-06 | Doctor reviews results, diagnoses, prescribes, finalizes visit | 8 (clinical) |
| DEMO-07 | Pharmacy dispenses; reception does administrative check-out | 8 (pharmacy + financial close) |

The **8-step outpatient flow** is defined in §3 and each step points back to a DEMO scenario.

---

## 1. Environment and baseline seed data

### 1.1 Fresh database

`database/scripts/reset-dev-db.ps1` is the supported builder:

```powershell
pwsh database/scripts/reset-dev-db.ps1 -Database medflow_e2e
```

- Applies every `database/migrations/0*.sql` except `001_*` (001 is backend refresh-token DDL,
  not part of the v4.1 schema chain) into a template DB, then clones it.
- Requires the `medflow-postgres` Docker container (`docker compose up -d postgres`).
- Rebuilds are idempotent/destructive: `DROP DATABASE ... WITH (FORCE)`.

### 1.2 Accounts (from `003_v41_priority1_seed.sql`)

Password for **all** LOCAL demo users: `Demo@12345`.

| Role | Emails | Notes |
|---|---|---|
| PATIENT | `patient01@medflow.test`, `patient02@medflow.test` | patient01 = Nguyễn Văn An (`PAT-0001`) |
| DOCTOR | `doctor01@medflow.test`, `doctor02@medflow.test` | doctor01 = BS Nguyễn Minh Đức (`DOC-001`, Tiêu hóa) |
| RECEPTION | `reception01@medflow.test`, `reception02@medflow.test` | needed for `PAYMENT_COLLECT`, `VISIT_ADMIN_CHECKOUT` |
| DIAGNOSTIC_STAFF | `diagnostic_staff01@medflow.test`, `diagnostic_staff02@medflow.test` | 2 accounts required for two-person verification |
| PHARMACY_STAFF | `pharmacy_staff01@medflow.test`, `pharmacy_staff02@medflow.test` | |
| HOSPITAL_ADMIN | `hospital_admin01@medflow.test`, `hospital_admin02@medflow.test` | |
| SYSTEM_ADMIN | `system_admin01@medflow.test`, `system_admin02@medflow.test` | |

`reception01@medflow.test` must exist **before** migrations `024`/`027` run because they
conditionally grant `PAYMENT_COLLECT` / `QUEUE_ENROLL` only when that seed row exists.

### 1.3 Static IDs the current seeds rely on

| Entity | Seed value |
|---|---|
| Hospital | id `1`, code `HOS-DEMO-01` |
| Departments | `1` OPD, `2` GI (Tiêu hóa), `3` CARD, `4` DIA, `5` PHA, `6` ADM |
| Doctors | `1` DOC-001 / service `1` EX-GI-01 / room `1` RM-001; `2` DOC-002 / service `2` EX-CARD-01 / room `3` RM-003 |
| Rooms | `1`–`4` EXAMINATION, `5`–`10` DIAGNOSTIC |
| Services | `1`–`4` EXAMINATION; `5`–`10` DIAGNOSTIC (`DIA-CBC`, `DIA-US`, `DIA-ECG`, `DIA-HP`, `DIA-GLU`, `DIA-XRAY`) |
| Queue service points | `1`–`2` DOCTOR, `3`–`8` DIAGNOSTIC (service 5..10), `9`–`10` RECEPTION |
| Examination slots | `003` seeds 10 dated **2026-10-15..28**; `006` re-seeds `CURRENT_DATE+1..+14`; `009` re-seeds `CURRENT_DATE..+30` matching doctor duty days |
| Medicines / batches | `1`–`10`, batches `LOT-DEMO-001..010` with 170–186 on hand, expiry 2028-12-31 |
| Prescriptions | 10 seeded (`RX-...`), 10 items; 10 seeded visits/medical records are **COMPLETED Oct-2026 history** |

**Risk:** seeds 006/009 build slots relative to DB creation date, so a DB built today has usable
future slots, while a 2-week-old DB does not. Reset the e2e DB per test run (or per day).

### 1.4 Demo clock — PENDING

- The `feat/demo-clock` branch only adds server-time usage in FE; **no `PUT /api/v1/dev/clock`
  endpoint and no `set-demo-clock.ps1` exist on `develop` or in this worktree**.
- All business dates go through `HospitalClock` / `TimeProvider` (`Asia/Ho_Chi_Minh`). Once the
  clock PR lands, checking in a booked appointment on the appointment date will be deterministic.
- Until then, DEMO-02/04/05/07 that assert "today" are **time-sensitive**. `e2e/fixtures/clock.ts`
  targets the expected `PUT /api/v1/dev/clock` contract and fails loudly with a "pending merge"
  message on 404.

---

## 2. Selector inventory (data-testid)

Frontend routes/guards: `medflow-ai-frontend/src/app/router/{app-router,guards}.tsx`.
267 `data-testid` occurrences exist, but they are concentrated in diagnostic/doctor/reception
components. **Booking, payment, pharmacy, auth, home and most reception pages have none.**

| Feature | testids present (non-test files) | Verdict |
|---|---|---|
| appointment | `unread-badge` only (`notification-bell-popover.tsx`) | **NO testids** for booking flow |
| payment | none | **NO testids** |
| pharmacy | none | **NO testids** |
| auth / home | none | **NO testids** |
| reception | `checkin-success-view`, `examination-ticket-qr`, `examination-ticket-slip-qr`, `reception-stat-${key}`, `stat-skeleton-${key}`, `selected-summary`, `return-to-doctor-outcome-preview`, `decline-*`, `patient-code` | partial; pages rely on roles/labels |
| doctor | `primary-diagnosis`, `diagnostic-result-detail-panel`, `diagnostic-result-not-ready`, `diagnostic-result-card-${orderCode}`, `tracking-stat-${key}`, `summary-order-${orderCode}`, `diagnostic-review-*`, `review-diagnostic-*`, `tracking-*`, `create-prescription-error` | partial; workspace forms have none |
| diagnostic | dense: `worklist-row-${orderCode}`, `review-order-row-${orderCode}`, `receive-order-row-${orderCode}`, `execution-order-row-${orderCode}`, `result-entry-order-row-${orderCode}`, `row-action-*`, `detail-btn-*`, `*-stat-card-${id}`, `confirm-order-form`, `receive-patient-form`, `execution-${mode}-form`, `result-entry-form`, `execution-start-button`, `execution-complete-button`, etc. | best-covered flow |
| patient | `journey-slip`, `journey-slip-qr` | partial |

**Action items are listed per scenario and consolidated in §6.**

---

## 3. The 8-step outpatient flow

| # | Step (VN) | Roles | FE route(s) | Primary endpoints (controller.action) |
|---|---|---|---|---|
| 1 | Đặt lịch hẹn trực tuyến | PATIENT | `/booking`, `/doctors`, `/appointment/doctors/:doctorId/booking`, `/appointment/review`, `/appointment/confirmation/:appointmentId` | `GET /hospitals`, `GET /doctors`, `GET /examination-services`, `GET /appointments/available-slots`, `GET /appointments/review-preview`, `POST /appointments` (`AppointmentsController.GetAvailableSlots/GetReviewPreview/Create`) |
| 2 | Tiếp đón / check-in | RECEPTION | `/reception/patients`, `/reception/walk-in`, `/reception/queue` | `GET /reception/patients/search`, `POST /reception/appointments/{idOrCode}/check-in` (`ReceptionCheckInController.CheckIn`), `POST /reception/visits/walk-in` (`ReceptionWalkInVisitController.CreateWalkInVisit`) |
| 3 | Thu phí khám | RECEPTION / PATIENT | `/reception/queue` (cash modal), `/payments/visits/:visitIdOrCode` | `GET /visits/{id}/charges` (`VisitChargesController.GetCharges`), `POST /reception/visits/{id}/payments/cash` (`VisitCashPaymentsController.CollectCash`), `POST /patients/visits/{id}/payments/qr` (`VisitQrPaymentsController.Create`) |
| 4 | Phân bổ bác sĩ & buồng | RECEPTION | `/reception/routing?visitId=`, `/reception/assign-room?visitId=` | `GET/PUT /reception/visits/{id}/available-doctors|doctor` (`VisitDoctorAssignmentController`), `GET/PUT /reception/visits/{id}/available-rooms|examination-room` (`VisitsController`) |
| 5 | Hàng đợi & gọi số | RECEPTION / DOCTOR | `/reception/queue`, `/doctor/assigned-queue` | `GET /reception/examination-queue` (`ExaminationQueueController.GetExaminationQueue`), `POST /queue/service-points/{id}/call-next` (`QueueCallNextController.CallNextPatient`), `PATCH /reception/examination-queue/entries/{id}/status` (`ExaminationQueueController.UpdateStatus`) |
| 6 | Khám lâm sàng & chỉ định CLS | DOCTOR | `/doctor/consultation/:visitIdOrCode` (+ `/diagnosis`, `/diagnostic-orders`, `/complete`) | `GET/POST /doctor/consultation/{id}` (`DoctorConsultationController.GetWorkspace/OpenWorkspace`), `POST .../clinical-examination` (`RecordClinicalExamination`), `POST .../diagnostic-orders` (`CreateDiagnosticOrder`), `POST .../handoff-to-diagnostic` (`HandoffToDiagnostic`) |
| 7 | Thanh toán + thực hiện CLS + nhập KQ | PATIENT / DIAGNOSTIC_STAFF | `/payments/visits/:id`, `/diagnostic/orders/review`, `/diagnostic/orders/receive`, `/diagnostic/orders/execution`, `/diagnostic/results` | `POST /diagnostic/orders/{id}/confirm` (`DiagnosticOrdersController.ConfirmOrder`), `POST /diagnostic/orders/{id}/receive` (`DiagnosticPatientReceiveController.ReceivePatient`), `POST /diagnostic/orders/{id}/start|complete` (`DiagnosticServiceExecutionController`), `POST /diagnostic/orders/{id}/result` (`DiagnosticResultsController.EnterResult`) + `.../result/verify` |
| 8 | Kết luận, kê đơn, cấp thuốc, check-out | DOCTOR / PHARMACY_STAFF / RECEPTION | `/doctor/consultation/:id/diagnostic-results`, `/diagnosis`, `/prescription`, `/complete`; `/pharmacy/...`; `/reception/queue` (check-out modal) | `POST /doctor/consultation/{id}/diagnostic-results/review`, `.../diagnosis` (`RecordDiagnosis`), `PUT .../prescription` (`CreatePrescription`), `POST .../complete` (`CompleteVisit`); `GET/POST /pharmacy/prescriptions/{id}/prepare`, `.../fefo-batches`, `.../dispense`; `GET/POST /reception/visits/{id}/check-out` (`VisitAdministrativeCheckoutController.GetStatus/Checkout`) |

Cross-cutting: realtime hub `/hubs/clinical` (`ClinicalRealtimeHub`) pushes queue/payment changes;
tests must not depend on it — reload/refetch instead.

---

## 4. Per-scenario survey

### DEMO-01 — Online booking (doctor mode)

**FE routes**

| Route | Page |
|---|---|
| `/booking` (alias `/appointment/book`) | `BookingEntryPage` |
| `/doctors` (alias `/appointment/doctors`) | `DoctorSearchPage` |
| `/appointment/doctors/:doctorId/booking` (alias `/doctors/:doctorId/booking`) | `AppointmentSlotBookingPage` |
| `/appointment/review` (alias `/appointments/review`) | `AppointmentReviewPage` |
| `/appointment/confirmation/:appointmentId` | `AppointmentConfirmationPage` |

**Key UI / selectors**

- No `data-testid` on any of these pages. Verified role/label selectors:
  - hospital: `getByRole('radio').first()` (hospital card), booking mode: `getByRole('button', { name: /Khám theo Bác sĩ/ })`, CTA text `Chọn bác sĩ →`; service mode `Khám theo Dịch vụ`.
  - doctor grid: button `Đặt khám ngay` (primary) / `Xem hồ sơ`; detail modal CTA `Xem lịch & Đặt khám ngay`; search box placeholder `Tìm kiếm theo tên bác sĩ, học hàm, chuyên khoa khám bệnh...`.
  - slot page: `listbox` name `Danh sách ngày khám trong tuần`; `radiogroup` name `Hồ sơ người thăm khám`; `radiogroup` name `Chọn ca khám dịch vụ` (service mode); slot section `section[aria-labelledby="section-slot-heading"]`, slot buttons `aria-pressed`; reason textbox label `Lý do khám / Triệu chứng ban đầu`; footer CTA `Tiếp tục: Soát xét Đặt lịch`.
  - review page: four cards `aria-label` `1. Thông tin người bệnh`, `2. Thời gian khám và địa điểm tiếp nhận`, `3. Chi phí dịch vụ niêm yết`, `Chính sách tiếp đón...`; CTA `Xác nhận Đặt khám & Cấp Số Thứ Tự`.
  - confirmation: `region` name `Thông báo đặt lịch thành công`, `region` name `Số thứ tự giữ trước`; links `Tải phiếu hẹn (PDF) / In phiếu`, `Xem chi tiết lịch hẹn`, `Về danh sách Lịch hẹn của tôi`.
- Existing Playwright suite (`medflow-ai-frontend/e2e/booking.spec.ts`) proves all of the above work against the current UI.

**API mapping**

| FE action | Endpoint | Controller.action | Auth |
|---|---|---|---|
| Load hospitals | `GET /api/v1/hospitals` | `HospitalsController.GetHospitals` | anonymous |
| Search doctors | `GET /api/v1/doctors?...` | `DoctorsController.GetDoctors` | anonymous |
| Load slots/dates | `GET /api/v1/appointments/available-slots` | `AppointmentsController.GetAvailableSlots` | PATIENT |
| Review preview | `GET /api/v1/appointments/review-preview` | `AppointmentsController.GetReviewPreview` | PATIENT |
| Confirm booking | `POST /api/v1/appointments` → 201 | `AppointmentsController.Create` | PATIENT, rate-limited `appointment-write` |

**Guards / failure behavior**

| Condition | Result |
|---|---|
| Unauthenticated `POST /appointments` | 401; FE redirects `/login?returnUrl=...` (`RequireAuth`/axios 401 refresh) |
| Staff token on patient endpoint | 403 (`[Authorize(Roles = Patient)]`) |
| Slot at capacity | 409 `Khung giờ khám vừa hết chỗ...` (`AppointmentBookingRules.EnsureSlotHasCapacityAsync`); UI `role="alert"` banner `Không thể đặt thêm lịch khám trong ngày ...` / toast |
| Active appointment already exists that day | 409 `Bệnh nhân đã có lịch khám đang hoạt động trong ngày này...`; FE blocks before navigation and shows `#booking-conflict-alert` |
| Slot started / lead-time / booking window | 400 `Khung giờ khám đã bắt đầu hoặc đã qua...`, `Chỉ được đặt lịch trước giờ khám tối thiểu N giờ`, `Chỉ được đặt lịch trong vòng N ngày tới` |
| Slot not OPEN | 409 `Khung giờ khám không còn mở để đặt lịch.` |

**Required seed:** hospital 1; doctors 1–2; services 1–2 (`allows_online_booking = TRUE`, price
rows); OPEN `examination_slots` in the next 14–30 days for doctor 1/service 1/room 1; patient01
with no active same-day appointment/visit. `006`/`009` provide the slots at DB-build time.

**Testid status:** none. **Action item:** add `data-testid` to hospital card, booking-mode buttons,
doctor card CTA, date/slot buttons, reason textarea, review CTA, confirmation code/STT.

---

### DEMO-02 — Scheduled check-in at reception

**FE routes:** `/reception` → `/reception/patients` (search + check-in modal) and `/reception/queue`.

**Key UI / selectors**

- No page-level testid. Verified:
  - search box placeholder `Tra cứu theo Mã BN (BN-...), Số CCCD, Số điện thoại hoặc Họ tên bệnh nhân...`; row action button `Tiếp nhận` (only when appointment status `BOOKED` and it is today).
  - check-in dialog `role=dialog aria-labelledby="checkin-modal-title"`; reason textarea placeholder `Ví dụ: Tái khám cao huyết áp định kỳ...`; priority buttons (`Bình thường` / `Người cao tuổi` / `Thai phụ` — labels from priorities data); mandatory checkboxes `Đã đối chiếu thông tin CCCD / VNeID trùng khớp *`, insurance checkbox; CTA `Xác nhận Check-in & Cấp STT`.
  - success view: `data-testid="checkin-success-view"`; buttons `In phiếu tiếp nhận (STT)`, `Hoàn tất & Đóng`.
  - ticket: `data-testid="examination-ticket-qr"`, `data-testid="examination-ticket-slip-qr"`.
  - queue page: `data-testid="reception-stat-${key}"`; page actions have no testids but service-point cards expose aria-labels (`Gọi bệnh nhân tiếp theo tại ${roomCode}`, `Thu tiền mặt cho ${patientName}`, `Check-out hành chính cho ${patientName}`, ...).

**API mapping**

| FE action | Endpoint | Controller.action |
|---|---|---|
| Patient search | `GET /reception/patients/search?query=...` | `ReceptionPatientSearchController.Search` |
| Check-in | `POST /reception/appointments/{idOrCode}/check-in` | `ReceptionCheckInController.CheckIn` |
| Check-in result / ticket | `GET /reception/appointments/{id}/check-in-result`, `GET/POST /reception/visits/{id}/ticket[/print]` | `ReceptionCheckInController.GetCheckInResultByAppointment`, `ReceptionVisitsController.GetExaminationTicket/PrintExaminationTicket` |
| Queue board | `GET /reception/examination-queue` | `ExaminationQueueController.GetExaminationQueue` |

**Guards / failure behavior** (`CheckInScheduledPatientService`)

- `409` cancelled / `NO_SHOW` / already completed / already checked in.
- `409` `Chưa đến ngày hẹn khám, chỉ có thể check-in trong ngày diễn ra lịch hẹn.` or `Lịch hẹn đã quá ngày khám...` — **this is why the demo clock matters**.
- `409` doctor inactive; `409` appointment has no valid slot/service; `409` patient already has an unfinished visit today.
- Priority: only `NORMAL` / `ELDERLY` / `PREGNANT`; `URGENT` rejected 400; elevated priority requires `priorityVerificationConfirmed`.
- Wrong role → 403 (`ReceptionCheckInController` allows RECEPTION / HOSPITAL_ADMIN / SYSTEM_ADMIN).

**Required seed:** an appointment for **today** for patient01 + doctor1/service1/slot in `BOOKED`
state; patient `PAT-0001`; reception01. With a fresh DB no appointment is today's, so tests must
create one (booking flow or DB fixture) and set the clock to its date.

**Testid status:** success view + QR only. **Action item:** testids for search row, check-in dialog, reason field, priority buttons, CTA, ticket container.

---

### DEMO-03 — Walk-in registration + routing

**FE routes:** `/reception/patients` (pick/create patient) → `/reception/walk-in` → `/reception/routing?visitId=` → `/reception/assign-room?visitId=` → `/reception/queue`.

**Key UI / selectors**

- No page-level testid. Verified labels/ids:
  - patient search/result as DEMO-02; create-patient modal has `aria-label="Tạo hồ sơ bệnh nhân"`, `aria-label="Tạo hồ sơ không xác minh"`.
  - walk-in page heading `Đăng ký Khám Vãng lai tại Quầy (SCR-REC-06)`; priority label `Mức độ ưu tiên lâm sàng (Clinical Priority) *`; `select#departmentSelect` (`Khoa khám tiếp nhận *`); `select#serviceSelect` (`Dịch vụ khám yêu cầu *`, disabled until department); `textarea#reasonForVisit` (`Lý do đến khám / Triệu chứng lâm sàng sơ bộ *`); symptom pill buttons; payment method buttons `Quét mã VietQR tại quầy lễ tân` / `Chuyển sang Quầy thu ngân tầng 1`; CTA `Tạo lượt khám & Chuyển sang phân buồng`.
  - success modal: `data-testid` absent; buttons `In phiếu tiếp nhận`, `Phân buồng khám`.
  - routing: `radiogroup` name `Danh sách bác sĩ`, status text `selected-summary` (testid), CTA `Xác nhận phân bổ bác sĩ` (aria-label), then `Gán buồng khám`.
  - assign-room: `radiogroup` name `Danh sách buồng khám`; CTA `Xác nhận gán buồng khám`; success text `Đã gán buồng khám ... — số thứ tự N`.

**API mapping**

| FE action | Endpoint | Controller.action |
|---|---|---|
| Walk-in catalog | `GET /reception/walk-in/catalog` | `ReceptionWalkInVisitController.GetWalkInCatalog` |
| Create visit | `POST /reception/visits/walk-in` | `ReceptionWalkInVisitController.CreateWalkInVisit` |
| Assign doctor | `GET /reception/visits/{id}/available-doctors`, `PUT .../doctor` | `VisitDoctorAssignmentController` |
| Assign room | `GET /reception/visits/{id}/available-rooms`, `PUT .../examination-room` | `VisitsController` |
| Collect exam fee (cash) | `GET /reception/visits/{id}/charges`, `POST .../payments/cash` | `VisitChargesController.GetCharges`, `VisitCashPaymentsController.CollectCash` |

**Guards / failure behavior**

- `409` `Bệnh nhân đang có một lượt khám khác chưa hoàn tất trong ngày hôm nay.` (walk-in duplicate, `CreateWalkInVisitService`).
- `409` doctor inactive / service unavailable / pricing ambiguous; `400` validation for department/service/reason/priority.
- Room assignment: only compatible + capacity rooms returned; empty list → `Chưa có buồng khám tương thích còn chỗ.`; concurrent grab → 409.
- Cash: `PAYMENT_COLLECT` permission required (`MissingPaymentCollectPermissionMessage` → 403); cash requires `collected_by_staff_id` + `idempotency_key` (DB constraint).
- Walk-in payment choice `CASHIER` only records intent; no money is collected on this page.

**Required seed:** department 2 (GI) + examination service 1 + price; doctor 1 authorized; active
rooms 1–2 (EXAMINATION) with free capacity; `queue_service_points` 1; patient01 without an active
visit. For cash collection: reception01 must have `PAYMENT_COLLECT` (seed grants it when the
reception01 row exists during migration 024).

**Testid status:** only `selected-summary`. **Action item:** testids for walk-in selects/CTA/success, assign-doctor buttons, room cards.

---

### DEMO-04 — Doctor calls patient, consults, orders CLS

**FE routes:** `/doctor` → `/doctor/assigned-queue` → `/doctor/consultation/:visitIdOrCode` (subroutes `/clinical-examination`, `/diagnostic-orders`, `/diagnosis`, `/medical-history`).

**Key UI / selectors**

- No workspace-level testid. Verified:
  - assigned queue: search placeholder `Tìm tên, mã BN, số phiếu...`; service-point card button `Gọi bệnh nhân tiếp theo` (aria-label includes room code); table columns `Số TT`, `Bệnh nhân`, `Lý do khám / Triệu chứng`, ...
  - consultation: action card heading `Thao tác lâm sàng được phép (UC31–UC38)`; buttons inside are label-driven (from action catalog, e.g. `Bắt đầu khám lâm sàng`, `Ghi nhận khám lâm sàng`, `Chỉ định cận lâm sàng`, `Kết luận & hoàn tất`); vitals form `aria-label="Biểu mẫu ghi nhận sinh hiệu và khám lâm sàng"` with fields `Huyết áp tâm thu (mmHg)`, `Mạch (lần/phút)`, `Nhiệt độ (°C)`, `SpO2 (%)`, `Chiều cao (cm)`, `Cân nặng (kg)`, textareas; confirm button label `Xác nhận thông tin khám lâm sàng ở phiên bản này`.
  - diagnostic order panel: `aria-label="Biểu mẫu chỉ định cận lâm sàng"`, service search `Tìm mã hoặc tên dịch vụ CLS...`, per-service toggle `Chọn dịch vụ ${name}`, priority select, handoff button text `Chuyển ca khám sang Chờ kết quả CLS (AWAITING_RESULTS)`.
  - diagnosis page: diagnosis component testid `primary-diagnosis`, panel headings `2. XÁC LẬP CHẨN ĐOÁN BỆNH ICD-10`, `4. DẶN DÒ Y KHOA`.
  - prescription page: testid `create-prescription-error`, section `aria-label="Dòng thuốc"`, CTA on the workspace.

**API mapping**

| FE action | Endpoint | Controller.action |
|---|---|---|
| Assigned queue | `GET /doctor/assigned-queue` | `DoctorQueueController.Get` |
| Call next | `POST /queue/service-points/{id}/call-next` | `QueueCallNextController.CallNextPatient` |
| Workspace / open | `GET|POST /doctor/consultation/{id}[/open]` | `DoctorConsultationController.GetWorkspace/OpenWorkspace` |
| Vitals/clinical | `POST /doctor/consultation/{id}/clinical-examination` | `RecordClinicalExamination` |
| CLS catalog + order | `GET|POST /doctor/consultation/{id}/diagnostic-orders` | `GetDiagnosticOrders/CreateDiagnosticOrder` |
| Handoff | `POST /doctor/consultation/{id}/handoff-to-diagnostic` | `HandoffToDiagnostic` |
| ICD-10 | `GET /doctor/icd10-codes` | `SearchIcd10Codes` |

**Guards / failure behavior**

- All endpoints `[Authorize(Roles = DOCTOR)]` → 403 for other roles; service layer also checks the
  doctor is assigned to the visit / hospital.
- Call-next blocks with `409` `... chưa hoàn tất thanh toán phí khám (UNPAID_EXAMINATION_FEE) ...`
  when every waiting candidate is unpaid; room with a `CALLED`/`IN_PROGRESS` patient → 409.
  Doctor must be assigned a room (`Lượt khám chưa được gán phòng khám lâm sàng...`).
- Visit `COMPLETED` → all clinical write endpoints `409` (`...đã hoàn tất (COMPLETED)...`).
- Missing permissions `MEDICAL_RECORD_WRITE` / `DIAGNOSTIC_ORDER` disable actions with in-card reason.
- Duplicate service in one order → 400 (`...bị trùng lặp trong cùng phiếu chỉ định.`).

**Required seed:** visit in `WAITING/READY/CALLED` with exam fee `PAID`; doctor1 assigned; queue
entry for service point 1; active examination room; doctor service authorizations (`doctor_service_authorizations`
seed covers doctor 1 → services 1..10 subset; verify `DIAGNOSTIC_ORDER` permission).

**Testid status:** sparse (diagnosis/review only). **Action item:** testids for action card buttons, vitals form submit, order-service rows, handoff CTA.

---

### DEMO-05 — CLS payment, execution, result entry

**FE routes:** `/payments/visits/:visitIdOrCode` (patient) → `/diagnostic/orders/review` → `/diagnostic/orders/receive` → `/diagnostic/orders/execution` → `/diagnostic/results` (and `/diagnostic/results/view`).

**Key UI / selectors** (best-covered flow)

- Payment page: **no testids**; labels `Thanh toán viện phí (VietQR)`, charge checkbox aria-label
  `Chọn thanh toán ${serviceName}`, badges `Bắt buộc` / `Tùy chọn`, buttons `Tạo mã VietQR` /
  `Thanh toán riêng` / `Tạo mã QR mới`, QR panel `role=img aria-label="Mã VietQR ${paymentCode}"`.
  In tests payment is a DB write, so only the post-reload "paid" state is asserted.
- Diagnostic review: row `review-order-row-${orderCode}`; detail panel `diagnostic-review-detail-panel`;
  form `confirm-order-form`; CTA text `Xác nhận chỉ định & Xếp hàng đợi`; batch toolbar `batch-confirm-toolbar`;
  banners `confirm-action-error-banner`, `confirm-order-success-banner`.
- Receive: row `receive-order-row-${orderCode}`; form `receive-patient-form`; CTA
  `Tiếp nhận bệnh nhân & Chuyển vào hàng đợi (READY)`; banner `receive-patient-success-banner`.
- Execution: row `execution-order-row-${orderCode}`; buttons `execution-start-${orderCode}`,
  `execution-complete-${orderCode}`; panel `diagnostic-execution-detail-panel`;
  `execution-start-button`, `execution-complete-button`, `execution-eligibility`,
  `execution-disabled-reason`, `missing-execution-permission-alert`.
- Result entry: row `result-entry-order-row-${orderCode}`; form `result-entry-form`; buttons
  `Lưu kết quả (${draftStatus})` and `Duyệt & trả kết quả`; `two-person-pending-verify-hint`,
  `self-verification-blocked-notice`, `result-version-history`, `result-finalized-lock-banner`.

**API mapping**

| FE action | Endpoint | Controller.action |
|---|---|---|
| Charges | `GET /patients/visits/{id}/charges` | `VisitChargesController.GetCharges` |
| QR (not used by tests) | `POST /patients/visits/{id}/payments/qr` | `VisitQrPaymentsController.Create` |
| Confirm order | `POST /diagnostic/orders/{id}/confirm` | `DiagnosticOrdersController.ConfirmOrder` |
| Receive patient | `POST /diagnostic/orders/{id}/receive` | `DiagnosticPatientReceiveController.ReceivePatient` |
| Start/complete execution | `POST /diagnostic/orders/{id}/start|complete` | `DiagnosticServiceExecutionController.StartExecution/CompleteExecution` |
| Result entry | `POST /diagnostic/orders/{id}/result` | `DiagnosticResultsController.EnterResult` |
| Verify result | `POST /diagnostic/orders/{id}/result/verify` | `DiagnosticResultsController.VerifyResult` |

**Guards / failure behavior**

- **Unpaid CLS block:** `409` with `UNPAID_DIAGNOSTIC_FEE` at confirm, receive, call-next/start/complete
  (`DiagnosticOrderReviewService`, `DiagnosticPatientReceiveService`, `DiagnosticQueueService`,
  `DiagnosticServiceExecutionService`). UI shows `queue-entry-unpaid-fee-banner` /
  `execution-disabled-reason`.
- `[Authorize(Roles = DIAGNOSTIC_STAFF)]` on all diagnostic endpoints → 403 for doctor/reception.
- Two-person verification: all seeded diagnostic services have `requires_result_verification = TRUE`.
  Finalizing as `FINALIZED` without `VERIFIED` → 409; entering → `PENDING_VERIFY` then a **different**
  diagnostic staff verifies; same staff verifying own result → 409
  (`Vi phạm quy tắc thẩm định độc lập 2 người...`). Seed has exactly two diagnostic accounts.
- Duplicate order confirm request IDs → 400; completed/cancelled order → 409.
- Result `FINALIZED` locks further edits (`result-finalized-lock-banner`).

**Required seed:** doctor-created diagnostic order(s) for services 5–10 with a `visit_charges` row
(`charge_type = DIAGNOSTIC`, status `ACTIVE`); two diagnostic staff accounts in the same hospital;
active diagnostic service points 3–8; positive stock is irrelevant here.

**Testid status:** strong. **Action item:** add testids only to the patient payment page.

---

### DEMO-06 — Result review, diagnosis, prescription, finalize

**FE routes:** `/doctor/consultation/:visitIdOrCode` (review results) → `/doctor/consultation/:visitIdOrCode/diagnosis` → `/doctor/consultation/:visitIdOrCode/prescription` or `/doctor/prescriptions/new` → `/doctor/consultation/:visitIdOrCode/complete`.

**Key UI / selectors**

- Review results (consultation workspace): result cards `diagnostic-result-card-${orderCode}`,
  readiness panel `review-diagnostic-readiness`, success/error `diagnostic-review-success`,
  `diagnostic-review-submit-error`, `diagnostic-review-disabled-reason`; submit text
  `Xác nhận đã xem xét N kết quả`.
- Diagnosis: primary diagnosis testid `primary-diagnosis`; remove buttons aria-label `Bỏ bệnh chính ${code}`,
  `Xóa bệnh kèm theo ${code}`; warnings `LƯU Ý CỰC KỲ QUAN TRỌNG VỀ DỊ NGỨNG`.
- Prescription: `create-prescription-error`, `aria-label="Dòng thuốc"`; medicine rows (no testid).
- Complete visit: form `aria-label="Biểu mẫu hoàn tất lượt khám"`, fields
  `Kết luận lâm sàng cuối cùng`, `Hướng dẫn điều trị / dặn dò xuất viện`, `Hướng dẫn tái khám`,
  `Ngày hẹn tái khám`, `Dấu hiệu cảnh báo...`, checkbox
  `Xác nhận hoàn tất không kê đơn thuốc ngoại trú (nếu không dùng thuốc)`, CTA
  `Xác nhận hoàn tất & Khóa bệnh án (UC38)`. Finalized state shows `Hồ sơ bệnh án đã khóa hoàn tất (FINALIZED)`.

**API mapping**

| FE action | Endpoint | Controller.action |
|---|---|---|
| Review results | `GET|POST /doctor/consultation/{id}/diagnostic-results[/review]` | `GetDiagnosticResults` / `ReviewDiagnosticResults` |
| Diagnosis | `POST /doctor/consultation/{id}/diagnosis` | `RecordDiagnosis` |
| Prescription | `GET|PUT /doctor/consultation/{id}/prescription` | `CreatePrescription` |
| Complete | `POST /doctor/consultation/{id}/complete` | `CompleteVisit` |
| Medical history | `GET /doctor/visits/{id}/medical-history` | `DoctorMedicalHistoryController` |

**Guards / failure behavior**

- Visit `COMPLETED` → 409 for further edits; finalize locks `MEDICAL_RECORD_WRITE`.
- Mandatory (`required_for_conclusion = TRUE`) results must exist and be reviewed; optional
  `UNDECIDED` orders can be closed with the checkbox; overdue results require an explicit
  professional confirmation (`Tôi đã xem kết quả mới` + reason) or `approve-overdue-results`.
- Prescription: duplicate medicine in one prescription → 400; missing `PRESCRIPTION_ISSUE`
  permission → 403/disabled; prescription can only exist for an open visit.
- Wrong role → 403 (`DoctorConsultationController` = DOCTOR only).

**Required seed:** visit with final diagnostic results (`FINALIZED`/`VERIFIED`), an ICD-10 catalog
entry, medicines 1–10 + prescription-eligible stock, and `MEDICAL_RECORD_WRITE`/`PRESCRIPTION_ISSUE`
permissions for doctor01.

**Testid status:** partial. **Action item:** testids for diagnostic-result list container, review submit CTA, ICD-10 selector, prescription rows/submit, complete-visit CTA.

---

### DEMO-07 — Pharmacy dispense + administrative check-out

**FE routes:** `/pharmacy` → `/pharmacy/prescriptions` → `/pharmacy/prescriptions/:prescriptionCode/prepare` → `.../fefo-batches` → `.../dispense` → `/pharmacy/dispensing-result` / `/pharmacy/dispensing/:dispenseCode`; then `/reception/queue` (check-out modal).

**Key UI / selectors**

- **No `data-testid` in the entire pharmacy feature.** Verified labels:
  - dashboard: search placeholder `Tìm mã RX, mã BN, tên bệnh nhân...`, status filter, quick-action cards.
  - prescription queue: heading `Hàng đợi Tiếp nhận & Tra cứu Đơn thuốc (SCR-PHA-01)`.
  - prepare: heading `Bàn làm việc Soạn thuốc & Kiểm tra Lô hạn dùng (SCR-PHA-02)`; GPP checklist
    (must be fully checked); quantity inputs aria-label `Số lượng thực soạn ${drugName}`; batch
    select aria-label `Chọn lô thuốc ${drugName}`; override reason `Lý do chọn lô lệch FEFO ...`;
    CTA `Xác nhận Đã soạn xong & Chuyển Phát thuốc`.
  - FEFO: heading `Chọn Lô Thuốc Xuất Kho theo Nguyên Tắc FEFO`; reason textarea min 5 chars;
    CTA `Xác nhận chọn lô FEFO`.
  - dispense: heading `SCR-PHA-03: Xác nhận Bàn giao Thuốc & Biên nhận Cấp phát`; identity card
    `ĐÃ ĐỐI CHIẾU TRÙNG KHỚP 100% (VERIFIED)`; charge panel badges `CHƯA THANH TOÁN` /
    `ĐÃ THANH TOÁN`, buttons `Thu tiền mặt`, `Tạo mã QR`, modal CTA `Xác nhận thu tiền`;
    CTA `Xác nhận Hoàn tất Bàn giao & Trừ tồn kho`.
  - dispensing result: buttons `Tải biên nhận PDF`, `In biên nhận bàn giao`; receipt card fields.
  - check-out modal: `aria-label="Check-out hành chính"`, input
    `aria-label="Mã lượt khám cần check-out"` placeholder `Nhập mã lượt khám (VD: VIS-202611-0001)...`,
    button `Tải trạng thái`, block banner `Chưa thể check-out hành chính`, debt section
    `Khoản phí chưa thanh toán`, note `aria-label="Ghi chú check-out (tùy chọn)"`.

**API mapping**

| FE action | Endpoint | Controller.action |
|---|---|---|
| Prescription queue | `GET /pharmacy/prescriptions` | `PharmacyPrescriptionsController.GetAll` |
| Prepare context/save | `GET|POST /pharmacy/prescriptions/{id}/prepare` | `GetPreparationContext/PreparePrescription` |
| FEFO context/save | `GET|POST /pharmacy/prescriptions/{id}/fefo-batches` | `GetFefoBatches/SelectFefoBatches` |
| Dispense context/confirm | `GET|POST /pharmacy/prescriptions/{id}/dispense` | `GetDispenseContext/ConfirmDispense` |
| Result | `GET /pharmacy/dispenses/{id}` | `PharmacyDispensesController.GetById` |
| Medicine charge | `GET /pharmacy/visits/{id}/charges`, `POST .../payments/cash|qr` | `VisitChargesController`, `VisitCashPaymentsController`, `VisitQrPaymentsController` |
| Check-out status/submit | `GET|POST /reception/visits/{id}/check-out` | `VisitAdministrativeCheckoutController.GetStatus/Checkout` |

**Guards / failure behavior**

- Pharmacy endpoints `[Authorize(Roles = PHARMACY_STAFF)]`; check-out allows
  RECEPTION / HOSPITAL_ADMIN / SYSTEM_ADMIN + `VISIT_ADMIN_CHECKOUT`.
- Dispense blocked until all medicine charges are `PAID` (UI message: "... nhận thanh toán, nút xác
  nhận bàn giao sẽ được mở khóa.").
- FEFO violation needs override reason ≥ 5 chars; GPP checklist and identity verification are
  mandatory; two-person independent checks per ADR-0064.
- Check-out blocks (`409`): visit not clinically completed
  (`Chưa thể check-out hành chính khi lượt khám chưa hoàn tất chuyên môn (clinical Finalize).`),
  undetermined debt, or `NetOutstandingDebt > 0` (`Còn công nợ ... chưa thanh toán...`). Moving an
  unpaid charge to a payment exception removes it from debt only while the exception is `OPEN`.
- Re-checkout is idempotent (returns current status, no duplicate audit).

**Required seed:** a finalized visit with prescription + prescription items, medicine prices,
medicine batches with stock, `PHARMACY_STAFF` permissions, medicine `visit_charges`; reception01
with `PAYMENT_COLLECT` + `VISIT_ADMIN_CHECKOUT`, all charges settled.

**Testid status:** none in pharmacy; check-out modal has aria-labels only. **Action item:** add testids for prescription rows, GPP checklist, prepare/FEFO/dispense CTAs, medicine charge buttons, check-out input/result.

---

## 5. Consolidated guard / failure matrix

| Scenario | HTTP | Trigger | Backend source |
|---|---|---|---|
| Any | 401 | no/expired token; FE redirects to `/login?returnUrl=` | `RequireAuth`, axios 401 refresh |
| Any | 403 | authenticated but wrong role | controller `[Authorize(Roles = ...)]` |
| Any | 403 | cross-hospital / not owner | service-layer ownership guards (two-layer authz) |
| Booking | 409 | slot full | `AppointmentBookingRules.EnsureSlotHasCapacityAsync` |
| Booking | 409 | active same-day appointment | `AppointmentBookingRules.BookingActiveAppointmentExistsMessage` |
| Booking | 400 | slot started / lead time / window | `AppointmentBookingRules.EnsureSlotBookable` |
| Check-in | 409 | not today / past / duplicate / cancelled / no-show / active visit | `CheckInScheduledPatientService` |
| Walk-in | 409 | active visit same day | `CreateWalkInVisitService` |
| Queue | 409 | unpaid examination fee | `ExaminationQueueService.CallNext` (`UNPAID_EXAMINATION_FEE`) |
| Queue | 409 | room busy / no eligible patient / inactive point | `ExaminationQueueService.CallNext` |
| Consultation | 409 | visit `COMPLETED` | `ConsultationWorkspaceService` |
| CLS | 409 | unpaid diagnostic fee | `DiagnosticOrderReviewService` / `DiagnosticQueueService` / `DiagnosticServiceExecutionService` |
| CLS result | 409 | two-person verification violated | `DiagnosticResultEntryService.EnforceTwoPersonVerificationGate` |
| Pharmacy | 409 | unpaid medicine / FEFO reason / GPP / identity | pharmacy services (ADR-0063/0064) |
| Check-out | 409 | not clinically complete | `AdministrativeCheckoutService.ClinicalNotCompletedMessage` |
| Check-out | 409 | debt > 0 or undetermined | `AdministrativeCheckoutService.CheckoutAsync` |
| Auth | 429 | login > 10/min/IP | `Program.cs` `auth-login` policy |

HTTP mapping lives in `MedFlow.API/Middleware/ExceptionMiddleware.cs`
(`ConflictException → 409`, `ValidationException → 400`, `ForbiddenException → 403`,
`NotFoundException → 404`).

---

## 6. Consolidated selector action items (no guessing in specs)

| Flow | Missing testid | Suggested id |
|---|---|---|
| Booking | hospital card | `booking-hospital-${id}` |
| Booking | mode buttons | `booking-mode-doctor|service` |
| Booking | doctor card CTA | `doctor-book-${doctorId}` |
| Booking | date option / slot button | `booking-date-${iso}` / `booking-slot-${slotId}` |
| Booking | reason textarea | `booking-reason` |
| Booking | review confirm CTA | `booking-confirm` |
| Booking | confirmation code/STT | `booking-appointment-code`, `booking-queue-number` |
| Reception | search row / check-in action | `reception-patient-row-${code}`, `reception-checkin-${code}` |
| Reception | check-in dialog + CTA | `checkin-dialog`, `checkin-submit` |
| Reception | walk-in form/CTA/success | `walkin-*` |
| Reception | routing/room cards | `assign-doctor-${id}`, `assign-room-${id}` |
| Payment | charge row / QR / paid state | `payment-charge-${id}`, `payment-status` |
| Doctor | action buttons | `consult-action-${id}` |
| Doctor | vitals submit | `clinical-exam-submit` |
| Doctor | order service row / handoff | `diagnostic-service-${code}`, `handoff-to-diagnostic` |
| Doctor | complete-visit CTA | `complete-visit-submit` |
| Pharmacy | all primary CTAs | `prepare-submit`, `fefo-submit`, `dispense-submit` |
| Pharmacy | charge buttons | `medicine-charge-cash`, `medicine-charge-qr` |
| Check-out | dialog + submit | `admin-checkout-dialog`, `admin-checkout-submit` |

Until these exist, specs must use the verified role/label selectors above. Do **not** invent
`data-testid` values.

---

## 7. Under-specified / risky flows

1. **Demo clock not merged.** Check-in requires appointment date == hospital today; seeded slots are
   `CURRENT_DATE+1..+30`. Without the clock endpoint, DEMO-02/04/05/07 need real-time coordination or
   DB date rewriting. `e2e/fixtures/clock.ts` is ready for the contract but will throw clearly on 404.
2. **`DEMO-01..07` undefined in repo.** Mapping in §0 is an assumption; confirm with the coordinator.
3. **Payment has no UI test path.** Tests must use `markFeePaid()` (DB) and reload; realtime SignalR
   may or may not refresh, so assert after `page.reload()`.
4. **Two-person verification.** All seeded CLS services require it; DEMO-05 must log in as
   `diagnostic_staff02` to verify a result entered by `diagnostic_staff01`, or use a DB fixture.
5. **Seed dates are static for appointments/visits** (Oct 2026) while slots are relative. Do not
   reuse seeded appointments 1–10 for today's journey.
6. **Static seed IDs.** Specs that hardcode hospital 1 / doctor 1 / service 1 must be isolated by a
   fresh `medflow_e2e` DB; a shared DB drifts.
7. **Login rate limit** (`10/min/IP`). Cache one token per role and reuse it; `workers: 1` avoids
   self-inflicted 429.
8. **Walk-in "CASHIER" is intent only.** Actual cash collection happens via
   `POST /reception/visits/{id}/payments/cash` (queue page modal) or `markFeePaid()`.
9. **Check-out is a modal, not a route**, and requires `VISIT_ADMIN_CHECKOUT`; visit must be
   clinically finalized and fully paid (or debt moved to an open payment exception).
10. **Check-in success + ticket** flows are split across modals and print windows; `window.print()`
    is not assertable — assert the ticket text/QR testid instead.
11. **Existing legacy suite** lives in `medflow-ai-frontend/e2e` with a `webServer` auto-start and a
    psql/docker-based helper. The new root `e2e/` must stay separate per the task; do not copy its
    auto-start behavior.

---

## 8. Source references

- Routes/guards: `medflow-ai-frontend/src/app/router/app-router.tsx`, `guards.tsx`
- FE APIs: `features/{appointment,reception,payment,doctor,diagnostic,pharmacy}/api/*.ts`
- Backend routes/actions: `medflow-ai-backend/src/MedFlow.API/Controllers/*.cs`
- Guards/service rules: `MedFlow.Application/Services/Appointments/AppointmentBookingRules.cs`,
  `Services/Reception/CheckInScheduledPatientService.cs`, `Services/Reception/CreateWalkInVisitService.cs`,
  `Services/Visits/ExaminationQueueService.CallNext.cs`, `Services/Visits/AdministrativeCheckoutService.cs`,
  `Services/Diagnostic/Diagnostic{OrderReview,PatientReceive,Queue,ServiceExecution,ResultEntry}Service.cs`
- Schema/payments: `database/migrations/003`, `006`, `009`, `023`, `024`, `035`, `041`;
  `database/medflow_schema_v4_1.sql`
- Decisions: `docs/decisions/0060`, `0063-payment-exception-...`, `0063-stock-reservation-...`,
  `0064-pharmacy-handover-...`
- Prior art: `medflow-ai-frontend/e2e/{booking.spec.ts,helpers.ts,auth.ts,playwright.config.ts}`
