# medflow_demo_2212 — seed demo 22/12/2026 (~15:00)

Database: `medflow_demo_2212` trên container `medflow-postgres` (localhost:5433).
Nguồn: clone 1:1 của `medflow_demo_v2` + seed bổ sung cho ngày demo 22/12/2026.

## Chạy / reset

```powershell
python scripts/build_demo_2212_seed.py                # drop+clone lại DB rồi seed (reset hoàn toàn)
python scripts/build_demo_2212_seed.py --seed-only    # giữ DB, xoá phần seed 2212 rồi seed lại
python scripts/build_demo_2212_seed.py --verify-only  # chỉ in verify
```

Cả hai chế độ đều idempotent: mọi dữ liệu seed tạo được đánh dấu (`PAT-2xxx`,
`*@demo2212.medflow.vn`, queue_date `2026-12-22`, `APT-202612-6xxx..9xxx`,
`VIS-202612-2xxx/3xxx`, `DIA-2212-*`, `RX-2212-*`, `PAY-2212-*`, slots id >= 60001)
và bị xoá trước khi insert lại. Dữ liệu gốc v2 (PAT-0001..0160, queue ngày khác) không bị đụng.

## Bối cảnh đông (queue_date 22/12/2026)

- Phòng GI DOC-004 (point 101) + DOC-005 (102): hỗn hợp COMPLETED / IN_CONSULTATION (IN_PROGRESS) /
  CALLED / WAITING / SKIPPED / DEFERRED / AWAITING_RESULTS / PHARMACY / RETURN.
- NOI DOC-009 (point 106), DOC-010 (107): tương tự.
- CLS: điểm 201 (Công thức máu), 202 (Glucose), 209 (Siêu âm ổ bụng) mỗi điểm >= 8 lượt
  ở trạng thái WAITING/READY/IN_PROGRESS/DEFERRED/SKIPPED/COMPLETED.
- Nhà thuốc (point 11): WAITING/READY/COMPLETED.
- Lịch hẹn đầy 14:00–16:30 (capacity 3/slot, full ở GI DOC-004 → quá tải cho kịch bản C);
  có bệnh nhân hẹn 15:30/16:00 đến sớm 14:25–14:33 (arrival_class EARLY) phục vụ kịch bản B.
- 4 walk-in không hẹn (1 người >=75 tuổi manual_priority ELDERLY).

## 5 bệnh nhân kịch bản (tài khoản password `Demo@12345`)

| # | patient_code | Họ tên | Email | Xuất phát |
|---|---|---|---|---|
| A | PAT-2001 | Nguyễn Thị Anh (A) | patient.2212.a@demo2212.medflow.vn | hẹn GI 15:00 BOOKED, CHƯA check-in; phí khám thanh toán live lúc check-in theo Pay Before Service |
| B | PAT-2002 | Trần Văn Bình (B) | patient.2212.b@demo2212.medflow.vn | hẹn GI 14:55 BOOKED, chưa check-in; đến ~15:00-15:10 vẫn trong ân hạn 15' (ON_TIME_OR_GRACE); 3 BN ca sau đến trước đang chờ |
| C | PAT-2003 | Lê Thị Cẩm (C) | patient.2212.c@demo2212.medflow.vn | hẹn GI 13:30 NO_SHOW (hết hiệu lực), chưa có visit 22/12 |
| D | PAT-2004 | Phạm Văn Đạt (D) | patient.2212.d@demo2212.medflow.vn | 78 tuổi tại 22/12/2026; visit 30/11/2026 NOI có ICD-10 I10+M54.5 + đơn DISPENSED; chưa có visit 22/12 |
| E | PAT-2005 | Hoàng Thị Em (E) | patient.2212.e@demo2212.medflow.vn | visit 21/12 GI, 2 chỉ định CLS (DIA-CBC2 + DIA-US-AB) ORDERED chưa thực hiện, đã thanh toán; phiếu hẹn quay lại 22/12 15:00 |

## Tài khoản theo role (password `Demo@12345`)

| Role | Email |
|---|---|
| Lễ tân | reception.v2.01@benhvien-medflow.vn (hoặc reception01@medflow.test) |
| Bác sĩ GI (DOC-004, phòng quá tải) | doctor.v2.doc-004@benhvien-medflow.vn |
| Bác sĩ GI (DOC-005) | doctor.v2.doc-005@benhvien-medflow.vn |
| Bác sĩ NOI (DOC-009) | doctor.v2.doc-009@benhvien-medflow.vn |
| Bác sĩ NOI (DOC-010) | doctor.v2.doc-010@benhvien-medflow.vn |
| KTV CLS | cls.v2.01@benhvien-medflow.vn / diagnostic_staff01@medflow.test |
| Nhà thuốc | pharmacy.v2.01@benhvien-medflow.vn / pharmacy_staff01@medflow.test |

## ICD-10 đã dùng

- GI: K29.7, K30, K21.0, K25.9, R10.1
- NOI: I10 (D), E11.9, E78.5, J06.9, R05, M54.5 (D, phụ)

## Mã quét lịch hẹn kịch bản (quét ở ô lễ tân)

| # | Mã quét | Lịch hẹn |
|---|---|---|
| A | `AP-BXR5VVCBZ8` | PAT-2001 hẹn GI 15:00 |
| B | `AP-JJX6Z77297` | PAT-2002 hẹn GI 14:55 |
| C | `AP-X649K8PM7Q` | PAT-2003 hẹn GI 13:30 (NO_SHOW) |

## Verify

```powershell
python scripts/build_demo_2212_seed.py --verify-only
# hoặc SQL thuần:
docker cp database/seeds/demo-2212/verify.sql medflow-postgres:/tmp/v2212.sql
docker exec medflow-postgres psql -U postgres -d medflow_demo_2212 -f /tmp/v2212.sql
```

## Kết quả verify gần nhất

```

=== schema matches newest migrations (all must be 1) ===
qhold_expires_068 | qorig_called_068 | vrs_cancelled_066
1 | 1 | 1

=== stale pre-demo CALLED/IN_PROGRESS queues (must be 0 rows) ===
id | queue_date | service_point_id | queue_type | status

=== queue entries on 2026-12-22 by point/status ===
service_point_id | point_type | queue_type | status | count
11 | PHARMACY | PHARMACY | COMPLETED | 1
11 | PHARMACY | PHARMACY | READY | 4
11 | PHARMACY | PHARMACY | WAITING | 4
101 | DOCTOR | EXAMINATION | COMPLETED | 20
101 | DOCTOR | EXAMINATION | DEFERRED | 1
101 | DOCTOR | EXAMINATION | SKIPPED | 1
101 | DOCTOR | EXAMINATION | WAITING | 4
101 | DOCTOR | RETURN_CONSULTATION | WAITING | 1
102 | DOCTOR | EXAMINATION | COMPLETED | 16
102 | DOCTOR | EXAMINATION | SKIPPED | 1
102 | DOCTOR | EXAMINATION | WAITING | 3
103 | DOCTOR | EXAMINATION | COMPLETED | 1
103 | DOCTOR | EXAMINATION | WAITING | 2
103 | DOCTOR | RETURN_CONSULTATION | WAITING | 1
106 | DOCTOR | EXAMINATION | COMPLETED | 17
106 | DOCTOR | EXAMINATION | SKIPPED | 1
106 | DOCTOR | EXAMINATION | WAITING | 2
106 | DOCTOR | RETURN_CONSULTATION | WAITING | 1
107 | DOCTOR | EXAMINATION | COMPLETED | 15
107 | DOCTOR | EXAMINATION | DEFERRED | 1
107 | DOCTOR | EXAMINATION | WAITING | 3
201 | DIAGNOSTIC | DIAGNOSTIC | COMPLETED | 2
201 | DIAGNOSTIC | DIAGNOSTIC | DEFERRED | 1
201 | DIAGNOSTIC | DIAGNOSTIC | READY | 1
201 | DIAGNOSTIC | DIAGNOSTIC | SKIPPED | 1
201 | DIAGNOSTIC | DIAGNOSTIC | WAITING | 3
202 | DIAGNOSTIC | DIAGNOSTIC | COMPLETED | 3
202 | DIAGNOSTIC | DIAGNOSTIC | DEFERRED | 2
202 | DIAGNOSTIC | DIAGNOSTIC | READY | 1
202 | DIAGNOSTIC | DIAGNOSTIC | SKIPPED | 1
202 | DIAGNOSTIC | DIAGNOSTIC | WAITING | 1
203 | DIAGNOSTIC | DIAGNOSTIC | COMPLETED | 1
203 | DIAGNOSTIC | DIAGNOSTIC | WAITING | 2
209 | DIAGNOSTIC | DIAGNOSTIC | COMPLETED | 4
209 | DIAGNOSTIC | DIAGNOSTIC | DEFERRED | 1
209 | DIAGNOSTIC | DIAGNOSTIC | READY | 1
209 | DIAGNOSTIC | DIAGNOSTIC | SKIPPED | 1
209 | DIAGNOSTIC | DIAGNOSTIC | WAITING | 1
213 | DIAGNOSTIC | DIAGNOSTIC | READY | 2
213 | DIAGNOSTIC | DIAGNOSTIC | WAITING | 3
215 | DIAGNOSTIC | DIAGNOSTIC | READY | 2
215 | DIAGNOSTIC | DIAGNOSTIC | WAITING | 3
216 | DIAGNOSTIC | DIAGNOSTIC | READY | 2
216 | DIAGNOSTIC | DIAGNOSTIC | WAITING | 3
217 | DIAGNOSTIC | DIAGNOSTIC | READY | 2
217 | DIAGNOSTIC | DIAGNOSTIC | WAITING | 3

=== patients A-E starting state ===
patient_code | full_name | visits_today | appts_today
PAT-2001 | Nguyễn Thị Anh (A) | 0 | BOOKED@15:00:00
PAT-2002 | Trần Văn Bình (B) | 0 | BOOKED@14:55:00
PAT-2003 | Lê Thị Cẩm (C) | 0 | NO_SHOW@13:30:00
PAT-2004 | Phạm Văn Đạt (D) | 0 | None
PAT-2005 | Hoàng Thị Em (E) | 0 | None

=== patient E diagnostic orders (must be ORDERED, pending) ===
id | order_code | service_id | status | ordered_at
7001 | DIA-2212-7001 | 21 | ORDERED | 2026-12-21
7002 | DIA-2212-7002 | 14 | ORDERED | 2026-12-21

=== patient D past visit + diagnoses ===
id | visit_code | checked_in_at | code_snapshot | name_snapshot
3004 | VIS-202612-3004 | 2026-11-30 | I10 | Tăng huyết áp vô căn (nguyên phát)
3004 | VIS-202612-3004 | 2026-11-30 | M54.5 | Đau vùng thắt lưng

=== ICD-10 existence for all seeded diagnosis codes ===
code_snapshot | in_catalog
E11.9 | True
E78.5 | True
I10 | True
I49.9 | True
J06.9 | True
K21.0 | True
K25.9 | True
K29.7 | True
K30 | True
M54.5 | True
R05 | True
R10.1 | True

=== GI DOC-004 slot occupancy 22/12 afternoon (overload check) ===
slot | capacity | booked
13:00:00 | 3 | 2
13:30:00 | 3 | 3
14:00:00 | 3 | 2
14:30:00 | 3 | 2
14:55:00 | 3 | 1
15:00:00 | 3 | 3
15:30:00 | 3 | 3
16:00:00 | 3 | 3
16:30:00 | 3 | 2
17:00:00 | 3 | 0

=== seed row counts (2212-owned) ===
tbl | count
patients | 144
visits | 90
appointments | 137
queue_entries 22/12 | 147
diagnostic_orders | 50
payments | 90

=== original v2 data intact ===
tbl | count
patients v2 | 160
queue_entries other dates | 455
users total | 377
```
