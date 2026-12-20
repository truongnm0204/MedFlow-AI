#!/usr/bin/env python3
"""Build the medflow_demo_2212 dataset — demo 22/12/2026 ~15:00, bối cảnh đông + 5 bệnh nhân A–E.

Steps
  1. Clone medflow_demo_v2 -> medflow_demo_2212 (CREATE DATABASE ... TEMPLATE, terminate
     connections first). Re-runnable: drops and recreates the clone when `--rebuild-db`
     (default) or skips when the clone already exists (`--no-rebuild-db`).
  2. Apply the supplemental 2212 seed straight with psycopg3. Idempotent: everything the
     seed owns is marked (patient_code PAT-2xxx, emails *@demo2212.medflow.vn, queue_entries
     on queue_date 2026-12-22, visits VIS-202612-3xxx/2xxx created by this seed,
     appointments APT-202612-6xxx/7xxx, examination_slots id >= 60001 on 22/12,
     diagnostic_orders DIA-2212-*, prescriptions RX-2212-*, payments PAY-2212-*) and deleted
     first, then rebuilt. Nothing belonging to the original v2 dataset is touched.

Data facts (queried from medflow_demo_v2, 2026-12-19)
  departments: 1 OPD, 2 GI, 3 CARD, 4 DIA, 5 PHA, 7 NOI (others unused here)
  queue points: 1..2 DOCTOR(baseline), 3..8 DIAGNOSTIC(services 5..10), 9..10 RECEPTION,
                11 PHARMACY, 101 DOC-004 GI rm12, 102 DOC-005 GI rm13, 106 DOC-009 NOI rm16,
                107 DOC-010 NOI rm16, 201..212 DIAGNOSTIC(services 11..22)
  services: 1/3 GI exam first/follow, 23/24 NOI exam, 5..22 diagnostic
  password: Demo@12345, ASP.NET Identity PBKDF2 hash (same as v2 seed)

Usage
  python scripts/build_demo_2212_seed.py                 # full rebuild + seed + verify
  python scripts/build_demo_2212_seed.py --seed-only     # keep DB, re-apply seed only
  python scripts/build_demo_2212_seed.py --verify-only   # run verification queries
"""
from __future__ import annotations

import argparse
import hashlib
import random
import sys
from datetime import date, datetime, timedelta
from pathlib import Path

import psycopg

ROOT = Path(__file__).resolve().parents[1]
SEEDS_DIR = ROOT / "database" / "seeds" / "demo-2212"

PG_HOST = "localhost"
PG_PORT = 5433
PG_USER = "postgres"
PG_PASSWORD = "medflow_dev"
SRC_DB = "medflow_demo_v2"
DST_DB = "medflow_demo_2212"

PASSWORD_HASH = "AQAAAAIAAYagAAAAEBo+09S/ZoecEwLG1Q1yVDz5Gi4qVjfVdQsnM3f0nlTyc6477S1V/Ibmq2sJCJ3w3g=="
DAY = date(2026, 12, 22)          # demo day
PREV = date(2026, 12, 21)         # E's consultation day
D_PAST = date(2026, 11, 30)       # D's first visit day
BOOKED_DAY = date(2026, 12, 19)   # when online bookings were made
DAY_S = DAY.isoformat()

rng = random.Random(20261222)


def ts(d: date, hh: int, mm: int = 0, ss: int = 0) -> str:
    return f"{d.isoformat()} {hh:02d}:{mm:02d}:{ss:02d}"


def plus(t: str, minutes: int) -> str:
    base = datetime.strptime(t, "%Y-%m-%d %H:%M:%S") + timedelta(minutes=minutes)
    return base.strftime("%Y-%m-%d %H:%M:%S")


def sha256_hex(text: str) -> str:
    return hashlib.sha256(text.encode("utf-8")).hexdigest()


# ---------------------------------------------------------------------------
# Static reference data (verified against medflow_demo_v2 on 2026-12-19)
# ---------------------------------------------------------------------------
POINT_DOC4_GI = 101      # DOC-004 GI, room 12
POINT_DOC5_GI = 102      # DOC-005 GI, room 13
POINT_DOC7_CARD = 104    # DOC-007 CARD, room 14 — scenario E clean dedicated point
POINT_DOC9_NOI = 106     # DOC-009 NOI, room 16
POINT_DOC10_NOI = 107    # DOC-010 NOI, room 16
POINT_PHARMACY = 11
POINTS_CLS_BUSY = [201, 202, 209]   # Công thức máu, Glucose, Siêu âm ổ bụng
POINTS_CLS_QUIET = [211, 212]       # ECG, Nội soi

DOC_GI = 4               # DOC-004, overload target for scenario C
DOC_GI_ALT = 5           # DOC-005
DOC_NOI = 9              # DOC-009
DOC_NOI2 = 10            # DOC-010
ROOM_GI = 12
ROOM_GI_ALT = 13
ROOM_NOI = 16

SVC_GI_FIRST = 1
SVC_GI_FOLLOW = 3
SVC_NOI_FIRST = 23
SVC_NOI_FOLLOW = 24

EXAM_PRICE = {SVC_GI_FIRST: 200000, SVC_GI_FOLLOW: 170000, SVC_NOI_FIRST: 200000, SVC_NOI_FOLLOW: 140000,
              2: 220000, 4: 170000}   # 2 EX-CARD-01 / 4 EX-CARD-02 (DOC-006/007 cardiology)

# service -> CLS queue point
CLS_POINT = {11: 201, 12: 202, 13: 203, 14: 204, 15: 205, 16: 206,
             17: 207, 18: 208, 19: 209, 20: 210, 21: 211, 22: 212}
CLS_PRICE = {5: 90000, 6: 180000, 7: 120000, 8: 250000, 9: 70000, 10: 160000,
             11: 80000, 12: 30000, 13: 120000, 14: 100000, 15: 40000, 16: 35000,
             17: 35000, 18: 80000, 19: 220000, 20: 150000, 21: 80000, 22: 900000}

# ICD-10 codes verified present in icd10_codes (queried 2026-12-19)
ICD = {
    "GI": [("K29.7", "Viêm dạ dày, không đặc hiệu"), ("K30", "Khó tiêu chức năng"),
           ("K21.0", "Bệnh trào ngược dạ dày - thực quản với viêm thực quản"),
           ("K25.9", "Loét dạ dày"), ("R10.1", "Đau bụng khu trú bụng trên")],
    "NOI": [("I10", "Tăng huyết áp vô căn"), ("E11.9", "Đái tháo đường type 2 không biến chứng"),
            ("E78.5", "Tăng lipid máu"), ("J06.9", "Nhiễm trùng hô hấp trên cấp"),
            ("R05", "Ho"), ("M54.5", "Đau vùng thắt lưng")],
}
REASON_GI = "Đau thượng vị, ợ hơi kéo dài"
REASON_NOI = "Mệt mỏi, đau đầu nhẹ, khám sức khỏe định kỳ"

# staff ids reused as actors (v2 baseline)
CASHIER_STAFF = 138      # reception.v2.01 staff
CASHIER_USER = 1038
CLS_STAFF_1, CLS_STAFF_2 = 151, 152     # cls.v2.01/02 staff ids
CLS_USER_1, CLS_USER_2 = 1051, 1052
PHA_STAFF_1, PHA_STAFF_2 = 161, 162     # pharmacy.v2.01/02 staff ids

# ---------------------------------------------------------------------------
# ID ranges (never overlap the original v2 data; verified free on 2026-12-19)
# ---------------------------------------------------------------------------
USER_ID = 3000
PID = 2000
SLOT_ID = 60000
APP_ID = 6000
VISIT_ID = 3000
QUEUE_ID = 10000
CHARGE_ID = 7000
PAY_ID = 7000
ALLOC_ID = 20000
RX_ID = 5000
RX_ITEM_ID = 6000
ORDER_ID = 7000
RESULT_ID = 8000
RESULT_VER_ID = 9000
DIAG_ID = 14000
RECORD_ID = 15000
REV_ID = 16000
RETURN_ID = 19000
NOTIF_ID = 20000
AUDIT_ID = 30000
SCAN_ID = 100          # scan_codes ids start above the handful of v2 rows (1..5)

QUEUE_NUM: dict[tuple[int, str], int] = {}
ROWS: dict[str, list[dict]] = {k: [] for k in (
    "users", "user_roles", "patients", "examination_slots", "appointments", "visits",
    "queue_entries", "visit_diagnoses", "medical_records", "medical_record_revisions",
    "prescriptions", "prescription_items", "diagnostic_orders", "diagnostic_results",
    "diagnostic_result_versions", "visit_charges", "payments", "payment_allocations",
    "visit_return_schedules", "notifications", "audit_logs", "queue_fairness_states",
    "scan_codes")}
SCAN_CODES: list[tuple[str, str, int]] = []   # (letter, scan_code, appointment_id) for output
ORDER_QUEUE_LINKS: list[tuple[int, int]] = []
FOLLOW_LINKS: list[tuple[int, int]] = []
FAIRNESS: set[tuple[int, str]] = set()

# filled at runtime from DB
ICD_IDS: dict[str, tuple[int, str]] = {}
MEDICINES: list[dict] = []      # id, name, dispensing_unit, price, batch_id
existing_slot_ids: dict[tuple[int, str], int] = {}   # (doctor_id, starts_at) -> slot id from the cloned DB
room_start_used: set[tuple[int, str]] = set()        # (room_id, starts_at) already occupied in the cloned DB


def next_qnum(point: int, day: str) -> int:
    key = (point, day)
    QUEUE_NUM[key] = QUEUE_NUM.get(key, 0) + 1
    return QUEUE_NUM[key]


# ---------------------------------------------------------------------------
# Row builders
# ---------------------------------------------------------------------------
def add_user(email: str) -> int:
    global USER_ID
    USER_ID += 1
    ROWS["users"].append(dict(id=USER_ID, email=email, password_hash=PASSWORD_HASH,
                              auth_provider="LOCAL", status="ACTIVE",
                              email_verified_at=ts(BOOKED_DAY, 8), failed_login_attempts=0,
                              locked_until=None))
    ROWS["user_roles"].append(dict(user_id=USER_ID, role_id=1))
    return USER_ID


def add_patient(n: int, name: str, dob: date, gender: str, letter: str | None = None,
                blood: str | None = None) -> dict:
    """n: 1..5 for scenario patients A-E, >=10 for crowd patients."""
    global PID
    PID += 1
    if letter:
        email = f"patient.2212.{letter.lower()}@demo2212.medflow.vn"
        code = f"PAT-2{n:03d}"
    else:
        email = f"patient.2212.crowd-{n:03d}@demo2212.medflow.vn"
        code = f"PAT-2{n:03d}"
    uid = add_user(email)
    cccd_num = f"001{dob.year % 100:02d}{rng.randint(100000, 999999):06d}"[:12].ljust(12, "0")
    rec = dict(id=PID, user_id=uid, patient_code=code, full_name=name,
               date_of_birth=dob.isoformat(), gender=gender,
               phone=f"09{rng.randint(10000000, 99999999)}", email=email,
               identification_hash=sha256_hex(cccd_num), identification_last4=cccd_num[-4:],
               status="ACTIVE", address="Số 12 ngõ 5 phố Lê Duẩn, Phường Bến Nghé, Quận 1, TP. Hồ Chí Minh",
               blood_type=blood or rng.choice(["O+", "A+", "B+", None]),
               identification_hash_hmac=None, hash_version=None,
               emergency_contact_name="Người thân demo", emergency_contact_relationship="Con",
               emergency_contact_phone=f"08{rng.randint(10000000, 99999999)}",
               identity_status="VERIFIED", unverified_reason=None, identity_note=None)
    ROWS["patients"].append(rec)
    rec["_uid"] = uid
    return rec


SLOT_TIMES: dict[int, str] = {}


def slot_start_time(slot_id: int) -> str:
    if slot_id in SLOT_TIMES:
        return SLOT_TIMES[slot_id]
    row = next((s for s in ROWS["examination_slots"] if s["id"] == slot_id), None)
    if row:
        return row["starts_at"]
    raise KeyError(f"slot {slot_id} not found")


def add_slot(doctor: int, service: int, room: int, d: date, hh: int, mm: int,
             cap: int = 3, status: str = "OPEN") -> int:
    """Insert a new slot, or reuse the existing one when (doctor, starts_at) already
    exists in the cloned DB. When the room is occupied at that time (unique index
    uq_examination_slots_active_room_start) the start is shifted forward in 30-minute
    steps inside the same day until free. Returns the slot id either way."""
    key = (doctor, ts(d, hh, mm))
    if key in existing_slot_ids:
        return existing_slot_ids[key]
    start_dt = datetime(d.year, d.month, d.day, hh, mm)
    for _ in range(20):
        start_s = start_dt.strftime("%Y-%m-%d %H:%M:%S")
        key = (doctor, start_s)
        if key in existing_slot_ids:
            return existing_slot_ids[key]
        if (room, start_s) not in room_start_used:
            break
        start_dt += timedelta(minutes=30)
    else:
        raise RuntimeError(f"slot grid exhausted for doctor {doctor} room {room} on {d}")
    global SLOT_ID
    SLOT_ID += 1
    end_dt = start_dt + timedelta(minutes=30)
    ROWS["examination_slots"].append(dict(
        id=SLOT_ID, service_id=service, doctor_id=doctor, room_id=room,
        starts_at=start_s, ends_at=end_dt.strftime("%Y-%m-%d %H:%M:%S"),
        capacity=cap, status=status))
    existing_slot_ids[(doctor, start_s)] = SLOT_ID
    room_start_used.add((room, start_s))
    return SLOT_ID


def add_appointment(pid: int, slot_id: int, status: str, booked_at: str, channel: str,
                    reason: str, doctor: int, service: int, uid: int,
                    note: str | None = None, cancelled_at: str | None = None,
                    cancel_reason: str | None = None, quoted: bool = True) -> dict:
    global APP_ID
    APP_ID += 1
    rec = dict(id=APP_ID, appointment_code=f"APT-202612-{APP_ID}", patient_id=pid,
               slot_id=slot_id, booking_channel=channel, idempotency_key=None,
               reception_note=note, status=status, booked_by_user_id=uid, booked_at=booked_at,
               reason_for_visit=reason, cancellation_reason=cancel_reason, cancelled_at=cancelled_at,
               cancelled_by_user_id=CASHIER_USER if cancelled_at else None,
               root_appointment_id=None, rescheduled_from_appointment_id=None,
               quoted_price_amount=EXAM_PRICE[service] if quoted else None,
               quoted_price_source="SERVICE_DEFAULT" if quoted else None,
               quoted_price_mode="FRAME" if quoted else None,
               quoted_price_version="2026-01-01" if quoted else None,
               quoted_price_doctor_id=doctor if quoted else None,
               quoted_price_at=booked_at if quoted else None)
    ROWS["appointments"].append(rec)
    return rec


# Scan-code alphabet mirrors ScanCodePrefixes.Alphabet (no vowels/D/W/0O1IL) so the
# seeded codes pass backend validation. Format AP-XXXXXXXXXX, target_type APPOINTMENT.
SCAN_ALPHABET = "23456789BCFGHJKMNPQRSTVXZ"


def _new_scan_code(prefix: str) -> str:
    """Generate a unique scan code (prefix + 10 chars from SCAN_ALPHABET), checking
    collisions against codes already queued in this build."""
    existing = {r["code"] for r in ROWS["scan_codes"]}
    while True:
        code = prefix + "".join(random.choice(SCAN_ALPHABET) for _ in range(10))
        if code not in existing:
            return code


def issue_scan_code(target_type: str, target_id: int, prefix: str, created_at: str,
                    created_by: int) -> str:
    """Issue one scan_codes row mirroring ScanCodeIssuer (idempotent per target within
    this build: skips if a row for the same target_type+target_id is already queued)."""
    if any(r["target_type"] == target_type and r["target_id"] == target_id
           for r in ROWS["scan_codes"]):
        return next(r["code"] for r in ROWS["scan_codes"]
                    if r["target_type"] == target_type and r["target_id"] == target_id)
    global SCAN_ID
    SCAN_ID += 1
    code = _new_scan_code(prefix)
    ROWS["scan_codes"].append(dict(
        id=SCAN_ID, code=code, target_type=target_type, target_id=target_id,
        hospital_id=1, created_at=created_at, created_by_user_id=created_by,
        revoked_at=None, revoked_by_user_id=None))
    return code


def add_scan_code(appt: dict, letter: str, created_by: int) -> str:
    """Issue an APPOINTMENT scan code for a seeded scenario appointment, mirroring
    ScanCodeIssuer (idempotent per target). Records it for the printed output list."""
    code = issue_scan_code("APPOINTMENT", appt["id"], "AP-", appt["booked_at"], created_by)
    if not any(aid == appt["id"] for _, _, aid in SCAN_CODES):
        SCAN_CODES.append((letter, code, appt["id"]))
    return code


# Appointment statuses that are scannable-active at runtime (ScanResolveStateMapper:
# BOOKED/CONFIRMED/PENDING -> ACTIVE). CHECKED_IN/COMPLETED/CANCELLED/NO_SHOW are not.
SCANNABLE_APPT_STATUSES = {"BOOKED", "CONFIRMED", "PENDING"}
# Visit statuses that mean the patient is physically present / mid-flow (not terminal).
# Terminal: COMPLETED/CANCELLED/NO_SHOW. These are the checked-in visits a receptionist
# may pull up by scanning the VS- ticket.
SCANNABLE_VISIT_STATUSES = {"WAITING", "CHECKED_IN", "CALLED", "IN_CONSULTATION",
                            "IN_PROGRESS", "AWAITING_RESULTS", "PHARMACY",
                            "RETURN_CONSULTATION", "RETURN_WAITING"}


def issue_all_scan_codes() -> tuple[int, int]:
    """Pre-create scan codes for EVERY scannable seeded appointment and checked-in visit.

    Runtime mints scan codes lazily (detail view / ticket print / check-in), so without
    this a background patient can never be pulled up by scan at reception. Mirrors the
    runtime semantics: only active bookable appointments (BOOKED/CONFIRMED/PENDING) and
    non-terminal checked-in visits get codes; cancelled/no-show are skipped. Idempotent
    within the build via issue_scan_code. Returns (ap_count, visit_count) created here.
    Scan codes are owned by the seed build user (SYSTEM/CASHIER user) — match the A/B/C
    rows which use the patient's own uid; for the bulk pass we use CASHIER_USER, the same
    system actor used for walk-in creation."""
    ap_before = sum(1 for r in ROWS["scan_codes"] if r["target_type"] == "APPOINTMENT")
    vs_before = sum(1 for r in ROWS["scan_codes"] if r["target_type"] == "VISIT")
    for appt in ROWS["appointments"]:
        if appt["status"] in SCANNABLE_APPT_STATUSES:
            issue_scan_code("APPOINTMENT", appt["id"], "AP-", appt["booked_at"], CASHIER_USER)
    for visit in ROWS["visits"]:
        if visit["status"] in SCANNABLE_VISIT_STATUSES:
            issue_scan_code("VISIT", visit["id"], "VS-", visit["checked_in_at"], CASHIER_USER)
    ap_after = sum(1 for r in ROWS["scan_codes"] if r["target_type"] == "APPOINTMENT")
    vs_after = sum(1 for r in ROWS["scan_codes"] if r["target_type"] == "VISIT")
    return ap_after - ap_before, vs_after - vs_before


def add_visit(pid: int, doctor: int, room: int, appt: dict | None, status: str,
              checked_in: str, completed: str | None, purpose: str, reason: str,
              admin_status: str = "PENDING", admin_out: str | None = None,
              ready_return: str | None = None, service: int | None = None) -> dict:
    global VISIT_ID
    VISIT_ID += 1
    rec = dict(id=VISIT_ID, visit_code=f"VIS-202612-{VISIT_ID}", patient_id=pid,
               appointment_id=appt["id"] if appt else None, assigned_doctor_id=doctor,
               examination_room_id=room, checked_in_by_staff_id=CASHIER_STAFF,
               reason_for_visit=reason, status=status, checked_in_at=checked_in,
               completed_at=completed, completed_by_doctor_id=doctor if completed else None,
               ready_for_return_at=ready_return, last_present_date=checked_in[:10],
               presence_state="PRESENT", last_resumed_at=None,
               overdue_return_approved_by_doctor_id=None, overdue_return_approved_at=None,
               overdue_return_approval_note=None, overdue_return_result_snapshot=None,
               presence_session_no=1, administrative_status=admin_status,
               administrative_checked_out_at=admin_out,
               administrative_checked_out_by_user_id=CASHIER_USER if admin_out else None,
               administrative_note=None, return_incomplete_at=None, return_incomplete_reason=None,
               visit_purpose=purpose, follow_up_of_visit_id=None,
               confirmed_price_amount=EXAM_PRICE[service] if service else None,
               confirmed_price_source="SERVICE_DEFAULT" if service else None,
               confirmed_price_version="2026-01-01" if service else None,
               confirmed_price_doctor_id=doctor if service else None,
               confirmed_price_at=checked_in if service else None)
    ROWS["visits"].append(rec)
    return rec


def add_queue(visit: dict, point: int, qtype: str, status: str, day: date,
              scheduled: str | None, arrived: str | None, order: dict | None = None,
              rx: dict | None = None, ready: str | None = None, called: str | None = None,
              started: str | None = None, completed: str | None = None,
              arrival_class: str = "ON_TIME_OR_GRACE", presence: str = "PRESENT",
              manual_priority: str | None = None, blocked: str | None = None,
              source: str = "MANUAL", coordination_purpose: str | None = None,
              original_called: str | None = None, hold_expires: str | None = None,
              presence_confirmed: str | None | bool = None,
              queue_number: int | None = None) -> dict:
    global QUEUE_ID
    QUEUE_ID += 1
    # presence_confirmed: pass a timestamp string to override; default mirrors the
    # pre-068 behaviour (confirmed at arrival). Pass explicit False to force NULL —
    # required for AUTO_RETURN entries awaiting presence confirmation (migration 061).
    if presence_confirmed is False:
        confirmed_at = None
    elif isinstance(presence_confirmed, str):
        confirmed_at = presence_confirmed
    else:
        confirmed_at = arrived
    rec = dict(id=QUEUE_ID, visit_id=visit["id"], appointment_id=visit["appointment_id"],
               service_point_id=point, current_service_point_id=point,
               queue_date=day.isoformat(),
               queue_number=queue_number if queue_number else next_qnum(point, day.isoformat()),
               queue_type=qtype, status=status, scheduled_at=scheduled,
               presence_status=presence, arrived_at=arrived, arrival_class=arrival_class,
               manual_priority=manual_priority, state_version=1,
               ready_at=ready, called_at=called, started_at=started, completed_at=completed,
               blocked_reason=blocked, backfilled_at=None, backfill_reason=None,
               idempotency_key=None, coordination_purpose=coordination_purpose,
               diagnostic_order_id=order["id"] if order else None,
               prescription_id=rx["id"] if rx else None, source=source,
               presence_confirmed_at=confirmed_at,
               original_called_at=original_called, hold_expires_at=hold_expires)
    ROWS["queue_entries"].append(rec)
    key = (point, day.isoformat())
    if key not in FAIRNESS:
        FAIRNESS.add(key)
        ROWS["queue_fairness_states"].append(dict(
            service_point_id=point, queue_date=day.isoformat(), consecutive_priority_started=0,
            last_started_queue_entry_id=None, policy_version=1))
    if order is not None:
        ORDER_QUEUE_LINKS.append((order["id"], rec["id"]))
    return rec


def add_charge(visit: dict, ctype: str, service_id: int | None, price: int,
               order: dict | None = None, rx: dict | None = None, item: dict | None = None,
               medicine_id: int | None = None, qty: int | None = None,
               med_price: int | None = None) -> dict:
    global CHARGE_ID
    CHARGE_ID += 1
    rec = dict(id=CHARGE_ID, visit_id=visit["id"], service_id=service_id,
               diagnostic_order_id=order["id"] if order else None, unit_price=price,
               payment_requirement="REQUIRED", charge_type=ctype, status="ACTIVE",
               created_at=visit["checked_in_at"], cancelled_at=None,
               prescription_id=rx["id"] if rx else None,
               prescription_item_id=item["id"] if item else None,
               medicine_id=medicine_id, quantity=qty, medicine_unit_price=med_price,
               price_source="SERVICE_DEFAULT" if ctype != "MEDICINE" else None,
               price_version="2026-01-01" if ctype != "MEDICINE" else None,
               price_doctor_id=visit["assigned_doctor_id"] if ctype == "EXAMINATION" else None,
               price_confirmed_at=visit["checked_in_at"] if ctype != "MEDICINE" else None)
    ROWS["visit_charges"].append(rec)
    return rec


def add_payment(visit: dict, charges: list[dict], when: str, method: str,
                status: str = "PAID") -> dict:
    global PAY_ID, ALLOC_ID
    PAY_ID += 1
    total = sum(int(c["unit_price"]) for c in charges)
    rec = dict(id=PAY_ID, payment_code=f"PAY-2212-{PAY_ID}", visit_id=visit["id"], amount=total,
               external_reference=f"D2212{PAY_ID:08d}" if method == "VIETQR" else None,
               status=status, paid_at=when if status == "PAID" else None, created_at=when,
               visit_charge_id=None, payment_scope="ALLOCATED", payment_method=method,
               collected_by_staff_id=CASHIER_STAFF if method == "CASH" else None,
               idempotency_key=f"seed-2212-pay-{PAY_ID}" if method == "CASH" else None)
    ROWS["payments"].append(rec)
    alloc_status = "PAID" if status == "PAID" else "PENDING"
    for c in charges:
        ALLOC_ID += 1
        ROWS["payment_allocations"].append(dict(
            id=ALLOC_ID, payment_id=rec["id"], visit_charge_id=c["id"], visit_id=visit["id"],
            allocated_amount=int(c["unit_price"]), status=alloc_status, created_at=when))
    return rec


def add_diagnosis(visit: dict, code: str, clinical: str, when: str, status: str = "CONFIRMED",
                  primary: bool = True) -> None:
    global DIAG_ID
    iid, name = ICD_IDS[code]
    DIAG_ID += 1
    ROWS["visit_diagnoses"].append(dict(
        id=DIAG_ID, visit_id=visit["id"], icd10_code_id=iid, is_primary=primary,
        code_snapshot=code, name_snapshot=name, catalog_version="ICD10-VN-2021",
        clinical_diagnosis=clinical, status=status,
        confirmed_at=when if status == "CONFIRMED" else None,
        recorded_by_doctor_id=visit["assigned_doctor_id"], recorded_at=when))


def add_record(visit: dict, when: str, finalized: bool) -> None:
    global RECORD_ID, REV_ID
    RECORD_ID += 1
    REV_ID += 1
    ROWS["medical_records"].append(dict(
        id=RECORD_ID, visit_id=visit["id"], created_by_doctor_id=visit["assigned_doctor_id"],
        status="FINALIZED" if finalized else "DRAFT",
        finalized_at=when if finalized else None))
    vitals = '{"bp_systolic_mmhg": 118, "bp_diastolic_mmhg": 76, "pulse_bpm": 74, "temperature_c": 36.5, "spo2_percent": 98, "height_cm": 163, "weight_kg": 58}'
    ROWS["medical_record_revisions"].append(dict(
        id=REV_ID, medical_record_id=RECORD_ID, revision_no=1,
        presenting_complaint=visit["reason_for_visit"],
        symptom_history="Khởi phát vài ngày trước, không sốt cao, ăn uống giảm nhẹ.",
        relevant_history_allergies="Không ghi nhận dị ứng thuốc.",
        vital_signs=vitals,
        clinical_findings="Tỉnh táo, niêm mạc hồng, tim phổi không bất thường cấp.",
        clinical_conclusion="Điều trị ngoại trú, theo dõi triệu chứng.",
        edited_by_doctor_id=visit["assigned_doctor_id"], recorded_at=when,
        is_confirmed=finalized, amendment_reason=None,
        clinical_progression_note="Diễn tiến ổn định trong ngày.",
        clinical_interpretation="Chưa ghi nhận dấu hiệu nguy hiểm.",
        treatment_plan="Điều trị nội khoa, theo dõi triệu chứng.",
        discharge_instructions="Tái khám theo hẹn, dùng thuốc đúng liều.",
        follow_up_instructions="Tái khám sau 7-14 ngày nếu còn triệu chứng.",
        follow_up_date=None,
        warning_signs="Sốt cao, đau tăng, khó thở."))


def add_prescription(visit: dict, doctor: int, items: list[tuple[int, int]], issued: str,
                     status: str) -> dict:
    """items = [(medicine_id, qty)]"""
    global RX_ID, RX_ITEM_ID
    RX_ID += 1
    rx = dict(id=RX_ID, prescription_code=f"RX-2212-{RX_ID}", visit_id=visit["id"],
              prescribing_doctor_id=doctor, fulfillment_choice="HOSPITAL",
              status=status, issued_at=issued, created_at=issued,
              replaces_prescription_id=None)
    ROWS["prescriptions"].append(rx)
    for mid, qty in items:
        med = next(m for m in MEDICINES if m["id"] == mid)
        unit = med["dispensing_unit"].lower()
        RX_ITEM_ID += 1
        item = dict(id=RX_ITEM_ID, prescription_id=rx["id"], medicine_id=mid,
                    prescribed_quantity=qty, single_dose_quantity=1, single_dose_unit=unit,
                    dose_schedule_text=f"Uống 1 {unit} mỗi lần, ngày 2 lần.",
                    frequency="2 lần/ngày", duration_days=max(5, qty // 2),
                    administration_route="Uống", instructions="Uống sau ăn, đủ nước.")
        ROWS["prescription_items"].append(item)
        rx.setdefault("_items", []).append(item)
    return rx


def add_order(visit: dict, doctor: int, service_id: int, status: str, ordered_at: str,
              sequence: int = 1) -> dict:
    global ORDER_ID
    ORDER_ID += 1
    confirmed = status != "ORDERED"
    rec = dict(id=ORDER_ID, order_code=f"DIA-2212-{ORDER_ID}", visit_id=visit["id"],
               ordering_doctor_id=doctor, service_id=service_id, queue_entry_id=None,
               instruction="Thực hiện theo chỉ định lâm sàng.",
               required_for_conclusion=True, priority="NORMAL", status=status,
               confirmed_by_staff_id=CLS_STAFF_1 if confirmed else None,
               confirmed_at=ordered_at if confirmed else None, ordered_at=ordered_at,
               selection_status="ACCEPTED", deferred_until_date=None,
               validity_extended_until=None, revalidated_by_doctor_id=None,
               revalidated_at=None, revalidation_note=None,
               assigned_service_point_id=CLS_POINT[service_id], sequence_no=sequence)
    ROWS["diagnostic_orders"].append(rec)
    return rec


def add_result(order: dict, status: str, entered: str, finalized: str | None) -> None:
    global RESULT_ID, RESULT_VER_ID
    RESULT_ID += 1
    RESULT_VER_ID += 1
    done = status in ("VERIFIED", "FINALIZED")
    ROWS["diagnostic_results"].append(dict(
        id=RESULT_ID, diagnostic_order_id=order["id"], status=status,
        finalized_at=finalized, finalized_by_staff_id=CLS_STAFF_1 if done else None))
    ROWS["diagnostic_result_versions"].append(dict(
        id=RESULT_VER_ID, diagnostic_result_id=RESULT_ID, version_no=1,
        result_text="Kết quả trong giới hạn tham chiếu, không phát hiện bất thường cấp tính.",
        conclusion="Bình thường" if done else "Chờ kiểm tra lại",
        report_file_url=None, entered_by_staff_id=CLS_STAFF_2, entered_at=entered,
        is_finalized=done, verified_by_staff_id=CLS_STAFF_1 if done else None,
        verified_at=finalized if done else None, correction_reason=None))


def add_notification(pid: int, uid: int, appt_id: int, when: str, subject: str, body: str,
                     ntype: str, email: str) -> None:
    global NOTIF_ID
    NOTIF_ID += 1
    ROWS["notifications"].append(dict(
        id=NOTIF_ID, patient_id=pid, appointment_id=appt_id, visit_id=None, channel="EMAIL",
        recipient=email, subject=subject, body=body, status="SENT", retry_count=0,
        idempotency_key=f"2212-{ntype.lower()}-{appt_id}", scheduled_at=when, sent_at=when,
        last_error=None, created_at=when, read_at=None, notification_type=ntype,
        processing_token=None, lease_until=None, recipient_user_id=uid))


def add_audit(action: str, entity: str, entity_id: int, actor: int, when: str,
              change: str) -> None:
    global AUDIT_ID
    AUDIT_ID += 1
    ROWS["audit_logs"].append(dict(id=AUDIT_ID, actor_user_id=actor, hospital_id=1,
                                   action=action, entity_type=entity, entity_id=str(entity_id),
                                   reason=None, change_data=change, occurred_at=when,
                                   ip_address="10.20.1.15"))


# ---------------------------------------------------------------------------
# DB helpers
# ---------------------------------------------------------------------------
def conn_str(dbname: str) -> str:
    return f"host={PG_HOST} port={PG_PORT} user={PG_USER} password={PG_PASSWORD} dbname={dbname}"


def rebuild_database() -> None:
    with psycopg.connect(conn_str("postgres"), autocommit=True) as conn:
        with conn.cursor() as cur:
            cur.execute("SELECT 1 FROM pg_database WHERE datname = %s", (DST_DB,))
            exists = cur.fetchone() is not None
            if exists:
                cur.execute("SELECT pg_terminate_backend(pid) FROM pg_stat_activity "
                            "WHERE datname = %s AND pid <> pg_backend_pid()", (DST_DB,))
                cur.execute(f'DROP DATABASE "{DST_DB}"')
                print(f"[db] dropped existing {DST_DB}")
            cur.execute("SELECT pg_terminate_backend(pid) FROM pg_stat_activity "
                        "WHERE datname = %s AND pid <> pg_backend_pid()", (SRC_DB,))
            cur.execute(f'CREATE DATABASE "{DST_DB}" TEMPLATE "{SRC_DB}"')
            print(f"[db] created {DST_DB} from template {SRC_DB}")


# Schema migrations newer than the medflow_demo_v2 baseline that the clone must
# receive. v2 is frozen (owner's real demo DB) and deliberately does NOT carry the
# newest migrations, so every fresh clone of it starts behind. Only idempotent,
# schema-only migrations (every statement uses IF NOT EXISTS / IF EXISTS) belong
# here — they are safe to re-run on a clone that somehow already has them. Data
# backfills (064/065/067) are NOT listed: their effect is already baked into the
# v2 baseline data and re-running them would duplicate or corrupt rows.
POST_BASELINE_MIGRATIONS = [
    "066_visit_return_schedule_cancellation.sql",
    "068_queue_hold_cls_return.sql",
]


def apply_pending_migrations() -> None:
    """Apply post-baseline schema migrations missing from the v2 clone. Idempotent:
    every listed migration uses IF NOT EXISTS, so re-running on --seed-only (where the
    clone is kept) is a no-op. Skips a file silently if absent so the script still works
    if a migration is later squashed into the baseline."""
    mig_dir = ROOT / "database" / "migrations"
    with psycopg.connect(conn_str(DST_DB), autocommit=True) as conn:
        with conn.cursor() as cur:
            for fname in POST_BASELINE_MIGRATIONS:
                path = mig_dir / fname
                if not path.exists():
                    print(f"[migrations] skip missing {fname}")
                    continue
                sql = path.read_text(encoding="utf-8")
                # Strip psql-style comments-only noise is unnecessary; execute the whole
                # file. BEGIN/COMMIT inside the file are fine under autocommit because
                # psycopg3 runs them as plain statements.
                cur.execute(sql)
                print(f"[migrations] applied {fname}")


def close_stale_baseline_active_queues(conn) -> None:
    """Close CALLED/IN_PROGRESS queue entries left over from baseline v2 on days BEFORE
    the demo day (2026-12-22). v2 carries stale mid-service rows dated 2026-12-03
    (e.g. ultrasound point 209 IN_PROGRESS) that still occupy the scenario service points
    and rooms. They are 19-day-old abandoned consultations/services, unrealistic for a
    22/12 demo, and they block scenario flows (ultrasound self-routing, room capacity).

    Close semantics (consistent, no fabricated results):
      - queue entry -> SKIPPED, completed_at set, cleared blocking reason. SKIPPED (not
        COMPLETED) because the linked diagnostic orders have NO results — a COMPLETED
        order without a verified result would be inconsistent.
      - DIAGNOSTIC orders still pointing at such a queue -> back to ORDERED, queue link
        cleared, so the point is genuinely free and the order is not half-done.
    Only rows with queue_date < 2026-12-22 are touched; the demo-day rows the seed itself
    creates are unaffected. Original v2 DB is never modified (we operate on the clone).
    Idempotent: re-running finds nothing left in CALLED/IN_PROGRESS.
    """
    cur = conn.cursor()
    cur.execute(
        """SELECT id, queue_type, diagnostic_order_id FROM queue_entries
             WHERE queue_date < %s AND status IN ('CALLED','IN_PROGRESS')""",
        (DAY_S,))
    stale = cur.fetchall()
    if not stale:
        print("[baseline] no stale pre-demo CALLED/IN_PROGRESS queues")
        return
    qids = [r[0] for r in stale]
    # free diagnostic orders first (FK-safe), then close the queues
    cur.execute(
        """UPDATE diagnostic_orders SET status='ORDERED', queue_entry_id=NULL
             WHERE queue_entry_id = ANY(%s)""",
        (qids,))
    cur.execute(
        """UPDATE queue_entries
              SET status='SKIPPED', completed_at = COALESCE(called_at, arrived_at, ready_at),
                  blocked_reason=NULL, state_version = COALESCE(state_version,1) + 1
            WHERE id = ANY(%s)""",
        (qids,))
    conn.commit()
    print(f"[baseline] closed {len(qids)} stale pre-demo CALLED/IN_PROGRESS queues (SKIPPED)")


def wipe_own_rows(conn) -> None:
    """Delete everything the 2212 seed owns, in FK-safe order. Original v2 rows untouched."""
    cur = conn.cursor()
    # ids of patients/visits/appointments we own
    cur.execute("SELECT id FROM patients WHERE patient_code LIKE 'PAT-2%%' OR email LIKE '%%@demo2212.medflow.vn'")
    pids = [r[0] for r in cur.fetchall()]
    cur.execute("SELECT id FROM visits WHERE visit_code LIKE 'VIS-202612-3%%' OR visit_code LIKE 'VIS-202612-2%%' AND patient_id IN (SELECT id FROM patients WHERE patient_code LIKE 'PAT-2%%')")
    # simpler: any visit belonging to our patients OR with our id range
    cur.execute("SELECT id FROM visits WHERE patient_id = ANY(%s) OR id >= 3000 AND id < 4000", (pids,))
    vids = [r[0] for r in cur.fetchall()]
    cur.execute("SELECT id FROM appointments WHERE patient_id = ANY(%s) OR id BETWEEN 6000 AND 9999", (pids,))
    aids = [r[0] for r in cur.fetchall()]

    def del_where(table: str, sql: str, params=None) -> int:
        cur.execute(f'DELETE FROM "{table}" WHERE {sql}', params)
        return cur.rowcount

    n = 0
    if vids or aids or pids:
        vid_arr = vids or [-1]
        aid_arr = aids or [-1]
        pid_arr = pids or [-1]
        # leaf-most first
        n += del_where("clinical_session_recovery_requests", "queue_entry_id IN (SELECT id FROM queue_entries WHERE visit_id = ANY(%s) OR queue_date = %s)", (vid_arr, DAY_S))
        n += del_where("payment_allocations", "payment_id IN (SELECT id FROM payments WHERE payment_code LIKE 'PAY-2212-%%') OR visit_charge_id IN (SELECT id FROM visit_charges WHERE visit_id = ANY(%s))", (vid_arr,))
        n += del_where("payments", "payment_code LIKE 'PAY-2212-%%' OR visit_id = ANY(%s)", (vid_arr,))
        n += del_where("stock_transactions", "dispense_item_id IN (SELECT id FROM dispense_items WHERE dispense_id IN (SELECT id FROM medication_dispenses WHERE prescription_id IN (SELECT id FROM prescriptions WHERE prescription_code LIKE 'RX-2212-%%')))" )
        n += del_where("medicine_stock_reservations", "prescription_id IN (SELECT id FROM prescriptions WHERE prescription_code LIKE 'RX-2212-%%')")
        n += del_where("dispense_items", "dispense_id IN (SELECT id FROM medication_dispenses WHERE prescription_id IN (SELECT id FROM prescriptions WHERE prescription_code LIKE 'RX-2212-%%'))")
        n += del_where("medication_dispenses", "prescription_id IN (SELECT id FROM prescriptions WHERE prescription_code LIKE 'RX-2212-%%')")
        n += del_where("diagnostic_result_approvals", "diagnostic_result_id >= 8000 AND diagnostic_result_id < 9000")
        n += del_where("diagnostic_result_files", "diagnostic_result_id >= 8000 AND diagnostic_result_id < 9000")
        n += del_where("diagnostic_result_versions", "diagnostic_result_id >= 8000 AND diagnostic_result_id < 9000")
        n += del_where("diagnostic_results", "id >= 8000 AND id < 9000")
        n += del_where("visit_return_schedules", "visit_id = ANY(%s) OR id >= 19000", (vid_arr,))
        n += del_where("visit_charges", "visit_id = ANY(%s)", (vid_arr,))
        # circular FK orders<->queue_entries: clear both link directions first
        cur.execute('UPDATE "diagnostic_orders" SET "queue_entry_id" = NULL '
                    'WHERE order_code LIKE \'DIA-2212-%%\' OR visit_id = ANY(%s)', (vid_arr,))
        cur.execute('UPDATE "queue_entries" SET "diagnostic_order_id" = NULL '
                    'WHERE visit_id = ANY(%s) OR appointment_id = ANY(%s) OR queue_date = %s',
                    (vid_arr, aid_arr, DAY_S))
        n += del_where("diagnostic_orders", "order_code LIKE 'DIA-2212-%%' OR visit_id = ANY(%s)", (vid_arr,))
        n += del_where("queue_entries", "visit_id = ANY(%s) OR appointment_id = ANY(%s) OR queue_date = %s", (vid_arr, aid_arr, DAY_S))
        n += del_where("prescription_items", "prescription_id IN (SELECT id FROM prescriptions WHERE prescription_code LIKE 'RX-2212-%%' OR visit_id = ANY(%s))", (vid_arr,))
        n += del_where("prescriptions", "prescription_code LIKE 'RX-2212-%%' OR visit_id = ANY(%s)", (vid_arr,))
        n += del_where("medical_record_revisions", "medical_record_id >= 15000 AND medical_record_id < 16000")
        n += del_where("medical_records", "id >= 15000 AND id < 16000")
        n += del_where("visit_diagnoses", "visit_id = ANY(%s)", (vid_arr,))
        n += del_where("notifications", "idempotency_key LIKE '2212-%%' OR recipient LIKE '%%@demo2212.medflow.vn'")
        n += del_where("audit_logs", "change_data::text LIKE '%%demo2212%%' OR id >= 30000")
        n += del_where("scan_codes", "(target_type = 'APPOINTMENT' AND target_id = ANY(%s)) OR (target_type = 'VISIT' AND target_id = ANY(%s))", (aid_arr, vid_arr))
        n += del_where("visits", "id = ANY(%s)", (vid_arr,))
        n += del_where("appointments", "id = ANY(%s)", (aid_arr,))
        cur.execute('DELETE FROM "examination_slots" WHERE id >= 60000 AND NOT EXISTS ('
                    'SELECT 1 FROM appointments a WHERE a.slot_id = examination_slots.id)')
        n += cur.rowcount
        n += del_where("queue_fairness_states", "queue_date = %s", (DAY_S,))
        n += del_where("patient_family_links", "owner_patient_id = ANY(%s) OR member_patient_id = ANY(%s)", (pid_arr, pid_arr))
        n += del_where("patients", "patient_code LIKE 'PAT-2%%' OR email LIKE '%%@demo2212.medflow.vn'")
        n += del_where("user_roles", "user_id >= 3000")
        n += del_where("users", "email LIKE '%%@demo2212.medflow.vn' OR id >= 3000")
    conn.commit()
    print(f"[seed] wiped previous 2212 rows ({n} total)")


SCAN_COUNT_SUMMARY: dict = {"ap_new": 0, "vs_new": 0}

INSERT_COLS = {
    "users": ["id", "email", "password_hash", "auth_provider", "status", "email_verified_at",
              "failed_login_attempts", "locked_until"],
    "user_roles": ["user_id", "role_id"],
    "patients": ["id", "user_id", "patient_code", "full_name", "date_of_birth", "gender", "phone",
                 "email", "identification_hash", "identification_last4", "status", "address",
                 "blood_type", "identification_hash_hmac", "hash_version", "emergency_contact_name",
                 "emergency_contact_relationship", "emergency_contact_phone", "identity_status",
                 "unverified_reason", "identity_note"],
    "examination_slots": ["id", "service_id", "doctor_id", "room_id", "starts_at", "ends_at",
                          "capacity", "status"],
    "appointments": ["id", "appointment_code", "patient_id", "slot_id", "booking_channel",
                     "idempotency_key", "reception_note", "status", "booked_by_user_id",
                     "booked_at", "reason_for_visit", "cancellation_reason", "cancelled_at",
                     "cancelled_by_user_id", "root_appointment_id",
                     "rescheduled_from_appointment_id", "quoted_price_amount",
                     "quoted_price_source", "quoted_price_mode", "quoted_price_version",
                     "quoted_price_doctor_id", "quoted_price_at"],
    "visits": ["id", "visit_code", "patient_id", "appointment_id", "assigned_doctor_id",
               "examination_room_id", "checked_in_by_staff_id", "reason_for_visit", "status",
               "checked_in_at", "completed_at", "completed_by_doctor_id", "ready_for_return_at",
               "last_present_date", "presence_state", "last_resumed_at",
               "overdue_return_approved_by_doctor_id", "overdue_return_approved_at",
               "overdue_return_approval_note", "overdue_return_result_snapshot",
               "presence_session_no", "administrative_status", "administrative_checked_out_at",
               "administrative_checked_out_by_user_id", "administrative_note",
               "return_incomplete_at", "return_incomplete_reason", "visit_purpose",
               "follow_up_of_visit_id", "confirmed_price_amount", "confirmed_price_source",
               "confirmed_price_version", "confirmed_price_doctor_id", "confirmed_price_at"],
    "queue_entries": ["id", "visit_id", "appointment_id", "service_point_id",
                      "current_service_point_id", "queue_date", "queue_number", "queue_type",
                      "status", "scheduled_at", "presence_status", "arrived_at", "arrival_class",
                      "manual_priority", "state_version", "ready_at", "called_at", "started_at",
                      "completed_at", "blocked_reason", "backfilled_at", "backfill_reason",
                      "idempotency_key", "coordination_purpose", "diagnostic_order_id",
                      "prescription_id", "source", "presence_confirmed_at",
                      "original_called_at", "hold_expires_at"],
    "visit_diagnoses": ["id", "visit_id", "icd10_code_id", "is_primary", "code_snapshot",
                        "name_snapshot", "catalog_version", "clinical_diagnosis", "status",
                        "confirmed_at", "recorded_by_doctor_id", "recorded_at"],
    "medical_records": ["id", "visit_id", "created_by_doctor_id", "status", "finalized_at"],
    "medical_record_revisions": ["id", "medical_record_id", "revision_no", "presenting_complaint",
                                 "symptom_history", "relevant_history_allergies", "vital_signs",
                                 "clinical_findings", "clinical_conclusion",
                                 "edited_by_doctor_id", "recorded_at", "is_confirmed",
                                 "amendment_reason", "clinical_progression_note",
                                 "clinical_interpretation", "treatment_plan",
                                 "discharge_instructions", "follow_up_instructions",
                                 "follow_up_date", "warning_signs"],
    "prescriptions": ["id", "prescription_code", "visit_id", "prescribing_doctor_id",
                      "fulfillment_choice", "status", "issued_at", "created_at",
                      "replaces_prescription_id"],
    "prescription_items": ["id", "prescription_id", "medicine_id", "prescribed_quantity",
                           "single_dose_quantity", "single_dose_unit", "dose_schedule_text",
                           "frequency", "duration_days", "administration_route", "instructions"],
    "diagnostic_orders": ["id", "order_code", "visit_id", "ordering_doctor_id", "service_id",
                          "queue_entry_id", "instruction", "required_for_conclusion", "priority",
                          "status", "confirmed_by_staff_id", "confirmed_at", "ordered_at",
                          "selection_status", "deferred_until_date", "validity_extended_until",
                          "revalidated_by_doctor_id", "revalidated_at", "revalidation_note",
                          "assigned_service_point_id", "sequence_no"],
    "diagnostic_results": ["id", "diagnostic_order_id", "status", "finalized_at",
                           "finalized_by_staff_id"],
    "diagnostic_result_versions": ["id", "diagnostic_result_id", "version_no", "result_text",
                                   "conclusion", "report_file_url", "entered_by_staff_id",
                                   "entered_at", "is_finalized", "verified_by_staff_id",
                                   "verified_at", "correction_reason"],
    "visit_charges": ["id", "visit_id", "service_id", "diagnostic_order_id", "unit_price",
                      "payment_requirement", "charge_type", "status", "created_at", "cancelled_at",
                      "prescription_id", "prescription_item_id", "medicine_id", "quantity",
                      "medicine_unit_price", "price_source", "price_version", "price_doctor_id",
                      "price_confirmed_at"],
    "payments": ["id", "payment_code", "visit_id", "amount", "external_reference", "status",
                 "paid_at", "created_at", "visit_charge_id", "payment_scope", "payment_method",
                 "collected_by_staff_id", "idempotency_key"],
    "payment_allocations": ["id", "payment_id", "visit_charge_id", "visit_id", "allocated_amount",
                            "status", "created_at"],
    "visit_return_schedules": ["id", "hospital_id", "visit_id", "diagnostic_order_id",
                               "schedule_code", "expected_result_at", "scheduled_return_at",
                               "status", "instructions", "note", "arrived_at", "no_show_at",
                               "incomplete_at", "reschedule_count", "created_at",
                               "created_by_user_id", "updated_at", "updated_by_user_id",
                               "last_status_changed_at", "version"],
    "notifications": ["id", "patient_id", "appointment_id", "visit_id", "channel", "recipient",
                      "subject", "body", "status", "retry_count", "idempotency_key",
                      "scheduled_at", "sent_at", "last_error", "created_at", "read_at",
                      "notification_type", "processing_token", "lease_until",
                      "recipient_user_id"],
    "audit_logs": ["id", "actor_user_id", "hospital_id", "action", "entity_type", "entity_id",
                   "reason", "change_data", "occurred_at", "ip_address"],
    "queue_fairness_states": ["service_point_id", "queue_date", "consecutive_priority_started",
                              "last_started_queue_entry_id", "policy_version"],
    "scan_codes": ["id", "code", "target_type", "target_id", "hospital_id", "created_at",
                   "created_by_user_id", "revoked_at", "revoked_by_user_id"],
}

INSERT_ORDER = [
    "users", "user_roles", "patients", "examination_slots", "appointments", "visits",
    "visit_diagnoses", "medical_records", "medical_record_revisions", "prescriptions",
    "prescription_items", "diagnostic_orders", "diagnostic_results",
    "diagnostic_result_versions", "queue_entries", "queue_fairness_states", "visit_charges",
    "payments", "payment_allocations", "visit_return_schedules", "notifications", "audit_logs",
    "scan_codes",
]


def insert_rows(conn) -> None:
    cur = conn.cursor()
    for table in INSERT_ORDER:
        rows = ROWS[table]
        if not rows:
            continue
        cols = INSERT_COLS[table]
        sql = (f'INSERT INTO "{table}" (' + ", ".join(f'"{c}"' for c in cols) + ") VALUES (" +
               ", ".join("%s" for _ in cols) + ")")
        data = [tuple(r.get(c) for c in cols) for r in rows]
        cur.executemany(sql, data)
    # link diagnostic_orders.queue_entry_id
    for oid, qid in ORDER_QUEUE_LINKS:
        cur.execute('UPDATE "diagnostic_orders" SET "queue_entry_id" = %s WHERE "id" = %s', (qid, oid))
    # follow-up links
    for child, parent in FOLLOW_LINKS:
        cur.execute('UPDATE "visits" SET "follow_up_of_visit_id" = %s WHERE "id" = %s', (parent, child))
    # sequence alignment: explicit ids above the current sequence value must not
    # collide with later app-generated inserts
    for table in ("users", "patients", "examination_slots", "appointments", "visits",
                  "queue_entries", "visit_charges", "payments", "payment_allocations",
                  "prescriptions", "prescription_items", "diagnostic_orders",
                  "diagnostic_results", "diagnostic_result_versions", "visit_diagnoses",
                  "medical_records", "medical_record_revisions", "visit_return_schedules",
                  "notifications", "audit_logs", "scan_codes"):
        cur.execute(
            f'SELECT setval(pg_get_serial_sequence(%s, \'id\'), '
            f'GREATEST(COALESCE((SELECT MAX("id") FROM "{table}"), 0), 1), true)',
            (table,))
    conn.commit()
    total = sum(len(v) for v in ROWS.values())
    print(f"[seed] inserted {total} rows across {sum(1 for v in ROWS.values() if v)} tables")


# ---------------------------------------------------------------------------
# Scenario builders
# ---------------------------------------------------------------------------
CROWD_NAMES = [
    ("Nguyễn Văn An", "MALE"), ("Trần Thị Bích", "FEMALE"), ("Lê Văn Cường", "MALE"),
    ("Phạm Thị Dung", "FEMALE"), ("Hoàng Văn Đức", "MALE"), ("Huỳnh Thị Em", "FEMALE"),
    ("Phan Văn Phong", "MALE"), ("Vũ Thị Giang", "FEMALE"), ("Võ Văn Hải", "MALE"),
    ("Đặng Thị Hạnh", "FEMALE"), ("Bùi Văn Hùng", "MALE"), ("Đỗ Thị Hương", "FEMALE"),
    ("Hồ Văn Khánh", "MALE"), ("Ngô Thị Lan", "FEMALE"), ("Dương Văn Long", "MALE"),
    ("Lý Thị Mai", "FEMALE"), ("Đinh Văn Nam", "MALE"), ("Trịnh Thị Nga", "FEMALE"),
    ("Mai Văn Phúc", "MALE"), ("Tô Thị Quỳnh", "FEMALE"), ("Lương Văn Sơn", "MALE"),
    ("Cao Thị Thảo", "FEMALE"), ("Đào Văn Tuấn", "MALE"), ("Tạ Thị Vân", "FEMALE"),
    ("Phùng Văn Việt", "MALE"), ("Vương Thị Xuân", "FEMALE"), ("Thái Văn Yên", "MALE"),
    ("Chu Thị Ánh", "FEMALE"), ("Lâm Văn Bảo", "MALE"), ("Hà Thị Chi", "FEMALE"),
    ("Đồng Văn Dũng", "MALE"), ("Tăng Thị Duyên", "FEMALE"), ("Hứa Văn Giang", "MALE"),
    ("La Thị Hà", "FEMALE"), ("Mạc Văn Hòa", "MALE"), ("Ninh Thị Huệ", "FEMALE"),
    ("Quách Văn Khoa", "MALE"), ("Thạch Thị Linh", "FEMALE"), ("Triệu Văn Minh", "MALE"),
    ("Ông Thị Nhung", "FEMALE"),
]

crowd_counter = 9  # patient numbers 2010+ -> PAT-2010...


def crowd_patient(age_min: int = 20, age_max: int = 65) -> dict:
    global crowd_counter
    crowd_counter += 1
    name, gender = CROWD_NAMES[(crowd_counter - 10) % len(CROWD_NAMES)]
    age = rng.randint(age_min, age_max)
    dob = date(DAY.year - age, rng.randint(1, 12), rng.randint(1, 28))
    return add_patient(crowd_counter, f"{name} (đ {crowd_counter})", dob, gender)


def gi_exam_state_machine(pid_row: dict, doctor: int, room: int, point: int, state: str,
                          hh: int, mm: int, icd: tuple[str, str] | None = None,
                          service: int = SVC_GI_FIRST, diag_service: int | None = None,
                          has_appt: bool = True) -> dict:
    """One crowd patient lifecycle. States:
    COMPLETED / AWAITING_RESULTS / IN_CONSULTATION / CALLED / WAITING / SKIPPED /
    DEFERRED / PHARMACY_WAITING / PHARMACY_DONE / RETURN_WAITING.
    `hh:mm` is the patient's slot time. Checked-in patients consume one of the
    existing BOOKED appointments is NOT possible (those belong to other crowd
    patients); instead their own appointment is created on the same slot, which
    is exactly how shared-capacity slots work in production."""
    dept_key = "GI" if doctor in (DOC_GI, DOC_GI_ALT) else "NOI"
    dept_icd = ICD[dept_key]
    reason = REASON_GI if dept_key == "GI" else REASON_NOI
    code, _name = icd or dept_icd[rng.randrange(len(dept_icd))]
    slot = add_slot(doctor, service, room, DAY, hh, mm)
    sched = slot_start_time(slot)
    appt = None
    if has_appt:
        appt = add_appointment(pid_row["id"], slot, "CHECKED_IN", ts(BOOKED_DAY, 9),
                               "ONLINE", reason, doctor, service, pid_row["_uid"], quoted=True)
    checked_in = plus(sched, -12)
    completed_exam = plus(sched, 25)

    if state == "COMPLETED":
        visit = add_visit(pid_row["id"], doctor, room, appt, "COMPLETED", checked_in, completed_exam,
                          "FIRST_VISIT", reason, admin_status="CHECKED_OUT",
                          admin_out=plus(completed_exam, 20), service=service)
        add_record(visit, completed_exam, True)
        add_diagnosis(visit, code, "Chẩn đoán tiêu hóa, điều trị ngoại trú.", completed_exam)
        q = add_queue(visit, point, "EXAMINATION", "COMPLETED", DAY, sched, checked_in,
                      ready=checked_in, called=plus(checked_in, 10), started=plus(checked_in, 12),
                      completed=completed_exam)
        ch = [add_charge(visit, "EXAMINATION", service, EXAM_PRICE[service])]
        add_payment(visit, ch, plus(completed_exam, 15), rng.choice(["CASH", "VIETQR"]))
        return visit

    if state == "AWAITING_RESULTS":
        dsid = diag_service or 11
        visit = add_visit(pid_row["id"], doctor, room, appt, "AWAITING_RESULTS", checked_in, None,
                          "FIRST_VISIT", reason, service=service)
        add_record(visit, completed_exam, False)
        add_diagnosis(visit, code, "Chẩn đoán sơ bộ, chờ kết quả cận lâm sàng.", completed_exam,
                      status="PROVISIONAL")
        add_queue(visit, point, "EXAMINATION", "COMPLETED", DAY, sched, checked_in,
                  ready=checked_in, called=plus(checked_in, 8), started=plus(checked_in, 10),
                  completed=completed_exam)
        # Diagnostic points used by scenarios (E/F/G) must stay busy-but-not-blocked:
        # seed backlog orders ORDERED + queue WAITING, never IN_PROGRESS occupying the
        # CLS room at demo start (same capacity rule as the exam rooms above).
        order = add_order(visit, doctor, dsid, "ORDERED",
                          plus(completed_exam, 2))
        add_queue(visit, CLS_POINT[dsid], "DIAGNOSTIC",
                  "WAITING", DAY,
                  plus(completed_exam, 2), plus(completed_exam, 4), order=order,
                  ready=plus(completed_exam, 4),
                  started=None)
        ch1 = add_charge(visit, "EXAMINATION", service, EXAM_PRICE[service])
        ch2 = add_charge(visit, "DIAGNOSTIC", dsid, CLS_PRICE[dsid], order=order)
        add_payment(visit, [ch1, ch2], checked_in, "VIETQR")
        return visit

    if state == "IN_CONSULTATION":
        visit = add_visit(pid_row["id"], doctor, room, appt, "IN_CONSULTATION", checked_in, None,
                          "FIRST_VISIT", reason, service=service)
        started = ts(DAY, 14, 52)
        add_queue(visit, point, "EXAMINATION", "IN_PROGRESS", DAY, sched, checked_in,
                  ready=checked_in, called=plus(started, -2), started=started)
        ch = [add_charge(visit, "EXAMINATION", service, EXAM_PRICE[service])]
        add_payment(visit, ch, checked_in, "CASH")
        return visit

    if state == "CALLED":
        visit = add_visit(pid_row["id"], doctor, room, appt, "CHECKED_IN", checked_in, None,
                          "FIRST_VISIT", reason, service=service)
        called = ts(DAY, 14, 58)
        add_queue(visit, point, "EXAMINATION", "CALLED", DAY, sched, checked_in,
                  ready=checked_in, called=called)
        ch = [add_charge(visit, "EXAMINATION", service, EXAM_PRICE[service])]
        add_payment(visit, ch, checked_in, "VIETQR")
        return visit

    if state == "WAITING":
        visit = add_visit(pid_row["id"], doctor, room, appt, "CHECKED_IN", checked_in, None,
                          "FIRST_VISIT", reason, service=service)
        add_queue(visit, point, "EXAMINATION", "WAITING", DAY, sched, checked_in, ready=checked_in)
        ch = [add_charge(visit, "EXAMINATION", service, EXAM_PRICE[service])]
        add_payment(visit, ch, checked_in, rng.choice(["CASH", "VIETQR"]))
        return visit

    if state == "SKIPPED":
        visit = add_visit(pid_row["id"], doctor, room, appt, "WAITING", checked_in, None,
                          "FIRST_VISIT", reason, service=service)
        called = ts(DAY, 13, 40)
        add_queue(visit, point, "EXAMINATION", "SKIPPED", DAY, sched, checked_in,
                  ready=checked_in, called=called, presence="LEFT",
                  blocked="Gọi 3 lần không có mặt, qua lượt lúc 13:42")
        ch = [add_charge(visit, "EXAMINATION", service, EXAM_PRICE[service])]
        add_payment(visit, ch, checked_in, "CASH")
        return visit

    if state == "DEFERRED":
        visit = add_visit(pid_row["id"], doctor, room, appt, "CHECKED_IN", checked_in, None,
                          "FIRST_VISIT", reason, service=service)
        add_queue(visit, point, "EXAMINATION", "DEFERRED", DAY, sched, checked_in,
                  ready=checked_in, presence="LEFT",
                  blocked="Bệnh nhân xin về trước, hẹn quay lại buổi chiều")
        ch = [add_charge(visit, "EXAMINATION", service, EXAM_PRICE[service])]
        add_payment(visit, ch, checked_in, "CASH")
        return visit

    if state == "PHARMACY_WAITING":
        visit = add_visit(pid_row["id"], doctor, room, appt, "PHARMACY", checked_in, completed_exam,
                          "FIRST_VISIT", reason, service=service)
        add_record(visit, completed_exam, True)
        add_diagnosis(visit, code, "Điều trị ngoại trú tiêu hóa, kê đơn nhà thuốc.", completed_exam)
        add_queue(visit, point, "EXAMINATION", "COMPLETED", DAY, sched, checked_in,
                  ready=checked_in, called=plus(checked_in, 8), started=plus(checked_in, 10),
                  completed=completed_exam)
        items = pick_meds(2, rng.randint(1, 3))
        rx = add_prescription(visit, doctor, items, completed_exam, "ISSUED")
        ch = [add_charge(visit, "EXAMINATION", service, EXAM_PRICE[service])]
        for item in rx["_items"]:
            med = next(m for m in MEDICINES if m["id"] == item["medicine_id"])
            ch.append(add_charge(visit, "MEDICINE", None,
                                 item["prescribed_quantity"] * med["price"], rx=rx, item=item,
                                 medicine_id=item["medicine_id"], qty=item["prescribed_quantity"],
                                 med_price=med["price"]))
        add_queue(visit, POINT_PHARMACY, "PHARMACY", rng.choice(["WAITING", "READY"]), DAY,
                  completed_exam, plus(completed_exam, 5), rx=rx, ready=plus(completed_exam, 5),
                  source="AUTO_PHARMACY")
        add_payment(visit, ch, plus(completed_exam, 3), "VIETQR")
        return visit

    if state == "PHARMACY_DONE":
        visit = add_visit(pid_row["id"], doctor, room, appt, "COMPLETED", checked_in, completed_exam,
                          "FIRST_VISIT", reason, admin_status="CHECKED_OUT",
                          admin_out=plus(completed_exam, 40), service=service)
        add_record(visit, completed_exam, True)
        add_diagnosis(visit, code, "Điều trị ngoại trú tiêu hóa, đã cấp thuốc.", completed_exam)
        add_queue(visit, point, "EXAMINATION", "COMPLETED", DAY, sched, checked_in,
                  ready=checked_in, called=plus(checked_in, 8), started=plus(checked_in, 10),
                  completed=completed_exam)
        items = pick_meds(2, rng.randint(1, 2))
        rx = add_prescription(visit, doctor, items, completed_exam, "DISPENSED")
        ch = [add_charge(visit, "EXAMINATION", service, EXAM_PRICE[service])]
        for item in rx["_items"]:
            med = next(m for m in MEDICINES if m["id"] == item["medicine_id"])
            ch.append(add_charge(visit, "MEDICINE", None,
                                 item["prescribed_quantity"] * med["price"], rx=rx, item=item,
                                 medicine_id=item["medicine_id"], qty=item["prescribed_quantity"],
                                 med_price=med["price"]))
        add_queue(visit, POINT_PHARMACY, "PHARMACY", "COMPLETED", DAY, completed_exam,
                  plus(completed_exam, 5), rx=rx, ready=plus(completed_exam, 5),
                  called=plus(completed_exam, 15), started=plus(completed_exam, 16),
                  completed=plus(completed_exam, 20), source="AUTO_PHARMACY")
        add_payment(visit, ch, plus(completed_exam, 10), "CASH")
        return visit

    if state == "RETURN_WAITING":
        # patient saw doctor in the morning, diagnostics done at noon, now back waiting to read results
        dsid = diag_service or 19
        visit = add_visit(pid_row["id"], doctor, room, appt, "AWAITING_RESULTS", checked_in, None,
                          "FIRST_VISIT", reason, ready_return=ts(DAY, 14, 30), service=service)
        add_record(visit, completed_exam, False)
        add_diagnosis(visit, code, "Đã có kết quả cận lâm sàng, chờ bác sĩ đọc kết quả.",
                      completed_exam, status="PROVISIONAL")
        add_queue(visit, point, "EXAMINATION", "COMPLETED", DAY, sched, checked_in,
                  ready=checked_in, called=plus(checked_in, 8), started=plus(checked_in, 10),
                  completed=completed_exam)
        order = add_order(visit, doctor, dsid, "COMPLETED", plus(completed_exam, 2))
        add_result(order, "VERIFIED", plus(completed_exam, 60), plus(completed_exam, 70))
        add_queue(visit, CLS_POINT[dsid], "DIAGNOSTIC", "COMPLETED", DAY, plus(completed_exam, 2),
                  plus(completed_exam, 5), order=order, ready=plus(completed_exam, 5),
                  started=plus(completed_exam, 30), completed=plus(completed_exam, 55))
        add_queue(visit, point, "RETURN_CONSULTATION", "WAITING", DAY, ts(DAY, 14, 30),
                  ts(DAY, 14, 28), ready=ts(DAY, 14, 30), source="AUTO_RETURN")
        ch1 = add_charge(visit, "EXAMINATION", service, EXAM_PRICE[service])
        ch2 = add_charge(visit, "DIAGNOSTIC", dsid, CLS_PRICE[dsid], order=order)
        add_payment(visit, [ch1, ch2], checked_in, "VIETQR")
        return visit

    raise RuntimeError(f"unknown state {state}")


def pick_meds(count_pool: int, n: int) -> list[tuple[int, int]]:
    picks = rng.sample(MEDICINES, min(n, len(MEDICINES)))
    return [(m["id"], rng.choice([10, 20, 30])) for m in picks]


def build_scenario_data(conn) -> None:
    """Build all rows in memory."""
    global RETURN_ID
    cur = conn.cursor()
    # runtime lookups -------------------------------------------------------
    cur.execute("SELECT id, doctor_id, room_id, starts_at FROM examination_slots "
                "WHERE starts_at::date IN ('2026-12-22','2026-12-21','2026-11-30')")
    for sid, did, rid, st in cur.fetchall():
        key = st.strftime("%Y-%m-%d %H:%M:%S")
        if did is not None:
            existing_slot_ids[(did, key)] = sid
        room_start_used.add((rid, key))
        SLOT_TIMES[sid] = key
    # queue numbers continue from the per-(point, day) max already in the DB
    cur.execute("SELECT service_point_id, queue_date, max(queue_number) FROM queue_entries "
                "WHERE queue_date IN ('2026-12-22','2026-12-21','2026-11-30') "
                "GROUP BY 1, 2")
    for spid, qdate, qmax in cur.fetchall():
        if qmax:
            QUEUE_NUM[(spid, qdate.isoformat())] = int(qmax)
    # fairness rows already present in the DB must not be re-inserted (PK on point+date)
    cur.execute("SELECT service_point_id, queue_date FROM queue_fairness_states")
    for spid, qdate in cur.fetchall():
        FAIRNESS.add((spid, qdate.isoformat()))
    codes_needed = sorted({c for grp in ICD.values() for c, _ in grp} |
                          {"J18.9", "R10.1", "K29.5", "K21.9", "Z00.0", "K57.9", "K58.0",
                           "K59.9", "K76.0", "K31.7", "K63.9", "R50.9", "R51", "R53", "R42",
                           "R55", "D50.9", "M79.7", "I49.9"})   # I49.9: scenario E cardiac dx
    cur.execute("SELECT code, id, name_vi FROM icd10_codes WHERE code = ANY(%s)", (codes_needed,))
    for code, iid, name in cur.fetchall():
        ICD_IDS[code] = (iid, name)
    missing = [c for c in codes_needed if c not in ICD_IDS]
    if missing:
        raise RuntimeError(f"ICD codes missing in catalog: {missing}")

    cur.execute("""SELECT m.id, m.name, m.dispensing_unit, p.price_amount,
                          (SELECT b.id FROM medicine_batches b WHERE b.medicine_id = m.id
                             AND NOT b.is_blocked AND b.quantity_on_hand > 100
                             ORDER BY b.expiry_date LIMIT 1) AS batch_id
                     FROM medicines m
                     JOIN medicine_prices p ON p.medicine_id = m.id
                    WHERE m.is_active AND m.id >= 101
                    ORDER BY m.id LIMIT 40""")
    for mid, name, unit, price, batch in cur.fetchall():
        MEDICINES.append(dict(id=mid, name=name, dispensing_unit=unit, price=int(price),
                              batch_id=batch))

    # ====================================================================
    # 1) Scenario patients A–E (fixed identities, PAT-2001..2005)
    # ====================================================================
    patient_a = add_patient(1, "Nguyễn Thị Anh (A)", date(1990, 4, 12), "FEMALE", letter="A", blood="O+")
    patient_b = add_patient(2, "Trần Văn Bình (B)", date(1985, 7, 3), "MALE", letter="B", blood="A+")
    patient_c = add_patient(3, "Lê Thị Cẩm (C)", date(1993, 2, 25), "FEMALE", letter="C", blood="B+")
    patient_d = add_patient(4, "Phạm Văn Đạt (D)", date(1948, 5, 15), "MALE", letter="D", blood="O+")
    patient_e = add_patient(5, "Hoàng Thị Em (E)", date(1979, 9, 8), "FEMALE", letter="E", blood="A+")

    # ====================================================================
    # 2) Slots grid for 22/12 afternoon 13:00–16:30 for the 4 demo doctors.
    #    Most slots get appointments (đầy lịch 14:00–16:30).
    # ====================================================================
    slot_grid: dict[tuple[int, int, int], int] = {}
    for doctor, room, service in ((DOC_GI, ROOM_GI, SVC_GI_FIRST), (DOC_GI_ALT, ROOM_GI_ALT, SVC_GI_FIRST),
                                  (DOC_NOI, ROOM_NOI, SVC_NOI_FIRST), (DOC_NOI2, ROOM_NOI, SVC_NOI_FIRST)):
        for hh, mm in ((13, 0), (13, 30), (14, 0), (14, 30), (15, 0), (15, 30), (16, 0), (16, 30)):
            # v2 already has a DOC-004 slot at 14:00 22/12 — skip exact collision, reuse it
            key = (doctor, hh, mm)
            existing = existing_slot_ids.get((doctor, ts(DAY, hh, mm)))
            if existing:
                slot_grid[key] = existing
                continue
            sid = add_slot(doctor, service, room, DAY, hh, mm)
            slot_grid[key] = sid

    # ------------------------------------------------------------------
    # 2b) Evening on-call slots 17:00–21:00 for the scenario doctors, so the demo
    #     (which can run past 17:00 once the clock advances) never hits "Ngoài ca
    #     trực" mid-scenario. The doctor duty-room resolver just needs ONE active
    #     examination_slots row covering the current time. Room uniqueness
    #     (uq_examination_slots_active_room_start) means two doctors sharing the
    #     NOI room 16 cannot both start at 17:00 — DOC-010 already holds 17:00–17:30,
    #     so DOC-009 (the named NOI scenario doctor for D) takes the evening room
    #     from 17:30. Idempotent: skipped when an equivalent evening row already
    #     exists in the cloned DB.
    # ------------------------------------------------------------------
    def add_evening_slot(doctor: int, service: int, room: int, start_hh: int, start_mm: int) -> None:
        global SLOT_ID
        start_dt = datetime(DAY.year, DAY.month, DAY.day, start_hh, start_mm)
        end_dt = datetime(DAY.year, DAY.month, DAY.day, 21, 0)
        start_s = start_dt.strftime("%Y-%m-%d %H:%M:%S")
        end_s = end_dt.strftime("%Y-%m-%d %H:%M:%S")
        if (doctor, start_s) in existing_slot_ids:
            return
        if (room, start_s) in room_start_used:
            return  # another doctor already on-call in this room at this start
        SLOT_ID += 1
        ROWS["examination_slots"].append(dict(
            id=SLOT_ID, service_id=service, doctor_id=doctor, room_id=room,
            starts_at=start_s, ends_at=end_s, capacity=3, status="OPEN"))
        existing_slot_ids[(doctor, start_s)] = SLOT_ID
        room_start_used.add((room, start_s))

    add_evening_slot(DOC_GI, SVC_GI_FIRST, ROOM_GI, 17, 0)        # DOC-004 rm12 17:00-21:00
    add_evening_slot(DOC_GI_ALT, SVC_GI_FIRST, ROOM_GI_ALT, 17, 0)  # DOC-005 rm13 17:00-21:00
    add_evening_slot(DOC_NOI, SVC_NOI_FIRST, ROOM_NOI, 17, 30)      # DOC-009 rm16 17:30-21:00 (after DOC-010)

    # ====================================================================
    # 3) BOOKED appointments filling 14:00–16:30 (crowd, not yet arrived).
    #    3 of them are patients whose slot is 15:30/16:00 but who arrive
    #    EARLY and are already waiting at 15:00 ("hẹn ca sau đến sớm").
    # ====================================================================
    # seat budget per slot (capacity 3): non-arriving BOOKED crowd. Scenario patients
    # and early birds occupy the remaining seats; totals never exceed capacity.
    def per_slot_fill(doctor: int, hh: int, mm: int, target: int) -> None:
        service = SVC_GI_FIRST if doctor in (DOC_GI, DOC_GI_ALT) else SVC_NOI_FIRST
        for _ in range(target):
            p = crowd_patient()
            add_appointment(p["id"], slot_grid[(doctor, hh, mm)], "BOOKED",
                            ts(BOOKED_DAY, rng.randint(8, 20)), "ONLINE",
                            REASON_GI if doctor in (DOC_GI, DOC_GI_ALT) else REASON_NOI,
                            doctor, service, p["_uid"], quoted=True)

    # GI DOC-004: 15:00 full (2+A), 15:30 full (1+2 birds), 16:00 full (2+1 bird),
    # 14:00/14:30 nearly full (2 seats); other doctors 2 seats each (gần đầy).
    for doctor in (DOC_GI, DOC_GI_ALT, DOC_NOI, DOC_NOI2):
        for hh, mm in ((14, 0), (14, 30), (15, 0), (15, 30), (16, 0), (16, 30)):
            seats = 1 if (doctor == DOC_GI and (hh, mm) == (15, 30)) else 2
            per_slot_fill(doctor, hh, mm, seats)

    # 3 early birds at doctor GI (DOC-004) are already waiting (checked in ~14:25-14:33)
    # although their slot is 15:30/16:00 — the "3 bệnh nhân ca sau đến trước đang chờ"
    # of scenario B. They hold CHECKED_IN appointments on those later slots.
    for i in range(3):
        p = crowd_patient()
        slot = slot_grid[(DOC_GI, 15, 30) if i < 2 else (DOC_GI, 16, 0)]
        sched = ts(DAY, 15, 30) if i < 2 else ts(DAY, 16, 0)
        appt = add_appointment(p["id"], slot, "CHECKED_IN", ts(BOOKED_DAY, 10), "ONLINE",
                               REASON_GI, DOC_GI, SVC_GI_FIRST, p["_uid"], quoted=True)
        arrived = ts(DAY, 14, 25 + i * 4)   # 14:25, 14:29, 14:33 — well before their slot
        visit = add_visit(p["id"], DOC_GI, ROOM_GI, appt, "CHECKED_IN", arrived, None,
                          "FIRST_VISIT", REASON_GI, service=SVC_GI_FIRST)
        add_queue(visit, POINT_DOC4_GI, "EXAMINATION", "WAITING", DAY, sched, arrived,
                  ready=arrived, arrival_class="EARLY")
        ch = [add_charge(visit, "EXAMINATION", SVC_GI_FIRST, EXAM_PRICE[SVC_GI_FIRST])]
        add_payment(visit, ch, arrived, "VIETQR")

    # ====================================================================
    # 4) PATIENT A — đã đặt lịch, CHƯA check-in. Theo domain MedFlow, khoản
    #    phí khám chỉ phát sinh khi check-in (Pay Before Service) nên không
    #    thể có payment trước visit; bước "thanh toán QR" của kịch bản A diễn
    #    ra live trong demo (xác nhận bằng thao tác có sẵn), không phải seed.
    #    Seed chỉ cần: appointment BOOKED 15:00 GI DOC-004, zero visit 22/12.
    # ====================================================================
    slot_a = slot_grid[(DOC_GI, 15, 0)]
    appt_a = add_appointment(patient_a["id"], slot_a, "BOOKED", ts(BOOKED_DAY, 9, 30), "ONLINE",
                             REASON_GI, DOC_GI, SVC_GI_FIRST, patient_a["_uid"], quoted=True,
                             note="BN đặt lịch online, sẽ thanh toán phí khám khi check-in (Pay Before Service).")
    add_notification(patient_a["id"], patient_a["_uid"], appt_a["id"], ts(BOOKED_DAY, 9, 31),
                     "Xác nhận đặt lịch khám Tiêu hóa 15:00 ngày 22/12/2026",
                     "Bạn đã đặt lịch thành công. Vui lòng đến trước 15 phút và thanh toán phí khám khi check-in.",
                     "APPOINTMENT_BOOKED", patient_a["email"])
    add_scan_code(appt_a, "A", patient_a["_uid"])

    # ====================================================================
    # 5) PATIENT B — hẹn 14:30 GI DOC-004, sẽ đến muộn trong ân hạn.
    #    CHƯA check-in: appointment BOOKED only. 3 early birds above are
    #    the crowd waiting ahead of him, but B is appointment-protected.
    # ====================================================================
    slot_b = add_slot(DOC_GI, SVC_GI_FIRST, ROOM_GI, DAY, 14, 55)
    appt_b = add_appointment(patient_b["id"], slot_b, "BOOKED", ts(BOOKED_DAY, 14, 5), "ONLINE",
                             REASON_GI, DOC_GI, SVC_GI_FIRST, patient_b["_uid"], quoted=True,
                             note="BN hẹn 14:55, dự kiến đến muộn khoảng 15:00-15:10 (trong ân hạn 15 phút).")
    add_notification(patient_b["id"], patient_b["_uid"], appt_b["id"], ts(BOOKED_DAY, 14, 6),
                     "Xác nhận đặt lịch khám Tiêu hóa 14:55 ngày 22/12/2026",
                     "Lịch hẹn của bạn đã được xác nhận. Ân hạn đến muộn 15 phút.",
                     "APPOINTMENT_BOOKED", patient_b["email"])
    add_scan_code(appt_b, "B", patient_b["_uid"])

    # ====================================================================
    # 6) PATIENT C — hẹn GI 13:30, KHÔNG đến → NO_SHOW (hết hạn/đã huỷ).
    #    Sau đó C đăng ký lại walk-in chiều: seed keeps only the NO_SHOW
    #    appointment as the starting point (re-registration happens live).
    #    Additionally the seed pre-creates the *re-booked* appointment? No —
    #    scenario says C re-registers during the demo. Starting point: C has
    #    a NO_SHOW GI appointment on 22/12.
    # ====================================================================
    slot_c = add_slot(DOC_GI, SVC_GI_FIRST, ROOM_GI, DAY, 13, 30)
    appt_c = add_appointment(patient_c["id"], slot_c, "NO_SHOW", ts(BOOKED_DAY, 16, 20), "ONLINE",
                             REASON_GI, DOC_GI, SVC_GI_FIRST, patient_c["_uid"], quoted=True,
                             cancelled_at=None, cancel_reason=None,
                             note="BN không đến trong thời gian cho phép; lịch hết hiệu lực 13:50.")
    add_notification(patient_c["id"], patient_c["_uid"], appt_c["id"], ts(DAY, 13, 51),
                     "Lịch khám 13:30 đã hết hiệu lực do không đến",
                     "Lịch hẹn của bạn đã bị huỷ do quá giờ ân hạn. Vui lòng đăng ký lại tại quầy.",
                     "APPOINTMENT_NO_SHOW", patient_c["email"])
    add_scan_code(appt_c, "C", patient_c["_uid"])

    # ====================================================================
    # 7) PATIENT D — walk-in ưu tiên (76 tuổi tại 22/12/2026).
    #    Old visit 30/11/2026 at NOI with ICD-10 + prescription dispensed.
    #    Today: NO visit yet (walk-in created live at reception).
    # ====================================================================
    slot_d_old = add_slot(DOC_NOI, SVC_NOI_FIRST, ROOM_NOI, D_PAST, 9, 0)
    appt_d_old = add_appointment(patient_d["id"], slot_d_old, "CHECKED_IN", ts(D_PAST, 7, 30),
                                 "COUNTER", REASON_NOI, DOC_NOI, SVC_NOI_FIRST, patient_d["_uid"],
                                 quoted=True)
    din, dout = ts(D_PAST, 9, 0), ts(D_PAST, 9, 35)
    visit_d_old = add_visit(patient_d["id"], DOC_NOI, ROOM_NOI, appt_d_old, "COMPLETED", din, dout,
                            "FIRST_VISIT", REASON_NOI, admin_status="CHECKED_OUT",
                            admin_out=plus(dout, 30), service=SVC_NOI_FIRST)
    add_record(visit_d_old, dout, True)
    add_diagnosis(visit_d_old, "I10", "Tăng huyết áp vô căn, điều trị thuốc uống hằng ngày.", dout)
    add_diagnosis(visit_d_old, "M54.5", "Đau thắt lưng do thoái hóa, theo dõi thêm.", dout,
                  primary=False)
    add_queue(visit_d_old, POINT_DOC9_NOI, "EXAMINATION", "COMPLETED", D_PAST, din, din,
              ready=din, called=plus(din, 5), started=plus(din, 7), completed=dout)
    items = pick_meds(2, 2)
    rx_d = add_prescription(visit_d_old, DOC_NOI, items, dout, "DISPENSED")
    ch = [add_charge(visit_d_old, "EXAMINATION", SVC_NOI_FIRST, EXAM_PRICE[SVC_NOI_FIRST])]
    for item in rx_d["_items"]:
        med = next(m for m in MEDICINES if m["id"] == item["medicine_id"])
        ch.append(add_charge(visit_d_old, "MEDICINE", None, item["prescribed_quantity"] * med["price"],
                             rx=rx_d, item=item, medicine_id=item["medicine_id"],
                             qty=item["prescribed_quantity"], med_price=med["price"]))
    add_queue(visit_d_old, POINT_PHARMACY, "PHARMACY", "COMPLETED", D_PAST, dout, plus(dout, 5),
              rx=rx_d, ready=plus(dout, 5), called=plus(dout, 12), started=plus(dout, 13),
              completed=plus(dout, 18), source="AUTO_PHARMACY")
    add_payment(visit_d_old, ch, plus(dout, 10), "CASH")

    # ====================================================================
    # 8) PATIENT E — bệnh nhân TIM MẠCH, chỉ định CLS 22/12 chưa thực hiện.
    #    Hôm qua 21/12: khám tim mạch DOC-007 (phòng 14, điểm 104), chỉ định
    #    Điện tâm đồ (21) + Bộ lipid máu (14), đã thanh toán, kết quả chưa có.
    #    Starting point: orders ORDERED, no queue entries yet for 22/12.
    #
    #    TẠI SAO TIM MẠCH / DOC-007 (PM chọn hướng A): lượt quay lại của E được
    #    ReturnAutoEnrollmentService mint vào điểm khám của bác sĩ lần 1
    #    (ResolveClinicalServicePoint theo visit.ExaminationRoomId + AssignedDoctorId).
    #    Mọi phòng GI (DOC-003/004/005) đều bị các lịch hẹn đặt trước bảo vệ
    #    (isAppointmentProtected + HasSafeGap) nên RETURN_CONSULTATION không bao giờ
    #    fast-track — E không gọi vào kết luận được. DOC-007 phòng 14 điểm 104 sạch
    #    hoàn toàn (không lịch hẹn chiều nào) nên E gọi được như G. E là bệnh nhân
    #    tim mạch ngay từ lượt khám hôm trước nên khớp lâm sàng.
    # ====================================================================
    DOC_CARD_E = 7                 # DOC-007, cardiology, room 14 — bác sĩ của E
    ROOM_CARD_E = 14
    POINT_DOC7_CARD = 104          # doctor 7 exam point — clean dedicated room
    SVC_CARD_E = 2                 # EX-CARD-01 Khám Tim mạch lần đầu
    CARD_E_EXAM_PRICE = 220000
    SVC_ECG = 21                   # Điện tâm đồ -> point 211 (quiet, self-routes)
    SVC_LIPID = 14                 # Bộ lipid máu -> point 204 (self-routes)
    REASON_CARD_E = "Đau ngực trái, hồi hộp đánh trống ngực kéo dài"

    # evening on-call slot so DOC-007 is never "Ngoài ca trực" when the demo clock
    # runs past 17:00 — same pattern as the GI/NOI doctors. Room 14 has no other
    # doctor evening conflict in the v2 baseline.
    add_evening_slot(DOC_CARD_E, SVC_CARD_E, ROOM_CARD_E, 17, 0)

    slot_e = add_slot(DOC_CARD_E, SVC_CARD_E, ROOM_CARD_E, PREV, 15, 0)
    appt_e = add_appointment(patient_e["id"], slot_e, "CHECKED_IN", ts(PREV, 8, 15), "ONLINE",
                             REASON_CARD_E, DOC_CARD_E, SVC_CARD_E, patient_e["_uid"], quoted=True)
    ein = ts(PREV, 15, 0)
    eout = ts(PREV, 15, 30)
    visit_e = add_visit(patient_e["id"], DOC_CARD_E, ROOM_CARD_E, appt_e, "AWAITING_RESULTS", ein, None,
                        "FIRST_VISIT", REASON_CARD_E, service=SVC_CARD_E)
    visit_e["confirmed_price_amount"] = CARD_E_EXAM_PRICE
    # record stays DRAFT (1-visit return structure, same correction as G): only
    # finalized when the doctor completes the return session. revision is_confirmed=False.
    add_record(visit_e, eout, False)
    ROWS["medical_record_revisions"][-1]["clinical_conclusion"] = None
    ROWS["medical_record_revisions"][-1]["clinical_interpretation"] = "Chờ đọc kết quả điện tâm đồ và bộ lipid máu."
    add_diagnosis(visit_e, "I49.9", "Nghi rối loạn nhịp tim, chờ kết quả điện tâm đồ và bộ lipid máu.",
                  eout, status="PROVISIONAL")
    add_queue(visit_e, POINT_DOC7_CARD, "EXAMINATION", "COMPLETED", PREV, ein, ein,
              ready=ein, called=plus(ein, 5), started=plus(ein, 7), completed=eout)
    order_e1 = add_order(visit_e, DOC_CARD_E, SVC_ECG, "ORDERED", eout, sequence=1)
    order_e2 = add_order(visit_e, DOC_CARD_E, SVC_LIPID, "ORDERED", plus(eout, 1), sequence=2)
    ch1 = add_charge(visit_e, "EXAMINATION", SVC_CARD_E, CARD_E_EXAM_PRICE)
    ch2 = add_charge(visit_e, "DIAGNOSTIC", SVC_ECG, CLS_PRICE[SVC_ECG], order=order_e1)
    ch3 = add_charge(visit_e, "DIAGNOSTIC", SVC_LIPID, CLS_PRICE[SVC_LIPID], order=order_e2)
    add_payment(visit_e, [ch1, ch2, ch3], ts(PREV, 15, 35), "VIETQR")
    # return schedule: expected back today when results are done
    RETURN_ID += 1
    ROWS["visit_return_schedules"].append(dict(
        id=RETURN_ID, hospital_id=1, visit_id=visit_e["id"], diagnostic_order_id=order_e2["id"],
        schedule_code=f"RS-2212-{RETURN_ID:04d}", expected_result_at=ts(DAY, 15, 0),
        scheduled_return_at=ts(DAY, 15, 0), status="SCHEDULED",
        instructions="Làm điện tâm đồ + xét nghiệm bộ lipid máu trong ngày 22/12 rồi quay lại phòng khám Tim mạch đọc kết quả.",
        note=None, arrived_at=None, no_show_at=None, incomplete_at=None, reschedule_count=0,
        created_at=ts(PREV, 15, 32), created_by_user_id=CASHIER_USER, updated_at=None,
        updated_by_user_id=None, last_status_changed_at=ts(PREV, 15, 32), version=1))

    # ====================================================================
    # 9) CROWD — bối cảnh đông trên các phòng chính của demo.
    # ====================================================================
    # NOTE: scenario rooms (A-E doctors, CLS points, return-to-doctor queue) must be
    # BUSY with WAITING/backlog patients but must NOT hold capacity-occupying
    # IN_CONSULTATION/CALLED entries at demo start — otherwise the doctor cannot make
    # the first live call of the scenario (room capacity is consumed). Non-blocking
    # states (COMPLETED/PHARMACY_*/AWAITING_RESULTS/RETURN_WAITING/WAITING/SKIPPED/
    # DEFERRED) keep the room crowded without occupying the single consultation slot.
    # --- GI DOC-004: busy all afternoon. Mix of states. ---------------------
    gi_states = [
        ("COMPLETED", 8, 0), ("COMPLETED", 8, 30), ("PHARMACY_DONE", 8, 0),
        ("AWAITING_RESULTS", 13, 0), ("RETURN_WAITING", 8, 30), ("PHARMACY_WAITING", 13, 30),
        ("COMPLETED", 13, 0), ("COMPLETED", 13, 30), ("WAITING", 12, 0),
        ("PHARMACY_WAITING", 9, 0), ("SKIPPED", 8, 0), ("DEFERRED", 8, 30),
    ]
    for state, hh, mm in gi_states:
        gi_exam_state_machine(crowd_patient(), DOC_GI, ROOM_GI, POINT_DOC4_GI, state, hh, mm)

    # --- GI DOC-005 (phòng GI thứ hai, ít đông hơn nhưng vẫn có) ------------
    for state, hh, mm in [("COMPLETED", 8, 0), ("AWAITING_RESULTS", 13, 0),
                          ("COMPLETED", 13, 0), ("WAITING", 13, 30), ("WAITING", 12, 0),
                          ("PHARMACY_WAITING", 8, 30), ("PHARMACY_WAITING", 9, 0),
                          ("SKIPPED", 8, 0), ("COMPLETED", 8, 30)]:
        gi_exam_state_machine(crowd_patient(), DOC_GI_ALT, ROOM_GI_ALT, POINT_DOC5_GI, state, hh, mm)

    # --- NOI DOC-009 ---------------------------------------------------------
    for state, hh, mm in [("COMPLETED", 8, 0), ("COMPLETED", 8, 30), ("COMPLETED", 13, 30),
                          ("WAITING", 13, 0), ("AWAITING_RESULTS", 13, 0),
                          ("PHARMACY_WAITING", 8, 0), ("PHARMACY_WAITING", 9, 30),
                          ("RETURN_WAITING", 8, 30),
                          ("SKIPPED", 8, 30)]:
        gi_exam_state_machine(crowd_patient(), DOC_NOI, ROOM_NOI, POINT_DOC9_NOI, state, hh, mm,
                              service=SVC_NOI_FIRST, diag_service=13)
    # --- NOI DOC-010 ---------------------------------------------------------
    for state, hh, mm in [("COMPLETED", 8, 0), ("WAITING", 13, 0),
                          ("COMPLETED", 13, 30), ("AWAITING_RESULTS", 13, 0), ("DEFERRED", 8, 0),
                          ("PHARMACY_WAITING", 8, 30), ("PHARMACY_WAITING", 9, 0)]:
        gi_exam_state_machine(crowd_patient(), DOC_NOI2, ROOM_NOI, POINT_DOC10_NOI, state, hh, mm,
                              service=SVC_NOI_FIRST, diag_service=13)

    # ====================================================================
    # 11) Walk-in crowd (no appointment): a few at NOI & GI-2 queues + 1
    #     priority elderly walk-in already waiting (proves ordering).
    # ====================================================================
    for i in range(3):
        p = crowd_patient()
        doctor, room, point = (DOC_NOI2, ROOM_NOI, POINT_DOC10_NOI) if i < 2 else (DOC_GI_ALT, ROOM_GI_ALT, POINT_DOC5_GI)
        service = SVC_NOI_FIRST if doctor in (DOC_NOI, DOC_NOI2) else SVC_GI_FIRST
        arrived = ts(DAY, 14, 10 + i * 7)
        visit = add_visit(p["id"], doctor, room, None, "WAITING", arrived, None,
                          "FIRST_VISIT", REASON_NOI if service == SVC_NOI_FIRST else REASON_GI,
                          service=service)
        add_queue(visit, point, "EXAMINATION", "WAITING", DAY, None, arrived,
                  ready=arrived, arrival_class="WALK_IN")
        ch = [add_charge(visit, "EXAMINATION", service, EXAM_PRICE[service])]
        add_payment(visit, ch, arrived, "CASH")
        add_audit("WALK_IN_VISIT_CREATED", "VISIT", visit["id"], CASHIER_USER, arrived,
                  '{"source":"demo2212","note":"Walk-in crowd patient"}')

    p = crowd_patient(age_min=75, age_max=85)
    arrived = ts(DAY, 14, 20)
    visit = add_visit(p["id"], DOC_NOI, ROOM_NOI, None, "WAITING", arrived, None,
                      "FIRST_VISIT", REASON_NOI, service=SVC_NOI_FIRST)
    add_queue(visit, POINT_DOC9_NOI, "EXAMINATION", "WAITING", DAY, None, arrived,
              ready=arrived, arrival_class="WALK_IN", manual_priority="ELDERLY")
    ch = [add_charge(visit, "EXAMINATION", SVC_NOI_FIRST, EXAM_PRICE[SVC_NOI_FIRST])]
    add_payment(visit, ch, arrived, "CASH")
    add_audit("WALK_IN_VISIT_CREATED", "VISIT", visit["id"], CASHIER_USER, arrived,
              '{"source":"demo2212","note":"Priority elderly walk-in (>=75)"}')

    # ====================================================================
    # 12) Extra CLS queue load on points 201/202/209 from OTHER doctors'
    #     patients (already covered by AWAITING_RESULTS rows above) plus a
    #     couple of standalone entries to reach 8–15 per busy point.
    #     Counted below in verify; if short, top up with DEFERRED/SKIPPED.
    # ====================================================================
    # No IN_PROGRESS here: these CLS points are where scenario E/F/G run, so the room
    # must be free to accept the live order. Keep each dedicated point's ACTIVE backlog
    # (WAITING/READY, the count ResolveForAssignment sorts on) deliberately LOW — the
    # shared rooms below are seeded busier, so a live order always load-balances onto
    # its dedicated point (ultrasound -> 209, blood work -> 201/202) with no manual move.
    # COMPLETED/DEFERRED/SKIPPED still give the queue a crowded look without adding to
    # the active backlog the router measures.
    CLS_STATE_ROTATION = {
        201: ["COMPLETED", "DEFERRED", "WAITING", "SKIPPED", "COMPLETED", "READY"],
        202: ["DEFERRED", "COMPLETED", "WAITING", "SKIPPED", "COMPLETED", "READY"],
        209: ["COMPLETED", "DEFERRED", "WAITING", "SKIPPED", "COMPLETED", "READY"],
    }
    cls_rotation_idx: dict[int, int] = {201: 0, 202: 0, 209: 0}
    cls_counts: dict[int, int] = {}
    for qrow in ROWS["queue_entries"]:
        if qrow["queue_type"] == "DIAGNOSTIC" and qrow["queue_date"] == DAY_S:
            cls_counts[qrow["service_point_id"]] = cls_counts.get(qrow["service_point_id"], 0) + 1
    cls_src_doctors = [
        (DOC_GI, ROOM_GI, POINT_DOC4_GI), (DOC_GI_ALT, ROOM_GI_ALT, POINT_DOC5_GI),
        (DOC_NOI, ROOM_NOI, POINT_DOC9_NOI), (DOC_NOI2, ROOM_NOI, POINT_DOC10_NOI),
    ]
    cls_src_idx = 0
    for point in POINTS_CLS_BUSY:
        while cls_counts.get(point, 0) < 8:
            svc = next(s for s, pt in CLS_POINT.items() if pt == point)
            p = crowd_patient()
            doctor, room, dpoint = cls_src_doctors[cls_src_idx % len(cls_src_doctors)]
            cls_src_idx += 1
            service = SVC_GI_FIRST if doctor in (DOC_GI, DOC_GI_ALT) else SVC_NOI_FIRST
            reason = REASON_GI if doctor in (DOC_GI, DOC_GI_ALT) else REASON_NOI
            hh, mm = (11, 0) if cls_src_idx % 2 == 1 else (11, 30)
            slot = add_slot(doctor, service, room, DAY, hh, mm)
            sched = slot_start_time(slot)
            appt = add_appointment(p["id"], slot, "CHECKED_IN", ts(DAY, 7, 30), "COUNTER",
                                   reason, doctor, service, p["_uid"], quoted=True)
            cin = sched
            cout = plus(sched, 25)
            visit = add_visit(p["id"], doctor, room, appt, "AWAITING_RESULTS", cin, None,
                              "FIRST_VISIT", reason, service=service)
            add_record(visit, cout, False)
            icode = ICD["GI" if doctor in (DOC_GI, DOC_GI_ALT) else "NOI"][0][0]
            add_diagnosis(visit, icode, "Chờ kết quả cận lâm sàng.", cout,
                          status="PROVISIONAL")
            add_queue(visit, dpoint, "EXAMINATION", "COMPLETED", DAY, sched, cin,
                      ready=cin, called=plus(cin, 5), started=plus(cin, 7), completed=cout)
            state = CLS_STATE_ROTATION[point][cls_rotation_idx[point] % len(CLS_STATE_ROTATION[point])]
            cls_rotation_idx[point] += 1
            order_status = "COMPLETED" if state == "COMPLETED" else (
                "IN_PROGRESS" if state == "IN_PROGRESS" else "ORDERED")
            order = add_order(visit, doctor, svc, order_status, cout)
            kwargs: dict = dict(ready=plus(cout, 5))
            if state == "IN_PROGRESS":
                kwargs.update(called=ts(DAY, 14, 40), started=ts(DAY, 14, 42))
            elif state == "COMPLETED":
                add_result(order, "VERIFIED", ts(DAY, 14, 10), ts(DAY, 14, 20))
                kwargs.update(called=ts(DAY, 13, 40), started=ts(DAY, 13, 42),
                              completed=ts(DAY, 14, 5))
            elif state == "DEFERRED":
                kwargs.update(presence="LEFT", blocked="Bệnh nhân xin hoãn, chờ quay lại")
            elif state == "SKIPPED":
                kwargs.update(called=ts(DAY, 13, 50), presence="LEFT",
                              blocked="Gọi không có mặt, qua lượt")
            add_queue(visit, point, "DIAGNOSTIC", state, DAY, cout, plus(cout, 5), order=order,
                      source="AUTO_CLS", **kwargs)
            ch1 = add_charge(visit, "EXAMINATION", service, EXAM_PRICE[service])
            ch2 = add_charge(visit, "DIAGNOSTIC", svc, CLS_PRICE[svc], order=order)
            add_payment(visit, [ch1, ch2], cin, "VIETQR")
            cls_counts[point] = cls_counts.get(point, 0) + 1

    # 12a) Baseline ACTIVE backlog in the SHARED diagnostic rooms (213/215/216/217).
    #   ResolveForAssignment sorts compatible points by least WAITING+READY first and
    #   only then prefers the service-dedicated point. Because these shared rooms are
    #   service-agnostic they compete for every CLS service, so they must carry a
    #   HIGHER active backlog than any dedicated point (which we keep at <=2 active).
    #   5 active each keeps the shared rooms busy yet always above the dedicated ones
    #   (dedicated active backlog stays <=4: at most 2 rotation WAITING/READY + the few
    #   AWAITING_RESULTS overflow orders), so a fresh order never spills here. Each entry
    #   is a real dept-4 service whose own dedicated point was momentarily full — exactly
    #   how a shared room legitimately accumulates overflow in production. svc choices
    #   match the room modality:
    SHARED_CLS_BACKLOG = {213: 20, 215: 21, 216: 20, 217: 20}  # X-ray overflow=20, EKG overflow=21
    for spoint, ssvc in SHARED_CLS_BACKLOG.items():
        for k in range(5):
            p = crowd_patient()
            doctor, room, dpoint = cls_src_doctors[cls_src_idx % len(cls_src_doctors)]
            cls_src_idx += 1
            service = SVC_GI_FIRST if doctor in (DOC_GI, DOC_GI_ALT) else SVC_NOI_FIRST
            reason = REASON_GI if doctor in (DOC_GI, DOC_GI_ALT) else REASON_NOI
            hh, mm = (10, 0) if k % 2 == 0 else (10, 30)
            slot = add_slot(doctor, service, room, DAY, hh, mm)
            sched = slot_start_time(slot)
            appt = add_appointment(p["id"], slot, "CHECKED_IN", ts(DAY, 7, 30), "COUNTER",
                                   reason, doctor, service, p["_uid"], quoted=True)
            cin = sched
            cout = plus(sched, 25)
            visit = add_visit(p["id"], doctor, room, appt, "AWAITING_RESULTS", cin, None,
                              "FIRST_VISIT", reason, service=service)
            add_record(visit, cout, False)
            icode = ICD["GI" if doctor in (DOC_GI, DOC_GI_ALT) else "NOI"][0][0]
            add_diagnosis(visit, icode, "Chờ kết quả cận lâm sàng.", cout, status="PROVISIONAL")
            add_queue(visit, dpoint, "EXAMINATION", "COMPLETED", DAY, sched, cin,
                      ready=cin, called=plus(cin, 5), started=plus(cin, 7), completed=cout)
            order = add_order(visit, doctor, ssvc if ssvc in CLS_POINT else 20, "ORDERED", cout)
            order["assigned_service_point_id"] = spoint  # overflow landed in the shared room
            qstate = "WAITING" if k % 2 == 0 else "READY"
            add_queue(visit, spoint, "DIAGNOSTIC", qstate, DAY, cout, plus(cout, 5), order=order,
                      ready=plus(cout, 5), source="AUTO_CLS")
            eff_svc = order["service_id"]
            ch1 = add_charge(visit, "EXAMINATION", service, EXAM_PRICE[service])
            ch2 = add_charge(visit, "DIAGNOSTIC", eff_svc, CLS_PRICE[eff_svc], order=order)
            add_payment(visit, [ch1, ch2], cin, "VIETQR")

    # 12b) Staff coverage for the SHARED diagnostic rooms (service_id IS NULL):
    #   213 X-quang 2, 215 Thăm dò tim mạch, 216 X-quang 1, 217 Thăm dò hô hấp.
    #   These rooms are legitimate load-balancing targets in ResolveForAssignment
    #   (ordered by least waiting count first), so an order CAN land here when the
    #   dedicated service point is busy. They must therefore have an active KTV or
    #   the technician flow dead-ends. The base v2 data staffs only 201-212, so the
    #   seed tops up the shared rooms idempotently. cls.v2.01 (staff 151) covers 213
    #   so the demo account can serve X-ray overflow too.
    conn.cursor().execute(
        """
        INSERT INTO diagnostic_staff_assignments
            (staff_id, service_point_id, hospital_id, effective_from, effective_to,
             is_active, reason, created_at, created_by_user_id)
        SELECT s.staff_id, s.point, 1, DATE '2026-11-01', NULL, true,
               'Phân công phòng cận lâm sàng', NOW(), 1067
        FROM (VALUES (151,213),(152,215),(153,216),(154,217)) AS s(staff_id,point)
        WHERE NOT EXISTS (
            SELECT 1 FROM diagnostic_staff_assignments d
            WHERE d.staff_id = s.staff_id AND d.service_point_id = s.point AND d.is_active)
        """
    )

    # 13) NO_SHOW / CANCELLED appointments for realism (no visits).
    for i in range(4):
        p = crowd_patient()
        doctor = DOC_GI if i % 2 == 0 else DOC_NOI
        room = ROOM_GI if doctor == DOC_GI else ROOM_NOI
        service = SVC_GI_FIRST if doctor == DOC_GI else SVC_NOI_FIRST
        slot = add_slot(doctor, service, room, DAY, 10 + i // 2, 0)
        status = "NO_SHOW" if i % 2 == 0 else "CANCELLED"
        add_appointment(p["id"], slot, status, ts(BOOKED_DAY, 8 + i), "ONLINE",
                        REASON_GI if doctor == DOC_GI else REASON_NOI, doctor, service,
                        p["_uid"], quoted=True,
                        cancelled_at=ts(DAY, 8, 0) if status == "CANCELLED" else None,
                        cancel_reason="Bệnh nhân bận việc gia đình" if status == "CANCELLED" else None)

    # ====================================================================
    # 14) SCENARIO G — queue-hold (migration 068) at DOC-006 / room 15 / point 103,
    #     isolated from scenarios A–F. G (PAT-2006) is a RETURN_CONSULTATION patient
    #     who was called at 19:38, is absent but inside the hold grace window, and
    #     must keep his held position ahead of normal waiting walk-ins H1/H2.
    #
    #     hold_expires_at choice: the seed is static, so the wall-clock anchor is the
    #     intended demo start (15:00) — useless for an evening run because the sweep
    #     would have expired it long before 19:40. Instead we anchor on the LIVE run's
    #     observed demo window: the acceptance session runs the clock past 19:40, so
    #     the seed stages G pre-called at 19:38 with hold_expires_at = 21:55 (start of
    #     the demo evening window + the 40-minute pre-staged margin the PM asked for,
    #     NOT the default 15). Documented in plans; the live patch runner recomputes
    #     the exact value as demo-now + 40 at build time. A future reseed that starts
    #     the clock at 15:00 must PUT the dev clock forward (or re-run the live patch)
    #     before scenario G — same operational constraint as every time-sensitive row.
    # ====================================================================
    DOC_CARD = 6                 # DOC-006, cardiology, room 15
    ROOM_CARD = 15
    POINT_DOC6_CARD = 103        # doctor 6 exam point — NOT 105 (that is doctor 8, same room)
    SVC_CARD_FIRST = 2
    CARD_EXAM_PRICE = 220000

    # evening on-call slot so DOC-006 is never "Ngoài ca trực" 17:00-21:00.
    # Room 15's only other occupant is doctor 8 (point 105), whose evening slot —
    # if any — does not start at 17:00 in the v2 baseline, so no room_start conflict.
    add_evening_slot(DOC_CARD, SVC_CARD_FIRST, ROOM_CARD, 17, 0)

    # --- G: completed morning consult chain at DOC-006 ----------------------
    patient_g = add_patient(6, "Đoàn Văn Giang (G)", date(1988, 3, 14), "MALE", letter="G", blood="O+")
    g_in, g_out = ts(DAY, 8, 0), ts(DAY, 8, 30)
    visit_g = add_visit(patient_g["id"], DOC_CARD, ROOM_CARD, None, "RETURN_CONSULTATION",
                        g_in, None, "FIRST_VISIT",
                        "Đau thượng vị, ợ hơi kéo dài — khám sáng, làm xét nghiệm rồi quay lại đọc kết quả",
                        ready_return=ts(DAY, 19, 30), service=SVC_CARD_FIRST)
    # correct the price fields add_visit filled from the wrong map (EXAM_PRICE has no svc 2)
    visit_g["confirmed_price_amount"] = CARD_EXAM_PRICE
    # CRITICAL (1-visit return structure, matches A/E): the medical record must stay
    # DRAFT with revision 1 is_confirmed=False — it is only FINALIZED when the doctor
    # clicks "Hoàn tất lượt khám" at the very end of the return session. A morning
    # FINALIZED record makes the workspace treat the case as closed (canEditClinical
    # false, record-diagnosis/complete-visit blocked) exactly like the live defect.
    # add_record(..., finalized=False) writes status=DRAFT + rev is_confirmed=False.
    add_record(visit_g, g_out, False)
    # the morning clinical_conclusion written by add_record is a final-sounding string;
    # a mid-return record must not carry a conclusion yet — clear it so step 4 (ghi
    # nhận chẩn đoán & kết luận) is what produces it during the live return session.
    ROWS["medical_record_revisions"][-1]["clinical_conclusion"] = None
    ROWS["medical_record_revisions"][-1]["clinical_interpretation"] = "Chờ đọc kết quả cận lâm sàng."
    add_diagnosis(visit_g, "K29.7", "Nghi viêm dạ dày, đã có kết quả xét nghiệm — chờ bác sĩ kết luận.",
                  g_out, status="PROVISIONAL")
    # morning exam queue COMPLETED (queue_number 1 at point 103 today)
    add_queue(visit_g, POINT_DOC6_CARD, "EXAMINATION", "COMPLETED", DAY, None, g_in,
              ready=g_in, called=ts(DAY, 8, 5), started=ts(DAY, 8, 7), completed=g_out,
              arrival_class="WALK_IN", queue_number=1)
    # required diagnostic order COMPLETED with FINALIZED result — mandatory for
    # RESULT_CONCLUSION (otherwise the ordering engine flags PendingRequiredResults).
    order_g = add_order(visit_g, DOC_CARD, 11, "COMPLETED", plus(g_out, 2))
    add_result(order_g, "FINALIZED", ts(DAY, 9, 5), ts(DAY, 9, 10))
    ch_g1 = add_charge(visit_g, "EXAMINATION", SVC_CARD_FIRST, CARD_EXAM_PRICE)
    ch_g2 = add_charge(visit_g, "DIAGNOSTIC", 11, CLS_PRICE[11], order=order_g)
    add_payment(visit_g, [ch_g1, ch_g2], ts(DAY, 8, 35), "CASH")

    # --- G's HELD return ticket (queue_number 2, ahead of H1/H2) ------------
    # state mirrors ReturnAutoEnrollmentService exactly: WAITING + NOT_ARRIVED +
    # presence_confirmed NULL + source AUTO_RETURN + coordination RESULT_CONCLUSION.
    # original_called_at anchors the original turn; hold_expires_at keeps the sweep
    # (SweepExpiredReturnHolds) away until 21:55 so the demo window 19:40-21:30 is safe.
    add_queue(visit_g, POINT_DOC6_CARD, "RETURN_CONSULTATION", "WAITING", DAY, None,
              ts(DAY, 19, 30), ready=ts(DAY, 19, 30), called=ts(DAY, 19, 38),
              arrival_class="WALK_IN", presence="NOT_ARRIVED",
              source="AUTO_RETURN", coordination_purpose="RESULT_CONCLUSION",
              original_called=ts(DAY, 19, 38), hold_expires=ts(DAY, 21, 55),
              presence_confirmed=False, queue_number=2)
    # undo the fairness double-insert ordering quirk: add_queue already mints it.

    # --- H1 / H2: normal walk-in exam patients, PRESENT, already paid --------
    patient_h1 = add_patient(7, "Bùi Thị Hà (H1)", date(1995, 6, 21), "FEMALE", letter="H1", blood="A+")
    patient_h2 = add_patient(8, "Ngô Văn Hùng (H2)", date(1990, 11, 2), "MALE", letter="H2", blood="B+")
    for patient_h, qnum, arr, reason in (
        (patient_h1, 3, ts(DAY, 19, 20), "Mệt mỏi, đau đầu nhẹ — khám sức khỏe định kỳ"),
        (patient_h2, 4, ts(DAY, 19, 25), "Ho, ngứa họng — khám bệnh trực tiếp"),
    ):
        visit_h = add_visit(patient_h["id"], DOC_CARD, ROOM_CARD, None, "WAITING",
                            arr, None, "FIRST_VISIT", reason, service=SVC_CARD_FIRST)
        visit_h["confirmed_price_amount"] = CARD_EXAM_PRICE
        add_queue(visit_h, POINT_DOC6_CARD, "EXAMINATION", "WAITING", DAY, None, arr,
                  ready=arr, arrival_class="WALK_IN", queue_number=qnum)
        ch_h = add_charge(visit_h, "EXAMINATION", SVC_CARD_FIRST, CARD_EXAM_PRICE)
        add_payment(visit_h, [ch_h], arr, "CASH")
        add_audit("WALK_IN_VISIT_CREATED", "VISIT", visit_h["id"], CASHIER_USER, arr,
                  '{"source":"demo2212","note":"Scenario G walk-in crowd"}')

    # ====================================================================
    # 15) SCAN CODES — pre-create for every scannable seeded appointment and
    #     checked-in visit so reception can pull ANY patient up by scan (the
    #     runtime only mints these lazily). See issue_all_scan_codes.
    # ====================================================================
    ap_new, vs_new = issue_all_scan_codes()
    SCAN_COUNT_SUMMARY["ap_new"] = ap_new
    SCAN_COUNT_SUMMARY["vs_new"] = vs_new


# ---------------------------------------------------------------------------
# Verification + reports
# ---------------------------------------------------------------------------
def run_verify(conn) -> str:
    cur = conn.cursor()
    out = []

    def section(title: str, sql: str, params=None) -> None:
        out.append(f"\n=== {title} ===")
        cur.execute(sql, params or ())
        cols = [c.name for c in cur.description]
        out.append(" | ".join(cols))
        for row in cur.fetchall():
            out.append(" | ".join(str(x) for x in row))

    # Schema gate: the clone must carry the newest migrations the running backend code
    # expects. If any of these columns is missing the API throws 500 (e.g. check-in reads
    # q.hold_expires_at). Fail loudly so a broken clone never reaches a demo run.
    section("schema matches newest migrations (all must be 1)",
            """SELECT
                     (SELECT count(*) FROM information_schema.columns
                       WHERE table_name='queue_entries' AND column_name='hold_expires_at') AS qhold_expires_068,
                     (SELECT count(*) FROM information_schema.columns
                       WHERE table_name='queue_entries' AND column_name='original_called_at') AS qorig_called_068,
                     (SELECT count(*) FROM information_schema.columns
                       WHERE table_name='visit_return_schedules' AND column_name='cancelled_at') AS vrs_cancelled_066""")
    cur.execute("""SELECT count(*) FROM information_schema.columns
                    WHERE table_name='queue_entries' AND column_name='hold_expires_at'""")
    if cur.fetchone()[0] != 1:
        raise RuntimeError("schema gap: queue_entries.hold_expires_at missing — migration 068 not applied to the clone")

    # No stale active service anywhere: NO queue entry of ANY date may sit in CALLED or
    # IN_PROGRESS at a scenario point/room. Earlier this only checked the demo day, so
    # baseline leftovers dated 2026-12-03 (e.g. ultrasound point 209) slipped through and
    # blocked ultrasound self-routing. Check every date. (The seed legitimately creates
    # IN_CONSULTATION exam entries for the crowd on 22/12 — those are queue_type EXAMINATION
    # in IN_PROGRESS only where intended; but CALLED/IN_PROGRESS before 22/12 must be zero.)
    section("stale pre-demo CALLED/IN_PROGRESS queues (must be 0 rows)",
            """SELECT q.id, q.queue_date, q.service_point_id, q.queue_type, q.status
                 FROM queue_entries q
                WHERE q.queue_date < '2026-12-22' AND q.status IN ('CALLED','IN_PROGRESS')
                ORDER BY q.service_point_id""")
    cur.execute("""SELECT count(*) FROM queue_entries
                    WHERE queue_date < '2026-12-22' AND status IN ('CALLED','IN_PROGRESS')""")
    if cur.fetchone()[0] != 0:
        raise RuntimeError("stale baseline queues still CALLED/IN_PROGRESS before demo day — close_stale_baseline_active_queues did not run/clean")

    section("queue entries on 2026-12-22 by point/status",
            """SELECT q.service_point_id, sp.point_type, q.queue_type, q.status, count(*)
                 FROM queue_entries q
                 JOIN queue_service_points sp ON sp.id = q.service_point_id
                WHERE q.queue_date = '2026-12-22'
                GROUP BY 1,2,3,4 ORDER BY 1,4""")
    section("patients A-E starting state",
            """SELECT p.patient_code, p.full_name,
                      (SELECT count(*) FROM visits v WHERE v.patient_id = p.id
                        AND v.checked_in_at::date = '2026-12-22') AS visits_today,
                      (SELECT string_agg(a.status || '@' || s.starts_at::time::text, '; ')
                         FROM appointments a JOIN examination_slots s ON s.id = a.slot_id
                        WHERE a.patient_id = p.id AND s.starts_at::date = '2026-12-22') AS appts_today
                 FROM patients p WHERE p.patient_code IN ('PAT-2001','PAT-2002','PAT-2003','PAT-2004','PAT-2005')
                ORDER BY p.patient_code""")
    section("patient E diagnostic orders (must be ORDERED, pending)",
            """SELECT o.id, o.order_code, o.service_id, o.status, o.ordered_at::date
                 FROM diagnostic_orders o
                 JOIN visits v ON v.id = o.visit_id
                 JOIN patients p ON p.id = v.patient_id
                WHERE p.patient_code = 'PAT-2005'""")
    section("patient D past visit + diagnoses",
            """SELECT v.id, v.visit_code, v.checked_in_at::date, d.code_snapshot, d.name_snapshot
                 FROM visits v
                 JOIN patients p ON p.id = v.patient_id
                 LEFT JOIN visit_diagnoses d ON d.visit_id = v.id
                WHERE p.patient_code = 'PAT-2004' ORDER BY v.id, d.id""")
    section("ICD-10 existence for all seeded diagnosis codes",
            """SELECT DISTINCT d.code_snapshot,
                      EXISTS (SELECT 1 FROM icd10_codes c WHERE c.code = d.code_snapshot) AS in_catalog
                 FROM visit_diagnoses d
                 JOIN visits v ON v.id = d.visit_id
                 JOIN patients p ON p.id = v.patient_id
                WHERE p.patient_code LIKE 'PAT-2%%' ORDER BY 1""")
    section("GI DOC-004 slot occupancy 22/12 afternoon (overload check)",
            """SELECT s.starts_at::time AS slot, s.capacity,
                      count(a.id) FILTER (WHERE a.status <> 'CANCELLED') AS booked
                 FROM examination_slots s
                 LEFT JOIN appointments a ON a.slot_id = s.id
                WHERE s.doctor_id = 4 AND s.starts_at::date = '2026-12-22'
                  AND s.starts_at::time >= '13:00'
                GROUP BY 1,2 ORDER BY 1""")
    section("seed row counts (2212-owned)",
            """SELECT 'patients' AS tbl, count(*) FROM patients WHERE patient_code LIKE 'PAT-2%%'
                UNION ALL SELECT 'visits', count(*) FROM visits WHERE patient_id IN
                          (SELECT id FROM patients WHERE patient_code LIKE 'PAT-2%%')
                UNION ALL SELECT 'appointments', count(*) FROM appointments WHERE patient_id IN
                          (SELECT id FROM patients WHERE patient_code LIKE 'PAT-2%%')
                UNION ALL SELECT 'queue_entries 22/12', count(*) FROM queue_entries WHERE queue_date = '2026-12-22'
                UNION ALL SELECT 'diagnostic_orders', count(*) FROM diagnostic_orders WHERE order_code LIKE 'DIA-2212-%%'
                UNION ALL SELECT 'payments', count(*) FROM payments WHERE payment_code LIKE 'PAY-2212-%%'""")
    section("original v2 data intact",
            """SELECT 'patients v2' AS tbl, count(*) FROM patients WHERE patient_code LIKE 'PAT-0%%' OR patient_code LIKE 'PAT-1%%'
                UNION ALL SELECT 'queue_entries other dates', count(*) FROM queue_entries WHERE queue_date <> '2026-12-22'
                UNION ALL SELECT 'users total', count(*) FROM users""")

    text = "\n".join(out)
    print(text)
    return text


VERIFY_SQL = """-- Verification queries for the medflow_demo_2212 seed (demo 22/12/2026 ~15:00).
-- Apply: docker cp database/seeds/demo-2212/verify.sql medflow-postgres:/tmp/v2212.sql
--        docker exec medflow-postgres psql -U postgres -d medflow_demo_2212 -f /tmp/v2212.sql

-- 1. Queue density per room/point on the demo day, every status present.
SELECT q.service_point_id, sp.point_type, sp.name, q.queue_type, q.status, count(*) AS n
  FROM queue_entries q
  JOIN queue_service_points sp ON sp.id = q.service_point_id
 WHERE q.queue_date = '2026-12-22'
 GROUP BY 1,2,3,4,5
 ORDER BY 1,5;

-- 2. The five scenario patients must be exactly at their starting points.
SELECT p.patient_code, p.full_name, p.date_of_birth,
       date_part('year', age(date '2026-12-22', p.date_of_birth))::int AS age_at_demo,
       (SELECT count(*) FROM visits v WHERE v.patient_id = p.id
         AND v.checked_in_at::date = '2026-12-22') AS visits_today,
       (SELECT string_agg(a.status || ' ' || s.starts_at::time::text, '; ' ORDER BY s.starts_at)
          FROM appointments a JOIN examination_slots s ON s.id = a.slot_id
         WHERE a.patient_id = p.id AND s.starts_at::date = '2026-12-22') AS appointments_today
  FROM patients p
 WHERE p.patient_code IN ('PAT-2001','PAT-2002','PAT-2003','PAT-2004','PAT-2005')
 ORDER BY p.patient_code;
-- Expected: A/B/C/D/E visits_today = 0; A BOOKED 15:00, B BOOKED 14:30,
-- C NO_SHOW 13:30, D no appointment today, E no appointment today.
-- D age_at_demo >= 75.

-- 3. E's diagnostic orders exist, ordered 21/12, still pending.
SELECT o.order_code, o.service_id, s.service_code, o.status, o.ordered_at::date AS ordered_on
  FROM diagnostic_orders o
  JOIN services s ON s.id = o.service_id
  JOIN visits v ON v.id = o.visit_id
  JOIN patients p ON p.id = v.patient_id
 WHERE p.patient_code = 'PAT-2005'
 ORDER BY o.sequence_no;
-- Expected: two rows ORDERED (DIA-CBC2 + DIA-US-AB) ordered_on 2026-12-21.

-- 4. D's first visit exists with real ICD-10 diagnoses and a dispensed prescription.
SELECT v.visit_code, v.checked_in_at::date, d.code_snapshot, d.is_primary, rx.prescription_code, rx.status
  FROM visits v
  JOIN patients p ON p.id = v.patient_id
  LEFT JOIN visit_diagnoses d ON d.visit_id = v.id
  LEFT JOIN prescriptions rx ON rx.visit_id = v.id
 WHERE p.patient_code = 'PAT-2004'
 ORDER BY v.id, d.id;
-- Expected: one visit 2026-11-30, I10 primary + M54.5 secondary, RX DISPENSED.

-- 5. Every seeded diagnosis code exists in icd10_codes.
SELECT d.code_snapshot, count(*) AS uses,
       bool_and(EXISTS (SELECT 1 FROM icd10_codes c WHERE c.id = d.icd10_code_id)) AS catalog_link_ok
  FROM visit_diagnoses d
  JOIN visits v ON v.id = d.visit_id
  JOIN patients p ON p.id = v.patient_id
 WHERE p.patient_code LIKE 'PAT-2%'
 GROUP BY 1 ORDER BY 1;

-- 6. GI DOC-004 overload: afternoon slots at/near capacity.
SELECT s.starts_at::time AS slot_start, s.capacity,
       count(a.id) FILTER (WHERE a.status <> 'CANCELLED') AS booked
  FROM examination_slots s
  LEFT JOIN appointments a ON a.slot_id = s.id
 WHERE s.doctor_id = 4 AND s.starts_at::date = '2026-12-22' AND s.starts_at::time >= '13:00'
 GROUP BY 1,2 ORDER BY 1;
-- Expected: booked = 3/3 for 14:00-16:30 slots (đầy capacity).

-- 7. B scenario support: exactly 3 early arrivals waiting ahead of B's 14:30 slot.
SELECT q.queue_number, q.arrived_at::time, q.scheduled_at::time, q.arrival_class, q.status
  FROM queue_entries q
 WHERE q.service_point_id = 101 AND q.queue_date = '2026-12-22'
   AND q.arrival_class = 'EARLY' AND q.status = 'WAITING'
 ORDER BY q.arrived_at;
-- Expected: >= 3 rows, scheduled 15:30/16:00, arrived ~14:25-14:33.

-- 8. Idempotency: seed-owned rows, all re-created on every run.
SELECT 'patients' AS what, count(*) AS n FROM patients WHERE patient_code LIKE 'PAT-2%'
UNION ALL SELECT 'visits today', count(*) FROM visits v JOIN patients p ON p.id = v.patient_id
          WHERE p.patient_code LIKE 'PAT-2%'
UNION ALL SELECT 'queue 22/12', count(*) FROM queue_entries WHERE queue_date = '2026-12-22'
UNION ALL SELECT 'orders', count(*) FROM diagnostic_orders WHERE order_code LIKE 'DIA-2212-%'
UNION ALL SELECT 'rx', count(*) FROM prescriptions WHERE prescription_code LIKE 'RX-2212-%'
UNION ALL SELECT 'payments', count(*) FROM payments WHERE payment_code LIKE 'PAY-2212-%';
"""


def write_readme(verify_text: str) -> None:
    scan_lines = ["| # | Mã quét | Lịch hẹn |", "|---|---|---|"]
    letter_name = {"A": "PAT-2001 hẹn GI 15:00", "B": "PAT-2002 hẹn GI 14:55", "C": "PAT-2003 hẹn GI 13:30 (NO_SHOW)"}
    for letter, code, appt_id in SCAN_CODES:
        scan_lines.append(f"| {letter} | `{code}` | {letter_name.get(letter, 'appointment ' + str(appt_id))} |")
    scan_table = "\n".join(scan_lines) if SCAN_CODES else "(không có)"
    readme = f"""# medflow_demo_2212 — seed demo 22/12/2026 (~15:00)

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

{scan_table}

Mã quét được tạo sẵn cho MỌI lịch hẹn còn hiệu lực (AP-) và MỌI lượt khám đã check-in (VS-)
của cả bệnh nhân nền lẫn kịch bản, nên lễ tân quét được bất kỳ bệnh nhân nào. Runtime chỉ mint
mã lazily (xem chi tiết/in phiếu/check-in) nên nếu không có bước này bệnh nhân nền không tra
cứu được bằng quét. Chỉ lịch hẹn BOOKED/CONFIRMED/PENDING và visit chưa kết thúc được cấp mã;
lịch hẹn NO_SHOW/CANCELLED/COMPLETED và visit đã đóng không có mã.

## Verify

```powershell
python scripts/build_demo_2212_seed.py --verify-only
# hoặc SQL thuần:
docker cp database/seeds/demo-2212/verify.sql medflow-postgres:/tmp/v2212.sql
docker exec medflow-postgres psql -U postgres -d medflow_demo_2212 -f /tmp/v2212.sql
```

## Kết quả verify gần nhất

```
{verify_text[:6000]}
```
"""
    SEEDS_DIR.mkdir(parents=True, exist_ok=True)
    (SEEDS_DIR / "README.md").write_text(readme, encoding="utf-8")
    (SEEDS_DIR / "verify.sql").write_text(VERIFY_SQL, encoding="utf-8")
    print(f"[out] wrote {SEEDS_DIR / 'README.md'} and verify.sql")


# ---------------------------------------------------------------------------
def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--seed-only", action="store_true", help="do not rebuild the DB clone")
    ap.add_argument("--verify-only", action="store_true")
    args = ap.parse_args()

    if args.verify_only:
        with psycopg.connect(conn_str(DST_DB)) as conn:
            run_verify(conn)
        return

    if not args.seed_only:
        rebuild_database()

    # Always run (even on --seed-only): idempotent, closes the schema gap whenever the
    # v2 baseline falls further behind the newest migrations.
    apply_pending_migrations()

    with psycopg.connect(conn_str(DST_DB)) as conn:
        close_stale_baseline_active_queues(conn)
        wipe_own_rows(conn)
        build_scenario_data(conn)
        insert_rows(conn)
        verify_text = run_verify(conn)
    write_readme(verify_text)
    for letter, code, appt_id in SCAN_CODES:
        print(f"[scan] {letter}: {code}  (appointment {appt_id})")
    print(f"[scan] pre-created scan codes: +{SCAN_COUNT_SUMMARY['ap_new']} AP-appointments, +{SCAN_COUNT_SUMMARY['vs_new']} VS-visits (in addition to A/B/C above)")
    print("[done] medflow_demo_2212 seed applied")


if __name__ == "__main__":
    sys.exit(main())
