#!/usr/bin/env python3
"""Build the 2026-12-03 demo dataset: SQL seed + multi-sheet Excel from one model.

Inputs : database/seed/icd10_curated.csv, database/seed/drugs_curated.csv
Outputs: database/seed/demo_2026-12-03.sql
         database/seeds/realistic-demo-2026-12-03/medflow-demo-data.xlsx

Ids are explicit and reserved (see the design doc); the SQL is one transaction with an
"already applied" guard. All dates are literal; nothing uses now() or CURRENT_DATE.
"""
from __future__ import annotations

import csv
import hashlib
import os
import json
import random
from datetime import date, datetime, timedelta
from pathlib import Path

from openpyxl import Workbook
from openpyxl.styles import Alignment, Font, PatternFill
from openpyxl.utils import get_column_letter

ROOT = Path(__file__).resolve().parents[1]
ICD_CSV = ROOT / "database/seed/icd10_curated.csv"
DRUG_CSV = Path(os.environ.get("DRUG_CSV", str(ROOT / "database/seed/drugs_curated.csv")))
SQL_OUT = ROOT / "database/seed/demo_2026-12-03.sql"
XLSX_OUT = ROOT / "database/seeds/realistic-demo-2026-12-03/medflow-demo-data.xlsx"

PASSWORD_HASH = "AQAAAAIAAYagAAAAEBo+09S/ZoecEwLG1Q1yVDz5Gi4qVjfVdQsnM3f0nlTyc6477S1V/Ibmq2sJCJ3w3g=="
HOSPITAL_ID = 1
CATALOG = "ICD10-VN-2021"
TODAY = date(2026, 12, 3)
rng = random.Random(20261203)

# ---------------------------------------------------------------------------
# helpers
# ---------------------------------------------------------------------------
def q(value) -> str:
    if value is None:
        return "NULL"
    if isinstance(value, bool):
        return "TRUE" if value else "FALSE"
    if isinstance(value, (int, float)):
        return str(value)
    text = str(value).replace("'", "''")
    return "'" + text + "'"


def ins(table: str, cols: list[str], rows: list[dict]) -> str:
    if not rows:
        return ""
    values = ",\n".join("(" + ", ".join(q(r.get(c)) for c in cols) + ")" for r in rows)
    return 'INSERT INTO "' + table + '" ("' + '", "'.join(cols) + '") VALUES\n' + values + ';\n\n'


def ts(d: date, hh: int, mm: int = 0, ss: int = 0) -> str:
    return f"{d.isoformat()} {hh:02d}:{mm:02d}:{ss:02d}"


def dt(x: datetime) -> str:
    return x.strftime("%Y-%m-%d %H:%M:%S")


def sha256_hex(text: str) -> str:
    return hashlib.sha256(text.encode("utf-8")).hexdigest()


# ---------------------------------------------------------------------------
# names / identity
# ---------------------------------------------------------------------------
FAMILY = ["Nguyễn", "Trần", "Lê", "Phạm", "Hoàng", "Huỳnh", "Phan", "Vũ", "Võ", "Đặng",
          "Bùi", "Đỗ", "Hồ", "Ngô", "Dương", "Lý", "Đinh", "Trịnh", "Mai", "Tô",
          "Lương", "Cao", "Đào", "Tạ", "Phùng", "Vương", "Thái", "Chu", "Lâm", "Hà",
          "Đồng", "Tăng", "Hứa", "La", "Mạc", "Ninh", "Ông", "Quách", "Thạch", "Triệu"]
MIDDLE_M = ["Văn", "Hữu", "Đức", "Quốc", "Minh", "Ngọc", "Thanh", "Gia", "Tuấn", "Hoàng"]
MIDDLE_F = ["Thị", "Ngọc", "Thu", "Thanh", "Minh", "Hồng", "Diệu", "Kim", "Phương", "Bảo"]
GIVEN_M = ["An", "Bảo", "Bình", "Cường", "Dũng", "Duy", "Đạt", "Giang", "Hải", "Hào",
           "Hiếu", "Hòa", "Hùng", "Huy", "Khánh", "Khang", "Khoa", "Kiên", "Lâm", "Long",
           "Mạnh", "Minh", "Nam", "Nghĩa", "Nguyên", "Nhân", "Phong", "Phúc", "Quân", "Quang",
           "Sơn", "Tài", "Tâm", "Thành", "Thắng", "Thiện", "Thịnh", "Toàn", "Trí", "Trung",
           "Tuấn", "Tùng", "Việt", "Vinh", "Vũ", "Xuân", "Yên", "Đông", "Hưng", "Lộc"]
GIVEN_F = ["Anh", "Ánh", "Bích", "Chi", "Duyên", "Giang", "Hà", "Hạnh", "Hằng", "Hiền",
           "Hoa", "Hồng", "Hương", "Huyền", "Khánh", "Lan", "Linh", "Loan", "Ly", "Mai",
           "Mến", "Nga", "Ngân", "Nhi", "Nhung", "Oanh", "Phương", "Quỳnh", "Sang", "Sen",
           "Sương", "Tâm", "Thảo", "Thắm", "Thi", "Thu", "Thủy", "Tiên", "Trang", "Trinh",
           "Tuyết", "Vân", "Vy", "Xuân", "Yến", "Nga", "Hạ", "My", "Nương", "Thư"]
USED_NAMES: set[str] = set()


def person_name(gender: str) -> str:
    for _ in range(5000):
        family = rng.choice(FAMILY)
        middle = rng.choice(MIDDLE_M if gender == "MALE" else MIDDLE_F)
        given = rng.choice(GIVEN_M if gender == "MALE" else GIVEN_F)
        name = f"{family} {middle} {given}"
        if name not in USED_NAMES:
            USED_NAMES.add(name)
            return name
    raise RuntimeError("name pool exhausted")


PHONE_USED: set[str] = set()


def phone() -> str:
    while True:
        value = rng.choice(["09", "03", "08"]) + "".join(str(rng.randint(0, 9)) for _ in range(8))
        if value not in PHONE_USED:
            PHONE_USED.add(value)
            return value


PROVINCES = ["001", "002", "004", "006", "008", "010", "011", "012", "014", "015", "017", "019",
             "020", "022", "024", "025", "026", "027", "030", "031", "033", "034", "035", "036",
             "037", "038", "040", "042", "044", "045", "046", "048", "049", "051", "052", "054",
             "056", "058", "060", "062", "064", "066", "067", "068", "070", "072", "074", "075",
             "077", "079", "080", "082", "083", "084", "086", "087", "089", "091", "092", "093",
             "094", "095", "096"]
CCCD_USED: set[str] = set()


def cccd(dob: date, gender: str) -> str:
    while True:
        prefix = rng.choice(PROVINCES)
        if dob.year < 2000:
            gender_digit = "0" if gender == "MALE" else "1"
        else:
            gender_digit = "2" if gender == "MALE" else "3"
        value = prefix + gender_digit + f"{dob.year % 100:02d}" + "".join(str(rng.randint(0, 9)) for _ in range(6))
        if value not in CCCD_USED:
            CCCD_USED.add(value)
            return value


WARD_POOL = [
    ("Phường Bến Nghé", "Quận 1", "TP. Hồ Chí Minh"),
    ("Phường Láng Hạ", "Quận Đống Đa", "Hà Nội"),
    ("Phường Hải Châu 1", "Quận Hải Châu", "Đà Nẵng"),
    ("Phường Tân Phú", "Quận 7", "TP. Hồ Chí Minh"),
    ("Phường Dịch Vọng", "Quận Cầu Giấy", "Hà Nội"),
    ("Phường Thảo Điền", "Thành phố Thủ Đức", "TP. Hồ Chí Minh"),
    ("Phường Vĩnh Ninh", "Thành phố Huế", "Thừa Thiên Huế"),
    ("Phường Ninh Xá", "Thành phố Bắc Ninh", "Bắc Ninh"),
    ("Phường Quang Trung", "Quận Hà Đông", "Hà Nội"),
    ("Phường An Hòa", "Quận Ninh Kiều", "Cần Thơ"),
    ("Phường Đông Hải", "Quận Lê Chân", "Hải Phòng"),
    ("Phường Phú Hội", "Thành phố Huế", "Thừa Thiên Huế"),
    ("Phường Trung Hòa", "Quận Cầu Giấy", "Hà Nội"),
    ("Phường 8", "Quận 3", "TP. Hồ Chí Minh"),
    ("Phường Tân Thịnh", "Thành phố Thái Nguyên", "Thái Nguyên"),
    ("Phường Nam Thành", "Thành phố Ninh Bình", "Ninh Bình"),
]


def address() -> str:
    ward, district, city = WARD_POOL[rng.randrange(len(WARD_POOL))]
    return f"Số {rng.randint(1, 199)} ngõ {rng.randint(1, 89)} phố {rng.choice(['Hai Bà Trưng', 'Nguyễn Trãi', 'Lê Lợi', 'Trần Phú', 'Phan Chu Trinh', 'Lý Thường Kiệt', 'Hoàng Hoa Thám', 'Đội Cấn'])}, {ward}, {district}, {city}"


# ---------------------------------------------------------------------------
# master data
# ---------------------------------------------------------------------------
departments = [
    dict(id=1, hospital_id=1, department_code="OPD", name="Khoa Khám bệnh", is_active=True),
    dict(id=2, hospital_id=1, department_code="GI", name="Khoa Tiêu hóa", is_active=True),
    dict(id=3, hospital_id=1, department_code="CARD", name="Khoa Tim mạch", is_active=True),
    dict(id=4, hospital_id=1, department_code="DIA", name="Khoa Cận lâm sàng", is_active=True),
    dict(id=5, hospital_id=1, department_code="PHA", name="Khoa Dược", is_active=True),
    dict(id=6, hospital_id=1, department_code="ADM", name="Phòng Hành chính", is_active=True),
]
NEW_DEPTS = [
    (7, "NOI", "Khoa Nội tổng quát", "Nội tổng quát"),
    (8, "HO", "Khoa Hô hấp", "Hô hấp"),
    (9, "NEU", "Khoa Thần kinh", "Thần kinh"),
    (10, "MSK", "Khoa Cơ xương khớp", "Cơ xương khớp"),
    (11, "ENDO", "Khoa Nội tiết", "Nội tiết"),
    (12, "RENAL", "Khoa Thận - Tiết niệu", "Thận tiết niệu"),
    (13, "DERM", "Khoa Da liễu", "Da liễu"),
    (14, "ENT", "Khoa Tai Mũi Họng", "Tai mũi họng"),
    (15, "EYE", "Khoa Mắt", "Mắt"),
    (16, "DENT", "Khoa Răng Hàm Mặt", "Răng hàm mặt"),
    (17, "OBGYN", "Khoa Sản Phụ khoa", "Sản phụ khoa"),
    (18, "PED", "Khoa Nhi", "Nhi"),
    (19, "SURG", "Khoa Ngoại tổng quát", "Ngoại tổng quát"),
    (20, "ORTHO", "Khoa Chấn thương chỉnh hình", "Chấn thương chỉnh hình"),
    (21, "ID", "Khoa Truyền nhiễm", "Truyền nhiễm"),
    (22, "ONCO", "Khoa Ung bướu", "Ung bướu"),
]
for did, code, name, label in NEW_DEPTS:
    departments.append(dict(id=did, hospital_id=1, department_code=code, name=name, is_active=True))
DEPT_LABEL = {d["id"]: d["name"].replace("Khoa ", "").replace("Phòng ", "") for d in departments}
DEPT_LABEL[7] = "Nội tổng quát"

specialties = [
    dict(id=1, specialty_code="GI", name="Tiêu hóa", is_active=True),
    dict(id=2, specialty_code="CARD", name="Tim mạch", is_active=True),
    dict(id=3, specialty_code="LAB", name="Xét nghiệm", is_active=True),
    dict(id=4, specialty_code="IMG", name="Chẩn đoán hình ảnh", is_active=True),
    dict(id=5, specialty_code="GEN", name="Nội tổng quát", is_active=True),
]
NEW_SPECS = [
    (6, "GIE", "Tiêu hóa - Nội soi"), (7, "RESP", "Hô hấp"), (8, "NEURO", "Thần kinh"),
    (9, "MSK", "Cơ xương khớp"), (10, "ENDO", "Nội tiết"), (11, "NEPH", "Thận - Tiết niệu"),
    (12, "DERM", "Da liễu"), (13, "ENT", "Tai Mũi Họng"), (14, "OPH", "Mắt"),
    (15, "DENT", "Răng Hàm Mặt"), (16, "OBGYN", "Sản Phụ khoa"), (17, "PED", "Nhi"),
    (18, "SURG", "Ngoại tổng quát"), (19, "ORTHO", "Chấn thương chỉnh hình"),
    (20, "ID", "Truyền nhiễm"), (21, "ONCO", "Ung bướu"),
]
for sid, code, name in NEW_SPECS:
    specialties.append(dict(id=sid, specialty_code=code, name=name, is_active=True))

rooms = []
ROOM_DEFS = [
    (12, "RM-NOI-01", "Phòng khám Nội tổng quát 1", 7),
    (13, "RM-HO-01", "Phòng khám Hô hấp 1", 8),
    (14, "RM-NEU-01", "Phòng khám Thần kinh 1", 9),
    (15, "RM-MSK-01", "Phòng khám Cơ xương khớp 1", 10),
    (16, "RM-ENDO-01", "Phòng khám Nội tiết 1", 11),
    (17, "RM-RENAL-01", "Phòng khám Thận - Tiết niệu 1", 12),
    (18, "RM-DERM-01", "Phòng khám Da liễu 1", 13),
    (19, "RM-ENT-01", "Phòng khám Tai Mũi Họng 1", 14),
    (20, "RM-EYE-01", "Phòng khám Mắt 1", 15),
    (21, "RM-DENT-01", "Phòng khám Răng Hàm Mặt 1", 16),
    (22, "RM-OBGYN-01", "Phòng khám Sản Phụ khoa 1", 17),
    (23, "RM-PED-01", "Phòng khám Nhi 1", 18),
    (24, "RM-SURG-01", "Phòng khám Ngoại tổng quát 1", 19),
    (25, "RM-ORTHO-01", "Phòng khám Chấn thương chỉnh hình 1", 20),
    (26, "RM-ID-01", "Phòng khám Truyền nhiễm 1", 21),
    (27, "RM-ONCO-01", "Phòng khám Ung bướu 1", 22),
    (28, "RM-LAB-01", "Phòng Xét nghiệm 1", 4),
    (29, "RM-LAB-02", "Phòng Xét nghiệm 2", 4),
    (30, "RM-IMG-01", "Phòng Chẩn đoán hình ảnh 1", 4),
    (31, "RM-IMG-02", "Phòng Chẩn đoán hình ảnh 2", 4),
    (32, "RM-FUNC-01", "Phòng Thăm dò chức năng 1", 4),
    (33, "RM-FUNC-02", "Phòng Thăm dò chức năng 2", 4),
    (34, "RM-GI-03", "Phòng khám Tiêu hóa 103", 2),
    (35, "RM-HO-02", "Phòng khám Hô hấp 2", 8),
    (36, "RM-CARD-03", "Phòng khám Tim mạch 203", 3),
    (37, "RM-CARD-04", "Phòng khám Tim mạch 204", 3),
    (38, "RM-GI-04", "Phòng khám Tiêu hóa 104", 2),
    (39, "RM-NOI-02", "Phòng khám Nội tổng quát 2", 7),
    (40, "RM-HO-03", "Phòng khám Hô hấp 3", 8),
    (41, "RM-NEU-02", "Phòng khám Thần kinh 2", 9),
]
for rid, code, name, dept in ROOM_DEFS:
    rooms.append(dict(id=rid, hospital_id=1, department_id=dept, room_code=code, name=name,
                      room_type="DIAGNOSTIC" if rid >= 28 and rid <= 33 else "EXAMINATION",
                      location="Tầng 1, Khu B" if rid < 18 else "Tầng 2, Khu B",
                      capacity=1 if 28 <= rid <= 33 else 2, status="ACTIVE"))
ROOM_BY_DEPT = {r["department_id"]: r["id"] for r in rooms if r["room_type"] == "EXAMINATION"}

# doctors 4..51 -> (dept, specialty, room)
DOCTOR_GROUPS = [
    (4, 6, 2, 6, 34), (7, 9, 3, 2, 3), (10, 12, 7, 5, 12),
    (13, 15, 8, 7, 13), (16, 18, 9, 8, 14), (19, 21, 10, 9, 15),
    (22, 24, 11, 10, 16), (25, 27, 12, 11, 17), (28, 29, 13, 12, 18),
    (30, 31, 14, 13, 19), (32, 33, 15, 14, 20), (34, 35, 16, 15, 21),
    (36, 38, 17, 16, 22), (39, 41, 18, 17, 23), (42, 44, 19, 18, 24),
    (45, 47, 20, 19, 25), (48, 49, 21, 20, 26), (50, 51, 22, 21, 27),
]
# Deviations from one-room-per-department: GI needs a third room (DOC-003 occupies RM-002),
# HO needs a second room so the three S04/S05/S07 visits stay within capacity 2.
DOCTOR_META: dict[int, dict] = {}
for start, end, dept, spec, room in DOCTOR_GROUPS:
    for did in range(start, end + 1):
        DOCTOR_META[did] = dict(dept=dept, spec=spec, room=room)
DOCTOR_META[15]["room"] = 35  # HO third doctor (missed-turn scenario) -> RM-HO-02
# CARD: the three new doctors use RM-CARD-03 so no 03/12 active visit sits in the
# E2E capacity rooms RM-001..RM-004 (the app counts open visits regardless of date).
for _d in (7, 8):
    DOCTOR_META[_d]["room"] = 36
DOCTOR_META[9]["room"] = 37
# Rooms for live-action appointments so check-in succeeds while the original
# in-state visits keep their room occupied.
DOCTOR_META[11]["room"] = 39
DOCTOR_META[14]["room"] = 40
DOCTOR_META[17]["room"] = 41
INACTIVE_DOCTORS = {5, 44}
INACTIVE_DOCTOR = 44
DOCTOR_DEPT = {d: m["dept"] for d, m in DOCTOR_META.items()}
DOCTOR_DEPT.update({1: 2, 2: 3, 3: 2})


def doctor_dept(did: int) -> int:
    return DOCTOR_DEPT[did]

DOCTOR_TITLES = ["BS.CKI", "BS.CKII", "ThS.BS", "PGS.TS.BS"]
QUALIFICATIONS = [
    "Bác sĩ chuyên khoa I, tốt nghiệp Đại học Y Hà Nội.",
    "Bác sĩ chuyên khoa II, nguyên giảng viên bộ môn lâm sàng.",
    "Thạc sĩ bác sĩ, tu nghiệp tại Bệnh viện Đại học Y dược.",
    "Phó giáo sư, tiến sĩ, bác sĩ, hơn 20 năm kinh nghiệm lâm sàng.",
]

users = []
user_roles = []
staff = []
doctors = []
user_id = 101
staff_id = 14
NEW_DOCTOR_NAMES = {}
for did in range(4, 52):
    dept = DOCTOR_META[did]["dept"]
    gender = "MALE" if did % 3 != 0 else "FEMALE"
    name = "BS " + person_name(gender)
    NEW_DOCTOR_NAMES[did] = name
    code = f"DOC-{did:03d}"
    email = f"doctor.{code.lower()}@benhvien-medflow.vn"
    users.append(dict(id=user_id, email=email, password_hash=PASSWORD_HASH, auth_provider="LOCAL",
                      status="ACTIVE", email_verified_at="2026-11-01 08:00:00",
                      failed_login_attempts=0, locked_until=None))
    user_roles.append(dict(user_id=user_id, role_id=2))
    staff.append(dict(id=staff_id, user_id=user_id, hospital_id=1, department_id=dept,
                      staff_code=f"STF-{staff_id:03d}", full_name=name,
                      status="SUSPENDED" if did in INACTIVE_DOCTORS else "ACTIVE"))
    doctors.append(dict(id=did, staff_id=staff_id, hospital_id=1, doctor_code=code,
                        specialty_id=DOCTOR_META[did]["spec"],
                        professional_title=DOCTOR_TITLES[did % len(DOCTOR_TITLES)],
                        is_active=did not in INACTIVE_DOCTORS, profile_image_url=None,
                        years_of_experience=5 + (did * 7) % 26,
                        license_number=f"CCHN-{200000 + did * 137:06d}",
                        professional_bio=f"Bác sĩ {DEPT_LABEL[dept].lower()}, khám và điều trị ngoại trú.",
                        qualifications_summary=QUALIFICATIONS[did % len(QUALIFICATIONS)]))
    user_id += 1
    staff_id += 1

# CLS staff 62..67 and cashier 68 (staff ids 14..61 are doctors)
CLS_STAFF11 = staff_id
for i in range(6):
    dept = 4
    name = person_name("FEMALE" if i % 2 else "MALE")
    name = "KTV " + name
    users.append(dict(id=user_id, email=f"cls.stf-{staff_id:03d}@benhvien-medflow.vn",
                      password_hash=PASSWORD_HASH, auth_provider="LOCAL", status="ACTIVE",
                      email_verified_at="2026-11-01 08:00:00", failed_login_attempts=0, locked_until=None))
    user_roles.append(dict(user_id=user_id, role_id=4))
    staff.append(dict(id=staff_id, user_id=user_id, hospital_id=1, department_id=dept,
                      staff_code=f"STF-{staff_id:03d}", full_name=name, status="ACTIVE"))
    user_id += 1
    staff_id += 1
CASHIER_STAFF = staff_id
cashier_name = "Thu ngân " + person_name("FEMALE")
users.append(dict(id=user_id, email="cashier01@benhvien-medflow.vn", password_hash=PASSWORD_HASH,
                  auth_provider="LOCAL", status="ACTIVE", email_verified_at="2026-11-01 08:00:00",
                  failed_login_attempts=0, locked_until=None))
user_roles.append(dict(user_id=user_id, role_id=3))
staff.append(dict(id=staff_id, user_id=user_id, hospital_id=1, department_id=1,
                  staff_code=f"STF-{staff_id:03d}", full_name=cashier_name, status="ACTIVE"))
CASHIER_USER = user_id
user_id += 1
staff_id += 1

# services -------------------------------------------------------------------
services = []
service_prices = []
dept_exam_service: dict[int, tuple[int, int]] = {}
service_id_counter = 11
price_id_counter = 11
PRICE_TIERS = {7: (150000, 100000), 18: (150000, 100000)}
for d in departments:
    if d["id"] not in range(7, 23):
        continue
    first = service_id_counter
    follow = service_id_counter + 1
    dept_exam_service[d["id"]] = (first, follow)
    label = DEPT_LABEL[d["id"]]
    for sid, suffix, kind in ((first, "01", "lần đầu"), (follow, "02", "tái khám")):
        services.append(dict(id=sid, hospital_id=1, department_id=d["id"],
                             specialty_id={7: 5, 8: 7, 9: 8, 10: 9, 11: 10, 12: 11, 13: 12,
                                           14: 13, 15: 14, 16: 15, 17: 16, 18: 17, 19: 18,
                                           20: 19, 21: 20, 22: 21}[d["id"]],
                             service_code=f"EX-{d['department_code']}-{suffix}",
                             name=f"Khám {label} {kind}",
                             service_type="EXAMINATION",
                             description=f"Khám lâm sàng chuyên khoa {label}.",
                             allows_online_booking=True, requires_result_verification=False,
                             is_active=True, diagnostic_group=None, requires_fasting=False))
    service_id_counter += 2
    first_price, follow_price = PRICE_TIERS.get(d["id"], (
        (250000, 170000) if d["id"] in (17, 19, 20, 21) else
        (300000, 200000) if d["id"] == 22 else (200000, 140000)))
    service_prices.append(dict(id=price_id_counter, service_id=first, price_amount=first_price,
                               effective_from="2026-01-01 00:00:00", effective_to=None))
    service_prices.append(dict(id=price_id_counter + 1, service_id=follow, price_amount=follow_price,
                               effective_from="2026-01-01 00:00:00", effective_to=None))
    price_id_counter += 2

CLS_DEFS = [
    (43, "DIA-CBC2", "Công thức máu (máy 2)", "BLOOD_TEST", False, 80000, 3),
    (44, "DIA-GLU2", "Định lượng glucose", "BLOOD_TEST", True, 30000, 3),
    (45, "DIA-HBA1C", "HbA1c", "BLOOD_TEST", False, 120000, 3),
    (46, "DIA-LIPID", "Bộ lipid máu", "BLOOD_TEST", True, 100000, 3),
    (47, "DIA-CREA", "Creatinin máu", "BLOOD_TEST", False, 40000, 3),
    (48, "DIA-UREA", "Urea máu", "BLOOD_TEST", False, 30000, 3),
    (49, "DIA-ALT", "ALT (GPT)", "BLOOD_TEST", False, 35000, 3),
    (50, "DIA-AST", "AST (GOT)", "BLOOD_TEST", False, 35000, 3),
    (51, "DIA-ELECT", "Điện giải đồ", "BLOOD_TEST", False, 90000, 3),
    (52, "DIA-CRP", "CRP", "BLOOD_TEST", False, 80000, 3),
    (53, "DIA-TSH", "TSH", "BLOOD_TEST", False, 120000, 3),
    (54, "DIA-US-AB", "Siêu âm ổ bụng", "IMAGING", True, 220000, 4),
    (55, "DIA-XRAY-CH", "X-quang ngực thẳng", "IMAGING", False, 150000, 4),
    (56, "DIA-CT-BRAIN", "CT sọ não", "IMAGING", False, 900000, 4),
    (57, "DIA-MRI-LSP", "MRI cột sống thắt lưng", "IMAGING", False, 1400000, 4),
    (58, "DIA-US-THY", "Siêu âm tuyến giáp", "IMAGING", False, 200000, 4),
    (59, "DIA-US-BREAST", "Siêu âm tuyến vú", "IMAGING", False, 250000, 4),
    (60, "DIA-XRAY-BONE", "X-quang xương khớp", "IMAGING", False, 120000, 4),
    (61, "DIA-ECG2", "Điện tâm đồ (máy 2)", "FUNCTIONAL", False, 80000, 2),
    (62, "DIA-EEG", "Điện não đồ", "FUNCTIONAL", False, 250000, 8),
    (63, "DIA-SPIRO", "Đo chức năng hô hấp", "FUNCTIONAL", False, 150000, 7),
    (64, "DIA-HOLTER", "Holter ECG 24 giờ", "FUNCTIONAL", False, 350000, 2),
    (65, "DIA-ENDO", "Nội soi dạ dày", "FUNCTIONAL", True, 900000, 1),
    (66, "DIA-STRESS", "Nghiệm pháp gắng sức", "FUNCTIONAL", False, 400000, 2),
]
for sid, code, name, group, fasting, price, spec in CLS_DEFS:
    services.append(dict(id=sid, hospital_id=1, department_id=4, specialty_id=spec,
                         service_code=code, name=name, service_type="DIAGNOSTIC",
                         description=f"Thực hiện {name.lower()} theo chỉ định.",
                         allows_online_booking=False, requires_result_verification=False,
                         is_active=True, diagnostic_group=group, requires_fasting=fasting))
    service_prices.append(dict(id=sid, service_id=sid, price_amount=price,
                               effective_from="2026-01-01 00:00:00", effective_to=None))
SERVICE_PRICE = {r["service_id"]: int(r["price_amount"]) for r in service_prices}
SERVICE_PRICE[1] = 20000
SERVICE_PRICE[2] = 220000
SERVICE_PRICE[3] = 170000
SERVICE_PRICE[4] = 180000
SERVICE_PRICE[5] = 90000
SERVICE_PRICE[6] = 180000
SERVICE_PRICE[7] = 120000
SERVICE_PRICE[8] = 250000
SERVICE_PRICE[9] = 70000
SERVICE_PRICE[10] = 160000

# authorizations -------------------------------------------------------------
BASE_AUTH = [5, 9, 7, 6]
DEPT_AUTH = {
    2: [8, 65], 3: [61, 64, 66, 46], 8: [55, 63, 54], 9: [56, 62],
    10: [60], 11: [45, 53, 54], 12: [47, 48, 51, 54], 13: [54], 14: [54],
    15: [54], 16: [54], 17: [54, 59, 43], 18: [43, 44, 55], 19: [56, 54],
    20: [60], 21: [43, 52, 49, 55], 22: [56, 54, 43], 7: [54],
}
doctor_service_authorizations = []
for did in range(4, 52):
    dept = DOCTOR_META[did]["dept"]
    exam = [1, 3] if dept == 2 else [2, 4] if dept == 3 else list(dept_exam_service[dept])
    seen = set()
    for sid in exam + BASE_AUTH + DEPT_AUTH.get(dept, []):
        if sid in seen:
            continue
        seen.add(sid)
        doctor_service_authorizations.append(dict(doctor_id=did, service_id=sid, is_active=True))

# queue service points -------------------------------------------------------
points = []
point_id = 12
DOCTOR_POINT = {}
for did in range(4, 52):
    first = 1 if DOCTOR_META[did]["dept"] == 2 else 2 if DOCTOR_META[did]["dept"] == 3 else dept_exam_service[DOCTOR_META[did]["dept"]][0]
    points.append(dict(id=point_id, hospital_id=1, room_id=DOCTOR_META[did]["room"],
                       doctor_id=did, service_id=first, point_type="DOCTOR",
                       name=f"Hàng đợi bác sĩ DOC-{did:03d}", is_active=True))
    DOCTOR_POINT[did] = point_id
    point_id += 1
# doctor03 needs its own point because migration 049 did not create one (frozen points 1..11).
POINT_DOC003 = point_id
points.append(dict(id=point_id, hospital_id=1, room_id=34, doctor_id=3, service_id=3,
                   point_type="DOCTOR", name="Hàng đợi bác sĩ DOC-003", is_active=True))
point_id += 1
CLS_POINT = {}
lab_rooms = [28, 29]
img_rooms = [30, 31]
func_rooms = [32, 33]
for i, (sid, *_rest) in enumerate(CLS_DEFS):
    group = _rest[2]
    if group == "BLOOD_TEST":
        room = lab_rooms[i % 2]
    elif group == "IMAGING":
        room = img_rooms[i % 2]
    else:
        room = func_rooms[i % 2]
    points.append(dict(id=point_id, hospital_id=1, room_id=room, doctor_id=None, service_id=sid,
                       point_type="DIAGNOSTIC", name=f"Hàng đợi dịch vụ {sid}", is_active=True))
    CLS_POINT[sid] = point_id
    point_id += 1
CLS_POINT.update({5: 3, 6: 4, 7: 5, 8: 6, 9: 7, 10: 8})

# ---------------------------------------------------------------------------
# ICD catalog
# ---------------------------------------------------------------------------
icd_rows = list(csv.DictReader(ICD_CSV.open(encoding="utf-8")))
existing_icd = {
    "K29.5": (1, "Viêm dạ dày mạn tính"),
    "I10": (2, "Tăng huyết áp vô căn (nguyên phát)"),
    "K21.9": (3, "Bệnh trào ngược dạ dày - thực quản không có viêm thực quản"),
    "R07.4": (4, "Đau ngực không xác định"),
    "R10.1": (5, "Đau bụng khu trú bụng trên"),
    "E11.9": (6, "Đái tháo đường type 2 không có biến chứng"),
    "J30.4": (7, "Viêm mũi dị ứng không xác định"),
    "M54.5": (8, "Đau vùng thắt lưng"),
    "K76.0": (9, "Gan nhiễm mỡ"),
    "R00.2": (10, "Đánh trống ngực"),
}
icd10_codes = []
ICD_BY_CODE = {}
next_icd = 11
for row in icd_rows:
    code = row["code"]
    if code in existing_icd:
        iid, name = existing_icd[code]
        ICD_BY_CODE[code] = dict(id=iid, name=name, version="DEMO-ICD10")
        continue
    ICD_BY_CODE[code] = dict(id=next_icd, name=row["name_vi"], version=CATALOG)
    icd10_codes.append(dict(id=next_icd, parent_id=None, code=code, name_vi=row["name_vi"],
                            catalog_version=CATALOG, node_type="DISEASE",
                            is_selectable=True, not_primary_dx=False))
    next_icd += 1

DEPT_ICD = {
    2: ["K21.9", "K29.5", "K29.7", "K30", "K25.9", "K57.9", "K58.0", "K59.9", "K76.0", "K80.2", "K82.8", "K35.8", "A09", "K31.7", "K63.9", "K51.9", "K21.0", "K29.1"],
    3: ["I10", "I20.9", "I25.9", "I48.9", "I50.9", "I49.9", "I47.9", "I95.9", "R00.2", "I11.9", "I13.9", "I27.9", "I31.9", "I34.9", "I44.7", "I26.9", "I51.9"],
    7: ["Z00.0", "I10", "E11.9", "E78.5", "R50.9", "R51", "R05", "R53", "R42", "R55", "D50.9", "M79.7", "R07.4", "R10.1", "K29.5", "J06.9", "J00", "K59.0"],
    8: ["J06.9", "J18.9", "J20.9", "J44.9", "J45.9", "J30.4", "J31.0", "J40", "J96.9", "J93.9", "J81", "J84.9", "A15.9", "A16.2", "J34.2", "J35.0", "J01.9", "J04.0"],
    9: ["G43.9", "G40.9", "G20", "G30.9", "G45.9", "G47.0", "G51.0", "G54.3", "G56.0", "G61.9", "G62.9", "G90.4", "G93.4", "I63.9", "I61.9", "R42", "R55", "G44.2", "G50.0"],
    10: ["M54.5", "M54.4", "M54.2", "M17.9", "M16.9", "M15.9", "M06.9", "M05.9", "M79.7", "M75.9", "M77.9", "M65.9", "M70.9", "M25.5", "M13.9", "M08.9", "M51.2", "M79.1"],
    11: ["E11.9", "E10.9", "E03.9", "E05.9", "E66.9", "E78.5", "E04.9", "E06.9", "E27.9", "E28.9", "E22.9", "E21.0", "D50.9", "E55.9", "E02", "E07.9"],
    12: ["N18.9", "N39.0", "N20.0", "N23", "N25.9", "N28.9", "N30.0", "N40", "N43.3", "N45.9", "N46", "N11.9", "N13.9", "N17.9", "N19", "N10", "N41.9", "N00.9", "N04.9"],
    13: ["L20.9", "L30.9", "L23.9", "L24.9", "L25.9", "L27.9", "L40.9", "L50.9", "L60.0", "L70.9", "L72.0", "L73.0", "B35.0", "B36.9", "L02.3", "L08.9", "L01.0", "L03.9"],
    14: ["H66.9", "H65.9", "H61.9", "H81.1", "H83.3", "H90.3", "H91.1", "H92.0", "J30.4", "J31.0", "J32.9", "J33.9", "J35.0", "J38.0", "J39.9", "J34.2", "H60.9", "J36"],
    15: ["H10.9", "H25.9", "H40.9", "H53.9", "H54.3", "H57.9", "H35.9", "H20.9", "H30.9", "H49.9", "H50.9", "H04.1", "H52.0", "H33.0", "H47.0", "H01.0", "H11.9"],
    16: ["K02.9", "K04.0", "K05.3", "K08.8", "K10.2", "K11.7", "K12.0", "K13.0", "K14.0", "K00.9", "K01.0", "K03.9", "K06.9", "K07.9", "K09.9", "K03.0", "K05.1"],
    17: ["N80.9", "O80", "N91.2", "N92.0", "N94.6", "N95.1", "N97.0", "N83.9", "N84.9", "N85.9", "N87.9", "N89.9", "N90.9", "O23.9", "O24.9", "N86", "N76.0", "N88.9"],
    18: ["J06.9", "J20.9", "A09", "K59.9", "R50.9", "H66.9", "J45.9", "E86", "A08.0", "B05.9", "B34.9", "L20.9", "N39.0", "Z00.0", "J03.9", "L22"],
    19: ["K35.8", "K40.9", "K42.9", "K43.9", "K44.9", "K56.6", "K60.2", "K61.0", "K64.9", "K65.9", "K80.2", "K83.9", "K86.9", "L02.3", "K35.0", "K46.0"],
    20: ["S52.5", "S72.1", "S82.4", "S42.2", "S22.9", "S32.0", "S62.4", "M17.9", "M16.9", "M75.9", "M77.9", "M66.0", "M67.9", "M84.0", "M84.2", "S30.9", "S60.9"],
    21: ["A09", "A15.9", "A16.2", "A91", "B01.9", "B02.9", "B05.9", "B15.9", "B16.9", "B18.9", "B19.9", "B34.9", "B35.0", "B37.9", "B49", "B54", "A01.0", "A46"],
    22: ["C18.9", "C34.9", "C50.9", "C53.9", "C61", "C73", "C80.9", "C16.9", "C22.9", "C25.9", "C32.9", "C45.9", "C56", "C67.9", "C92.0", "D05.9", "C20", "D24"],
}
for dept, codes in DEPT_ICD.items():
    for code in codes:
        if code not in ICD_BY_CODE:
            raise RuntimeError(f"ICD {code} missing from curated CSV")

# medicines / batches --------------------------------------------------------
drugs = list(csv.DictReader(DRUG_CSV.open(encoding="utf-8")))
# drugs_curated.csv already contains the 100 selected SKUs (MED-101..MED-200).
ordered_drugs = drugs
if len(ordered_drugs) != 100:
    raise RuntimeError(f"drugs_curated.csv must contain 100 SKUs, found {len(ordered_drugs)}")
MED_IDS: dict[str, int] = {}
medicines = []
medicine_prices = []
for i, row in enumerate(ordered_drugs):
    mid = 101 + i
    row["id"] = mid
    MED_IDS[row["name"]] = mid
    medicines.append(dict(id=mid, hospital_id=1, medicine_code=f"MED-{mid}",
                          name=row["name"], active_ingredient=row["active_ingredient"],
                          strength=row["strength"], dosage_form=row["dosage_form"],
                          dispensing_unit=row["dispensing_unit"], content_quantity=1,
                          content_unit=row["content_unit"], is_active=True))
    medicine_prices.append(dict(id=mid, hospital_id=1, medicine_id=mid,
                                price_amount=int(row["price_amount"]),
                                effective_from="2026-01-01 00:00:00", effective_to=None,
                                decision_number="DM-2026-12", applied_by="MedFlow seed",
                                note=None, created_at="2026-11-01 08:00:00", created_by_user_id=None))
MED_INFO = {r["id"]: r for r in ordered_drugs}
MED_PRICE = {r["id"]: int(r["price_amount"]) for r in medicine_prices}
MED_BY_ING: dict[str, list[int]] = {}
for r in ordered_drugs:
    MED_BY_ING.setdefault(r["active_ingredient"].split()[0].lower(), []).append(r["id"])
MED_BY_NAME = {r["name"].lower(): r["id"] for r in ordered_drugs}

SPECIAL_STOCK = {"Azithromycin 500mg": (1, 3), "Bisoprolol 2.5mg": (2, 0)}
batches = []
stock_state: dict[int, list[dict]] = {}
batch_id = 101
for mid in sorted(MED_PRICE):
    info = MED_INFO[mid]
    special = SPECIAL_STOCK.get(info["name"])
    if special:
        count, qty = special
    else:
        count, qty = 2, None
    stock_state[mid] = []
    for b in range(count):
        if info["name"] == "Azithromycin 500mg":
            expiry, quantity, blocked = date(2027, 6, 30), 3, False
        elif info["name"] == "Bisoprolol 2.5mg":
            if b == 0:
                expiry, quantity, blocked = date(2027, 1, 10), 5, False
            else:
                expiry, quantity, blocked = date(2028, 6, 30), 100, False
        elif b == 0:
            expiry, quantity, blocked = date(2028, 6, 30), 120 + (mid * 13) % 180, False
        else:
            expiry, quantity, blocked = date(2027, 1, 15), 5 + (mid * 7) % 16, False
        if mid == 199 and b == 1:  # one blocked batch for the blocked-stock screen
            blocked = True
        rec = dict(id=batch_id, medicine_id=mid,
                   batch_number=f"MED-{mid}-LOT-{'A' if b == 0 else 'B'}",
                   received_at="2026-11-05 08:00:00", expiry_date=expiry.isoformat(),
                   quantity_on_hand=quantity, is_blocked=blocked)
        batches.append(rec)
        stock_state[mid].append(rec)
        batch_id += 1
BATCH_BY_ID = {b["id"]: b for b in batches}

# ---------------------------------------------------------------------------
# patients
# ---------------------------------------------------------------------------
patients = []
family_links = []
patient_users = []
PATIENT_USER = {}
used_emails = {u["email"] for u in users}

SCENARIO_DOB = {
    11: date(1962, 5, 14), 12: date(1974, 8, 21), 13: date(1988, 2, 9), 14: date(1991, 11, 3),
    15: date(1969, 7, 18), 16: date(1977, 3, 25), 17: date(1983, 9, 12), 18: date(1958, 12, 1),
    19: date(1965, 4, 30), 20: date(1994, 6, 7), 21: date(1981, 10, 16), 22: date(1970, 1, 22),
    23: date(1996, 5, 11), 24: date(1979, 8, 29), 25: date(1986, 2, 4), 26: date(1992, 12, 19),
    27: date(1972, 6, 13), 28: date(1968, 9, 5), 29: date(1975, 3, 27), 30: date(1984, 7, 8),
    31: date(1990, 11, 24), 32: date(1961, 2, 17), 33: date(1955, 5, 9), 34: date(1987, 10, 2),
    35: date(1978, 4, 15), 36: date(1993, 1, 6), 37: date(1966, 8, 23), 38: date(1982, 12, 30),
    39: date(2016, 3, 12), 40: date(2013, 7, 19), 41: date(1998, 9, 28), 42: date(1971, 11, 11),
    43: date(1985, 6, 3), 44: date(1976, 2, 26), 45: date(1980, 10, 13), 46: date(2006, 4, 21),
    47: date(1963, 7, 15), 48: date(1948, 9, 30), 49: date(1990, 5, 5), 50: date(1985, 8, 18),
    51: date(2015, 12, 8), 52: date(1992, 3, 14),
}
NO_CCCD = {39, 40, 50, 51}
NO_ACCOUNT = {46, 48, 49, 50, 51}
patient_user_id = 201

for pid in range(11, 101):
    if pid in SCENARIO_DOB:
        dob = SCENARIO_DOB[pid]
    else:
        dob = date(rng.randint(1945, 2005), rng.randint(1, 12), rng.randint(1, 27))
    gender = "MALE" if rng.random() < 0.48 else "FEMALE"
    if pid in (39, 40, 41):
        gender = "MALE" if pid == 39 else "FEMALE"
    name = person_name(gender)
    if pid in NO_CCCD:
        ident = None
        ident_hash = None
        identity_status = "UNVERIFIED"
        reason = "CHILD" if (TODAY.year - dob.year) < 16 else "NO_VALID_DOCUMENT"
    else:
        ident = cccd(dob, gender)
        ident_hash = sha256_hex(ident)
        identity_status = "VERIFIED"
        reason = None
    uid = None
    if pid not in NO_ACCOUNT:
        uid = patient_user_id
        PATIENT_USER[pid] = uid
        email = f"patient.pat-{pid:04d}@mail.example"
        patient_users.append(dict(id=uid, email=email, password_hash=PASSWORD_HASH,
                                  auth_provider="LOCAL", status="ACTIVE",
                                  email_verified_at="2026-11-01 08:00:00",
                                  failed_login_attempts=0, locked_until=None))
        patient_user_id += 1
    else:
        email = None
    patients.append(dict(
        id=pid, user_id=uid, patient_code=f"PAT-{pid:04d}", full_name=name,
        date_of_birth=dob.isoformat(), gender=gender, phone=phone(), email=email,
        identification_hash=ident_hash, identification_last4=(ident[-4:] if ident else None),
        status="ACTIVE", address=address(),
        blood_type=rng.choice([None, "O+", "O+", "A+", "B+", "AB+", "O-", "A-"]),
        identification_hash_hmac=None, hash_version=None,
        emergency_contact_name=person_name("FEMALE" if gender == "MALE" else "MALE"),
        emergency_contact_relationship=rng.choice(["Vợ", "Chồng", "Con", "Anh trai", "Em gái"]),
        emergency_contact_phone=phone(),
        identity_status=identity_status, unverified_reason=reason,
        identity_note=None))

family_links.append(dict(owner_patient_id=45, member_patient_id=46, relationship="CHILD",
                         verification_status="PENDING", verified_at=None, valid_until=None,
                         revoked_at=None, verification_method=None, verified_by_staff_id=None,
                         legacy_access_until=None, member_created_by_owner=True))
family_links.append(dict(owner_patient_id=47, member_patient_id=48, relationship="PARENT",
                         verification_status="VERIFIED", verified_at="2026-11-20 10:00:00",
                         valid_until="2027-11-20 10:00:00", revoked_at=None,
                         verification_method="STAFF", verified_by_staff_id=3,
                         legacy_access_until=None, member_created_by_owner=False))

# ---------------------------------------------------------------------------
# examination slots (explicit, deterministic)
# ---------------------------------------------------------------------------
slot_rows = []
SLOT_ID = 10001


def add_slot(doctor: int, room: int, service: int, start: str, status: str = "OPEN") -> int:
    global SLOT_ID
    sid = SLOT_ID
    SLOT_ID += 1
    end = (datetime.strptime(start, "%Y-%m-%d %H:%M") + timedelta(minutes=30)).strftime("%Y-%m-%d %H:%M:%S")
    slot_rows.append(dict(id=sid, service_id=service, doctor_id=doctor, room_id=room,
                          starts_at=start + ":00", ends_at=end, capacity=3, status=status))
    return sid


SLOT_BY_KEY: dict[tuple[int, str, int], int] = {}
SLOT_BY_ID: dict[int, dict] = {}

SCENARIO_SLOTS = [
    (19, 15, 17, "2026-12-03 08:00", "OPEN"),
    (10, 12, 11, "2026-12-03 09:30", "OPEN"),
    (10, 12, 11, "2026-12-03 08:30", "OPEN"),
    (13, 13, 13, "2026-12-03 08:30", "OPEN"),
    (13, 13, 13, "2026-12-03 08:00", "OPEN"),
    (15, 35, 13, "2026-12-03 08:00", "OPEN"),
    (16, 14, 15, "2026-12-03 07:30", "OPEN"),
    (30, 19, 25, "2026-12-03 08:00", "OPEN"),
    (31, 19, 25, "2026-12-03 08:30", "OPEN"),
    (22, 16, 19, "2026-12-03 14:00", "CLOSED"),
    (23, 16, 19, "2026-12-04 08:00", "OPEN"),
    (24, 16, 19, "2026-12-04 08:30", "OPEN"),
    (44, 24, 35, "2026-12-03 09:00", "OPEN"),
    (3, 38, 3, "2026-12-03 13:30", "OPEN"),
    (7, 36, 2, "2026-12-03 08:00", "OPEN"),
    (8, 36, 2, "2026-12-03 08:30", "OPEN"),
    (9, 37, 2, "2026-12-03 09:00", "OPEN"),
    (7, 36, 2, "2026-12-03 10:00", "OPEN"),
    (8, 36, 2, "2026-12-03 10:30", "OPEN"),
    (48, 26, 39, "2026-12-03 15:00", "OPEN"),
    (50, 27, 41, "2026-12-03 09:00", "OPEN"),
    (28, 18, 23, "2026-12-03 08:00", "OPEN"),
    (29, 18, 23, "2026-12-03 08:30", "OPEN"),
    (32, 20, 27, "2026-12-03 08:00", "OPEN"),
    (33, 20, 27, "2026-12-03 08:30", "OPEN"),
    (34, 21, 29, "2026-12-03 08:00", "OPEN"),
    (34, 21, 29, "2026-12-03 08:30", "OPEN"),
    (4, 34, 1, "2026-12-03 08:00", "OPEN"),
    (5, 34, 1, "2026-12-03 08:30", "OPEN"),
    (6, 34, 1, "2026-12-03 09:00", "OPEN"),
    (19, 15, 17, "2026-12-03 09:00", "OPEN"),
    (11, 39, 11, "2026-12-03 10:00", "OPEN"),
    (14, 40, 13, "2026-12-03 09:00", "OPEN"),
    (14, 40, 13, "2026-12-03 10:30", "OPEN"),
    (14, 40, 13, "2026-12-03 11:00", "OPEN"),
    (15, 35, 13, "2026-12-03 13:30", "OPEN"),
    (17, 41, 15, "2026-12-03 14:00", "OPEN"),
    (30, 19, 25, "2026-12-03 14:30", "OPEN"),
    (4, 34, 1, "2026-12-03 13:30", "OPEN"),
    (5, 34, 1, "2026-12-03 14:00", "OPEN"),
    (6, 34, 1, "2026-12-03 15:00", "OPEN"),
    # S36: DOC-003 alternatives AFTER the 14:00 desk action, same service as DOC-005.
    (3, 2, 1, "2026-12-03 14:30", "OPEN"),
    (3, 2, 1, "2026-12-03 15:00", "OPEN"),
    (3, 2, 1, "2026-12-03 15:30", "OPEN"),
]
for doctor, room, service, start, status in SCENARIO_SLOTS:
    sid = add_slot(doctor, room, service, start, status)
    SLOT_BY_KEY[(doctor, start, service)] = sid
    SLOT_BY_ID[sid] = slot_rows[-1]

# Fill the remaining 03/12..10/12 weekday grid for new doctors, round-robin per room.
TIMES = []
for hh, mm in [(7, 30), (8, 0), (8, 30), (9, 0), (9, 30), (10, 0), (10, 30), (11, 0),
               (13, 30), (14, 0), (14, 30), (15, 0), (15, 30), (16, 0)]:
    TIMES.append(f"{hh:02d}:{mm:02d}")
SLOT_DATES = [date(2026, 12, d) for d in (3, 4, 5, 7, 8, 9, 10)]
room_doctors: dict[int, list[int]] = {}
for did in range(4, 52):
    room_doctors.setdefault(DOCTOR_META[did]["room"], []).append(did)
for room, docs in room_doctors.items():
    if room in (1, 2, 3):
        continue  # migration 009 already owns every room+start in RM-001..RM-003
    for day in SLOT_DATES:
        for idx, hhmm in enumerate(TIMES):
            did = docs[idx % len(docs)]
            start = f"{day.isoformat()} {hhmm}"
            key = (did, start, 1 if DOCTOR_META[did]["dept"] == 2 else 2 if DOCTOR_META[did]["dept"] == 3 else dept_exam_service[DOCTOR_META[did]["dept"]][0])
            if key in SLOT_BY_KEY:
                continue
            # room+start must be unique among our rows and the existing doctor01/02/03 rows.
            if any(s["room_id"] == room and s["starts_at"] == start + ":00" and s["status"] != "CLOSED" for s in slot_rows):
                continue
            if any(s["doctor_id"] == did and s["starts_at"] == start + ":00" and s["status"] != "CLOSED" for s in slot_rows):
                continue
            service = 1 if DOCTOR_META[did]["dept"] == 2 else 2 if DOCTOR_META[did]["dept"] == 3 else dept_exam_service[DOCTOR_META[did]["dept"]][0]
            sid = add_slot(did, room, service, start)
            SLOT_BY_KEY[key] = sid
            SLOT_BY_ID[sid] = slot_rows[-1]

# Existing doctor03 follow-up slot used by S12 (migration 049).
S12_SLOT = SLOT_BY_KEY[(3, "2026-12-03 13:30", 3)]

# ---------------------------------------------------------------------------
# scenario visits
# ---------------------------------------------------------------------------
# no, patient, doctor, room, service, slot-start, checkin, status, purpose, completed, queue-status
SCEN_VISITS = [
    ("S01", 11, 19, 15, 17, "2026-12-03 08:00", "2026-12-03 07:55", "CHECKED_IN", "FIRST_VISIT", None, "WAITING", "ON_TIME_OR_GRACE"),
    ("S02", 12, 10, 12, 11, "2026-12-03 09:30", "2026-12-03 08:05", "CHECKED_IN", "FIRST_VISIT", None, "WAITING", "EARLY"),
    ("S03", 13, 10, 12, 11, "2026-12-03 09:30", "2026-12-03 08:05", "CHECKED_IN", "FIRST_VISIT", None, "WAITING", "EARLY"),
    ("S04", 15, 13, 13, 13, "2026-12-03 08:30", "2026-12-03 08:40", "CHECKED_IN", "FIRST_VISIT", None, "WAITING", "ON_TIME_OR_GRACE"),
    ("S05", 16, 13, 13, 13, "2026-12-03 08:00", "2026-12-03 08:35", "CHECKED_IN", "FIRST_VISIT", None, "WAITING", "LATE"),
    ("S07", 18, 15, 35, 13, "2026-12-03 09:00", "2026-12-03 07:50", "CHECKED_IN", "FIRST_VISIT", None, "SKIPPED", "ON_TIME_OR_GRACE"),
    ("S08", 19, 16, 14, 15, "2026-12-03 07:30", "2026-12-03 07:25", "CHECKED_IN", "FIRST_VISIT", None, "WAITING", "ON_TIME_OR_GRACE"),
    ("S08b", 20, 16, 14, 15, None, "2026-12-03 08:00", "CHECKED_IN", "FIRST_VISIT", None, "WAITING", "WALK_IN"),
    ("S09", 21, 30, 19, 25, "2026-12-03 08:00", "2026-12-03 07:55", "CHECKED_IN", "FIRST_VISIT", None, "WAITING", "ON_TIME_OR_GRACE"),
    ("S09b", 22, 31, 19, 25, "2026-12-03 08:30", "2026-12-03 08:05", "CHECKED_IN", "FIRST_VISIT", None, "WAITING", "ON_TIME_OR_GRACE"),
    ("S12", 28, 3, 38, 3, "2026-12-03 13:30", "2026-12-03 13:20", "CHECKED_IN", "FOLLOW_UP", None, "WAITING", "ON_TIME_OR_GRACE"),
    ("S13", 29, 7, 36, 2, "2026-12-03 08:00", "2026-12-03 07:50", "AWAITING_RESULTS", "FIRST_VISIT", None, "COMPLETED", "ON_TIME_OR_GRACE"),
    ("S14", 30, 8, 36, 2, "2026-12-03 08:30", "2026-12-03 08:20", "AWAITING_RESULTS", "FIRST_VISIT", None, "COMPLETED", "ON_TIME_OR_GRACE"),
    ("S15", 31, 9, 37, 2, "2026-12-03 09:00", "2026-12-03 08:50", "AWAITING_RESULTS", "FIRST_VISIT", None, "COMPLETED", "ON_TIME_OR_GRACE"),
    ("S16", 32, 48, 26, 39, "2026-12-03 15:00", "2026-12-03 14:50", "AWAITING_RESULTS", "FIRST_VISIT", None, "COMPLETED", "ON_TIME_OR_GRACE"),
    ("S17", 33, 50, 27, 41, "2026-12-03 09:00", "2026-12-03 08:50", "AWAITING_RESULTS", "FIRST_VISIT", None, "COMPLETED", "ON_TIME_OR_GRACE"),
    ("S18", 34, 4, 34, 1, "2026-12-03 08:00", "2026-12-03 07:50", "COMPLETED", "FIRST_VISIT", "2026-12-03 08:40", "COMPLETED", "ON_TIME_OR_GRACE"),
    ("S19", 35, 5, 34, 1, "2026-12-03 08:30", "2026-12-03 08:20", "COMPLETED", "FIRST_VISIT", "2026-12-03 09:10", "COMPLETED", "ON_TIME_OR_GRACE"),
    ("S20", 36, 6, 34, 1, "2026-12-03 09:00", "2026-12-03 08:50", "COMPLETED", "FIRST_VISIT", "2026-12-03 09:40", "COMPLETED", "ON_TIME_OR_GRACE"),
    ("S21", 37, 7, 36, 2, "2026-12-03 10:00", "2026-12-03 09:50", "COMPLETED", "FIRST_VISIT", "2026-12-03 10:40", "COMPLETED", "ON_TIME_OR_GRACE"),
    ("S22", 38, 8, 36, 2, "2026-12-03 10:30", "2026-12-03 10:20", "COMPLETED", "FIRST_VISIT", "2026-12-03 11:10", "COMPLETED", "ON_TIME_OR_GRACE"),
    ("S23", 39, 28, 18, 23, "2026-12-03 08:00", "2026-12-03 07:55", "CHECKED_IN", "FIRST_VISIT", None, "COMPLETED", "ON_TIME_OR_GRACE"),
    ("S24", 40, 29, 18, 23, "2026-12-03 08:30", "2026-12-03 08:20", "CHECKED_IN", "FIRST_VISIT", None, "COMPLETED", "ON_TIME_OR_GRACE"),
    ("S25", 41, 32, 20, 27, "2026-12-03 08:00", "2026-12-03 07:50", "CHECKED_IN", "FIRST_VISIT", None, "COMPLETED", "ON_TIME_OR_GRACE"),
    ("S26", 42, 33, 20, 27, "2026-12-03 08:30", "2026-12-03 08:20", "CHECKED_IN", "FIRST_VISIT", None, "COMPLETED", "ON_TIME_OR_GRACE"),
    ("S27", 43, 34, 21, 29, "2026-12-03 08:00", "2026-12-03 07:50", "COMPLETED", "FIRST_VISIT", "2026-12-03 08:40", "COMPLETED", "ON_TIME_OR_GRACE"),
    ("S28", 44, 34, 21, 29, "2026-12-03 08:30", "2026-12-03 08:20", "COMPLETED", "FIRST_VISIT", "2026-12-03 09:20", "COMPLETED", "ON_TIME_OR_GRACE"),
    ("S31", 49, 25, 17, 21, None, "2026-12-03 08:10", "CHECKED_IN", "FIRST_VISIT", None, "WAITING", "WALK_IN"),
    ("S35", 60, 4, 34, 1, "2026-12-03 13:30", "2026-12-03 13:25", "CHECKED_IN", "FIRST_VISIT", None, "WAITING", "ON_TIME_OR_GRACE"),
]

appointments = []
visits = []
visit_by_patient: dict[int, dict] = {}
APP_ID = 1001
VISIT_ID = 1001

# appointment-only rows
def add_appointment(pid: int, doctor: int, service: int, slot_id: int, status: str,
                    booked_at: str, channel: str, reason: str, note: str | None = None) -> dict:
    global APP_ID
    rec = dict(id=APP_ID, appointment_code=f"APT-202612-{APP_ID}", patient_id=pid,
               doctor_id=doctor, slot_id=slot_id, booking_channel=channel, idempotency_key=None,
               reception_note=note, status=status,
               booked_by_user_id=PATIENT_USER.get(pid, 5), booked_at=booked_at,
               reason_for_visit=reason, cancellation_reason=None, cancelled_at=None,
               cancelled_by_user_id=None, root_appointment_id=None,
               rescheduled_from_appointment_id=None)
    appointments.append(rec)
    APP_ID += 1
    return rec


def slot_of(doctor: int, start: str, service: int) -> int:
    return SLOT_BY_KEY[(doctor, start, service)]


REASON_BY_DEPT = {
    2: "Đau thượng vị, ợ hơi kéo dài", 3: "Đau ngực trái, hồi hộp", 7: "Mệt mỏi, đau đầu nhẹ",
    8: "Ho kéo dài, tức ngực", 9: "Đau đầu, chóng mặt", 10: "Đau lưng, tê tay",
    11: "Khát nước, sụt cân", 12: "Đau lưng, tiểu buốt", 13: "Ngứa da, nổi mẩn",
    14: "Đau họng, ù tai", 15: "Mờ mắt, đau mắt", 16: "Đau răng, sưng lợi",
    17: "Đau bụng dưới, rối loạn kinh nguyệt", 18: "Sốt, ho", 19: "Đau bụng, nôn",
    20: "Đau khớp gối", 21: "Sốt, đau họng", 22: "Sụt cân, mệt mỏi",
}

for no, pid, doctor, room, service, slot_start, checkin, status, purpose, completed, qstatus, arrival in SCEN_VISITS:
    if slot_start:
        slot_id = slot_of(doctor, slot_start, service)
        appt = add_appointment(pid, doctor, service, slot_id, "COMPLETED" if status == "COMPLETED" else "CHECKED_IN",
                               f"2026-11-{28 if pid % 2 else 29} 09:00:00" if pid % 2 else "2026-11-30 16:20:00",
                               "ONLINE" if pid in PATIENT_USER else "COUNTER",
                               REASON_BY_DEPT[doctor_dept(doctor)])
        appt_id = appt["id"]
    else:
        appt_id = None
    admin = "CHECKED_OUT" if status == "COMPLETED" and pid != 44 else "PENDING"
    rec = dict(id=VISIT_ID, visit_code=f"VIS-202612-{VISIT_ID}", patient_id=pid,
               appointment_id=appt_id, assigned_doctor_id=doctor, examination_room_id=room,
               checked_in_by_staff_id=3, reason_for_visit=REASON_BY_DEPT[doctor_dept(doctor)],
               status=status, checked_in_at=checkin, completed_at=completed,
               completed_by_doctor_id=doctor if completed else None,
               ready_for_return_at=None, last_present_date="2026-12-03",
               presence_state="LEFT" if no == "S07" else "PRESENT",
               last_resumed_at=None, overdue_return_approved_by_doctor_id=None,
               overdue_return_approved_at=None, overdue_return_approval_note=None,
               overdue_return_result_snapshot=None, presence_session_no=1,
               administrative_status=admin,
               administrative_checked_out_at=completed if admin == "CHECKED_OUT" else None,
               administrative_checked_out_by_user_id=5 if admin == "CHECKED_OUT" else None,
               administrative_note="Còn công nợ chưa thanh toán" if pid == 44 else None,
               return_incomplete_at=None, return_incomplete_reason=None,
               visit_purpose=purpose, follow_up_of_visit_id=None)
    visits.append(rec)
    visit_by_patient[pid] = rec
    VISIT_ID += 1

# appointment-only: protected slot S03, closed slot S10, inactive doctor S11, no-show S06
add_appointment(14, 10, 11, slot_of(10, "2026-12-03 08:30", 11), "BOOKED", "2026-11-28 10:00:00", "ONLINE", "Tái khám định kỳ")
add_appointment(17, 14, 13, slot_of(14, "2026-12-03 09:00", 13), "NO_SHOW", "2026-11-27 09:00:00", "ONLINE", "Ho kéo dài")
CLOSED_SLOT = slot_of(22, "2026-12-03 14:00", 19)
CLOSED_NOTE = "[RESCHEDULE_REQUIRED] Khung giờ SLT-{slot} đã đóng (bác sĩ đi công tác) — cần liên hệ bệnh nhân dời lịch."
for pid in (24, 25, 26):
    add_appointment(pid, 22, 19, CLOSED_SLOT, "BOOKED", "2026-11-26 14:00:00", "ONLINE",
                    "Khám nội tiết định kỳ", CLOSED_NOTE.format(slot=CLOSED_SLOT))
add_appointment(27, 44, 35, slot_of(44, "2026-12-03 09:00", 35), "BOOKED", "2026-11-25 08:00:00", "COUNTER", "Đau bụng vùng hạ sườn phải")

# Live-action appointments kept BOOKED so the owner can perform the action during the demo.
# Patients 53..59 already have past history; 61/62 are the desk reassign/cancel cases.
LIVE_ACTION_APPS: dict[str, dict] = {}
for key, pid, doctor, service, hhmm, reason in [
    ("S01", 53, 19, 17, "09:00", "Đau lưng, tê chân"),
    ("S02", 54, 11, 11, "10:00", "Mệt mỏi, đau đầu"),
    ("S04", 55, 14, 13, "10:30", "Ho kéo dài"),
    ("S05", 56, 14, 13, "11:00", "Ho, tức ngực"),
    ("S07", 57, 15, 13, "13:30", "Đau họng, sốt nhẹ"),
    ("S08", 58, 17, 15, "14:00", "Chóng mặt, đau đầu"),
    ("S09", 59, 30, 25, "14:30", "Ù tai, đau họng"),
    ("S36", 61, 5, 1, "14:00", "Tái khám tiêu hóa"),
    ("S37", 62, 6, 1, "15:00", "Khám tiêu hóa"),
]:
    appt = add_appointment(pid, doctor, service, slot_of(doctor, f"2026-12-03 {hhmm}", service),
                           "BOOKED", "2026-11-29 09:00:00", "ONLINE", reason)
    LIVE_ACTION_APPS[key] = appt

# ---------------------------------------------------------------------------
# diagnoses / records / prescriptions / orders / payments
# ---------------------------------------------------------------------------
visit_diagnoses = []
medical_records = []
medical_record_revisions = []
prescriptions = []
prescription_items = []
diagnostic_orders = []
diagnostic_results = []
diagnostic_result_versions = []
visit_charges = []
payments = []
payment_allocations = []
payment_exceptions = []
payment_gateway_events = []
medication_dispenses = []
dispense_items = []
stock_transactions = []
medicine_stock_reservations = []
visit_return_schedules = []
scan_codes = []
queue_entries = []
notifications = []
audit_logs = []
fairness_states = []

CHARGE_ID = 1001
RX_ID = 1001
RX_ITEM_ID = 1001
ORDER_ID = 1001
RESULT_ID = 1001
RESULT_VER_ID = 1001
PAY_ID = 1001
ALLOC_ID = 1001
DISPENSE_ID = 1001
DISPENSE_ITEM_ID = 1001
STOCK_ID = 1001
RESERVE_ID = 1001
QUEUE_ID = 1001
DIAG_ID = 1001
RECORD_ID = 1001
REV_ID = 1001
NOTIF_ID = 1001
AUDIT_ID = 1001
RETURN_ID = 1001
SCAN_ID = 1001
EXC_ID = 1001
GATEWAY_ID = 1001
QNUM: dict[tuple[int, str], int] = {}


def next_qnum(point: int, day: str) -> int:
    QNUM[(point, day)] = QNUM.get((point, day), 0) + 1
    return QNUM[(point, day)]


def exam_service_for(doctor: int) -> int:
    dept = DOCTOR_META.get(doctor, {"dept": 2})["dept"]
    return 1 if dept == 2 else 2 if dept == 3 else dept_exam_service[dept][0]


def add_charge(visit: dict, charge_type: str, service_id: int, price: int,
               order: dict | None = None, rx: dict | None = None, item: dict | None = None,
               medicine: dict | None = None, qty: int | None = None, med_price: int | None = None) -> dict:
    global CHARGE_ID
    rec = dict(id=CHARGE_ID, visit_id=visit["id"], service_id=service_id,
               diagnostic_order_id=order["id"] if order else None, unit_price=price,
               payment_requirement="REQUIRED", charge_type=charge_type, status="ACTIVE",
               created_at=visit["checked_in_at"], cancelled_at=None,
               prescription_id=rx["id"] if rx else None,
               prescription_item_id=item["id"] if item else None,
               medicine_id=medicine["id"] if medicine else None, quantity=qty,
               medicine_unit_price=med_price)
    visit_charges.append(rec)
    CHARGE_ID += 1
    return rec


def add_payment(visit: dict, amount: int, status: str, scope: str, method: str | None,
                paid_at: str | None, charges: list[dict], alloc_status: str | None,
                external: str | None = None, created_at: str | None = None) -> dict:
    global PAY_ID, ALLOC_ID
    code = f"MF{PAY_ID}" if method == "VIETQR" else f"CASH{PAY_ID}" if method == "CASH" else f"PAY-202612-{PAY_ID}"
    rec = dict(id=PAY_ID, payment_code=code, visit_id=visit["id"], amount=amount,
               external_reference=external, status=status,
               paid_at=paid_at, created_at=created_at or visit["checked_in_at"],
               visit_charge_id=charges[0]["id"] if scope == "CHARGE" else None,
               payment_scope=scope, payment_method=method,
               collected_by_staff_id=CASHIER_STAFF if method == "CASH" else None,
               idempotency_key=f"seed-pay-{PAY_ID}" if method == "CASH" else None)
    payments.append(rec)
    PAY_ID += 1
    if alloc_status:
        for charge in charges:
            payment_allocations.append(dict(id=ALLOC_ID, payment_id=rec["id"],
                                            visit_charge_id=charge["id"], visit_id=visit["id"],
                                            allocated_amount=charge["unit_price"], status=alloc_status,
                                            created_at=visit["checked_in_at"]))
            ALLOC_ID += 1
    return rec


def add_diagnosis(visit: dict, code: str, primary: bool, clinical: str, status: str = "CONFIRMED") -> None:
    global DIAG_ID
    info = ICD_BY_CODE[code]
    visit_diagnoses.append(dict(id=DIAG_ID, visit_id=visit["id"], icd10_code_id=info["id"],
                                is_primary=primary, code_snapshot=code, name_snapshot=info["name"],
                                catalog_version=info["version"], clinical_diagnosis=clinical,
                                status=status, confirmed_at=visit["completed_at"] if status == "CONFIRMED" else None,
                                recorded_by_doctor_id=visit["assigned_doctor_id"],
                                recorded_at=visit["completed_at"] or visit["checked_in_at"]))
    DIAG_ID += 1


def add_record(visit: dict, complaint: str, conclusion: str, status: str = "FINALIZED") -> None:
    global RECORD_ID, REV_ID
    medical_records.append(dict(id=RECORD_ID, visit_id=visit["id"],
                                created_by_doctor_id=visit["assigned_doctor_id"],
                                status=status, finalized_at=visit["completed_at"] if status == "FINALIZED" else None))
    vitals = json.dumps({"bp_systolic_mmhg": 118 + int(visit["id"]) % 18,
                         "bp_diastolic_mmhg": 72 + int(visit["id"]) % 12,
                         "pulse_bpm": 70 + int(visit["id"]) % 20, "temperature_c": 36.4,
                         "spo2_percent": 97, "height_cm": 158 + int(visit["id"]) % 14,
                         "weight_kg": 52 + int(visit["id"]) % 25}, ensure_ascii=False)
    medical_record_revisions.append(dict(id=REV_ID, medical_record_id=RECORD_ID, revision_no=1,
                                         presenting_complaint=complaint,
                                         symptom_history="Khởi phát vài ngày trước, không sốt cao, ăn uống giảm nhẹ.",
                                         relevant_history_allergies="Không ghi nhận dị ứng thuốc.",
                                         vital_signs=vitals,
                                         clinical_findings="Tỉnh táo, niêm mạc hồng, tim phổi không bất thường cấp.",
                                         clinical_conclusion=conclusion,
                                         edited_by_doctor_id=visit["assigned_doctor_id"],
                                         recorded_at=visit["completed_at"] or visit["checked_in_at"],
                                         is_confirmed=status == "FINALIZED", amendment_reason=None))
    RECORD_ID += 1
    REV_ID += 1


def add_prescription(visit: dict, status: str, items: list[tuple[int, int]], issued: str) -> dict:
    global RX_ID, RX_ITEM_ID
    rx = dict(id=RX_ID, prescription_code=f"RX-202612-{RX_ID}", visit_id=visit["id"],
              prescribing_doctor_id=visit["assigned_doctor_id"], fulfillment_choice="HOSPITAL",
              status=status, issued_at=issued, created_at=issued,
              replaces_prescription_id=None)
    prescriptions.append(rx)
    for mid, qty in items:
        info = MED_INFO[mid]
        prescription_items.append(dict(
            id=RX_ITEM_ID, prescription_id=rx["id"], medicine_id=mid, prescribed_quantity=qty,
            single_dose_quantity=1, single_dose_unit=info["dispensing_unit"].lower(),
            dose_schedule_text=f"Uống {1 if qty < 30 else 2} {info['dispensing_unit'].lower()} mỗi lần, ngày 2 lần.",
            frequency="2 lần/ngày" if qty >= 20 else "1 lần/ngày", duration_days=max(5, qty // 2),
            administration_route="Uống", instructions="Uống sau ăn, đủ nước."))
        RX_ITEM_ID += 1
    RX_ID += 1
    return rx


def add_order(visit: dict, service: int, status: str, sequence: int, ordered_at: str,
              point: int | None, required: bool = True) -> dict:
    global ORDER_ID
    rec = dict(id=ORDER_ID, order_code=f"DIA-202612-{ORDER_ID}", visit_id=visit["id"],
               ordering_doctor_id=visit["assigned_doctor_id"], service_id=service,
               queue_entry_id=None, instruction="Thực hiện theo chỉ định lâm sàng.",
               required_for_conclusion=required, priority="NORMAL", status=status,
               confirmed_by_staff_id=62 if status != "ORDERED" else None,
               confirmed_at=ordered_at if status != "ORDERED" else None,
               ordered_at=ordered_at, selection_status="ACCEPTED", deferred_until_date=None,
               validity_extended_until=None, revalidated_by_doctor_id=None, revalidated_at=None,
               revalidation_note=None, assigned_service_point_id=point, sequence_no=sequence)
    diagnostic_orders.append(rec)
    ORDER_ID += 1
    return rec


def add_result(order: dict, status: str, finalized: str | None, entered: str) -> dict:
    global RESULT_ID, RESULT_VER_ID
    res = dict(id=RESULT_ID, diagnostic_order_id=order["id"], status=status,
               finalized_at=finalized, finalized_by_staff_id=63 if finalized else None)
    diagnostic_results.append(res)
    diagnostic_results.append  # noqa
    diagnostic_result_versions.append(dict(
        id=RESULT_VER_ID, diagnostic_result_id=RESULT_ID, version_no=1,
        result_text="Kết quả trong giới hạn tham chiếu, không phát hiện bất thường cấp tính.",
        conclusion="Bình thường" if status == "VERIFIED" else "Chờ kiểm tra lại",
        report_file_url=None, entered_by_staff_id=62, entered_at=entered,
        is_finalized=status == "VERIFIED",
        verified_by_staff_id=63 if status == "VERIFIED" else None,
        verified_at=finalized if status == "VERIFIED" else None, correction_reason=None))
    RESULT_ID += 1
    RESULT_VER_ID += 1
    return res


def add_queue(visit: dict, point: int, qtype: str, status: str, day: str, scheduled: str | None,
              arrived: str | None, presence: str, arrival: str, order: dict | None = None,
              rx: dict | None = None, state_version: int = 1) -> dict:
    global QUEUE_ID
    rec = dict(id=QUEUE_ID, visit_id=visit["id"], appointment_id=visit["appointment_id"],
               service_point_id=point, current_service_point_id=point, queue_date=day,
               queue_number=next_qnum(point, day), queue_type=qtype, status=status,
               scheduled_at=scheduled, presence_status=presence, arrived_at=arrived,
               arrival_class=arrival, manual_priority=None, state_version=state_version,
               ready_at=None, called_at=None, started_at=None, completed_at=None,
               blocked_reason=None, backfilled_at=None, backfill_reason=None,
               idempotency_key=None, coordination_purpose=None,
               diagnostic_order_id=order["id"] if order else None,
               prescription_id=rx["id"] if rx else None)
    queue_entries.append(rec)
    QUEUE_ID += 1
    return rec


def add_dispense(rx: dict, status: str, prepared: str, dispensed: str | None,
                 plan: dict[int, tuple[int, int]]) -> dict:
    global DISPENSE_ID
    rec = dict(id=DISPENSE_ID, prescription_id=rx["id"], prepared_by_staff_id=7,
               dispensed_by_staff_id=8 if dispensed else None, status=status,
               prepared_at=prepared, dispensed_at=dispensed,
               idempotency_key=f"disp-{DISPENSE_ID}")
    medication_dispenses.append(rec)
    DISPENSE_ID += 1
    return rec


def add_dispense_item(disp: dict, item_id: int, batch_id: int, planned: int, dispensed: int,
                      reason: str | None = None) -> dict:
    global DISPENSE_ITEM_ID
    rec = dict(id=DISPENSE_ITEM_ID, dispense_id=disp["id"], prescription_item_id=item_id,
               medicine_batch_id=batch_id, planned_quantity=planned,
               dispensed_quantity=dispensed, shortage_reason=reason)
    dispense_items.append(rec)
    DISPENSE_ITEM_ID += 1
    return rec


def pick_batch(medicine_id: int, qty: int, day: str) -> dict | None:
    candidates = [b for b in stock_state.get(medicine_id, []) if not b["is_blocked"] and b["quantity_on_hand"] >= qty]
    candidates.sort(key=lambda b: b["expiry_date"])
    return candidates[0] if candidates else None

def med_id(name: str) -> int:
    key = name.lower()
    if key not in MED_BY_NAME:
        raise RuntimeError(f"medicine not selected for demo: {name}")
    return MED_BY_NAME[key]


def charges_of(visit: dict) -> list[dict]:
    return [c for c in visit_charges if c["visit_id"] == visit["id"]]


# exam charge + exam queue for every scenario visit
for no, pid, doctor, room, service, slot_start, checkin, status, purpose, completed, qstatus, arrival in SCEN_VISITS:
    v = visit_by_patient[pid]
    add_charge(v, "EXAMINATION", service, SERVICE_PRICE[service])
    point = DOCTOR_POINT.get(doctor, POINT_DOC003)
    add_queue(v, point, "EXAMINATION", qstatus, "2026-12-03",
              slot_start + ":00" if slot_start else None, checkin,
              "LEFT" if no == "S07" else "PRESENT", arrival,
              state_version=2 if no == "S07" else 1)

# ---- diagnoses / records for completed or follow-up visits
completed_diag = {
    28: ("K21.9", "Theo dõi trào ngược dạ dày - thực quản, tái khám sau đợt điều trị."),
    34: ("K21.9", "Trào ngược dạ dày - thực quản kèm viêm dạ dày."),
    35: ("K29.5", "Viêm dạ dày mạn tính, đang kiểm soát triệu chứng."),
    36: ("K29.1", "Viêm dạ dày cấp trên nền dùng thuốc giảm đau."),
    37: ("I10", "Tăng huyết áp nguyên phát, tuân thủ điều trị."),
    38: ("I10", "Tăng huyết áp nguyên phát kèm rối loạn lipid máu."),
    43: ("K02.9", "Sâu răng không biến chứng, đã xử lý."),
    44: ("K05.1", "Viêm lợi mạn tính, cần vệ sinh răng miệng tích cực."),
}
for pid, (code, clinical) in completed_diag.items():
    v = visit_by_patient[pid]
    add_diagnosis(v, code, True, clinical, "CONFIRMED" if v["status"] == "COMPLETED" else "PROVISIONAL")
    if v["status"] == "COMPLETED":
        add_record(v, v["reason_for_visit"], clinical)
for pid, code in {29: "I10", 30: "I48.9", 31: "I10", 32: "A15.9", 33: "C34.9"}.items():
    add_diagnosis(visit_by_patient[pid], code, True,
                  "Chẩn đoán sơ bộ, chờ kết quả cận lâm sàng để kết luận.", "PROVISIONAL")

# ---- prescriptions S18..S22
RX18 = add_prescription(visit_by_patient[34], "ISSUED",
                        [(med_id("Omeprazol 20mg"), 20), (med_id("Simethicon 80mg"), 30)],
                        "2026-12-03 08:30:00")
RX19 = add_prescription(visit_by_patient[35], "READY",
                        [(med_id("Pantoprazol 40mg"), 30), (med_id("Famotidin 20mg"), 20)],
                        "2026-12-03 09:00:00")
RX20 = add_prescription(visit_by_patient[36], "ISSUED",
                        [(med_id("Azithromycin 500mg"), 10)], "2026-12-03 09:30:00")
RX21 = add_prescription(visit_by_patient[37], "ISSUED",
                        [(med_id("Bisoprolol 2.5mg"), 5)], "2026-12-03 10:30:00")
RX22 = add_prescription(visit_by_patient[38], "READY",
                        [(med_id("Amlodipin 5mg"), 30), (med_id("Losartan 50mg"), 30)],
                        "2026-12-03 11:00:00")
for rx in (RX18, RX19, RX20, RX21, RX22):
    v = next(x for x in visits if x["id"] == rx["visit_id"])
    for item in [i for i in prescription_items if i["prescription_id"] == rx["id"]]:
        add_charge(v, "MEDICINE", None, int(item["prescribed_quantity"]) * MED_PRICE[item["medicine_id"]], rx=rx, item=item,
                   medicine={"id": item["medicine_id"]}, qty=int(item["prescribed_quantity"]),
                   med_price=MED_PRICE[item["medicine_id"]])

# ---- diagnostic orders S13..S17, S23..S26, S28
orders_by_pid: dict[int, list[dict]] = {}
O13 = add_order(visit_by_patient[29], 5, "ORDERED", 1, "2026-12-03 08:10:00", CLS_POINT[5])
O14A = add_order(visit_by_patient[30], 5, "COMPLETED", 1, "2026-12-03 08:40:00", CLS_POINT[5])
O14B = add_order(visit_by_patient[30], 6, "ORDERED", 2, "2026-12-03 08:45:00", CLS_POINT[6])
O14C = add_order(visit_by_patient[30], 7, "ORDERED", 3, "2026-12-03 08:46:00", CLS_POINT[7])
O15 = add_order(visit_by_patient[31], 5, "IN_PROGRESS", 1, "2026-12-03 09:10:00", CLS_POINT[5])
O16 = add_order(visit_by_patient[32], 55, "COMPLETED", 1, "2026-12-03 15:10:00", CLS_POINT[55])
O17A = add_order(visit_by_patient[33], 5, "COMPLETED", 1, "2026-12-03 09:20:00", CLS_POINT[5])
O17B = add_order(visit_by_patient[33], 6, "COMPLETED", 2, "2026-12-03 09:22:00", CLS_POINT[6])
O23 = add_order(visit_by_patient[39], 55, "ORDERED", 1, "2026-12-03 08:20:00", CLS_POINT[55])
O24 = add_order(visit_by_patient[40], 55, "ORDERED", 1, "2026-12-03 07:10:00", CLS_POINT[55])
O25 = add_order(visit_by_patient[41], 46, "ORDERED", 1, "2026-12-03 08:15:00", CLS_POINT[46])
O26 = add_order(visit_by_patient[42], 46, "ORDERED", 1, "2026-12-03 08:20:00", CLS_POINT[46])
O28 = add_order(visit_by_patient[44], 5, "ORDERED", 1, "2026-12-03 08:40:00", CLS_POINT[5])
O35 = add_order(visit_by_patient[60], 5, "ORDERED", 1, "2026-12-03 13:40:00", CLS_POINT[5])

add_result(O14A, "VERIFIED", "2026-12-03 09:10:00", "2026-12-03 09:00:00")
add_result(O15, "PENDING_VERIFY", None, "2026-12-03 09:35:00")
add_result(O16, "VERIFIED", "2026-12-04 01:05:00", "2026-12-04 00:50:00")
add_result(O17A, "VERIFIED", "2026-12-03 10:30:00", "2026-12-03 10:10:00")
add_result(O17B, "VERIFIED", "2026-12-03 10:30:00", "2026-12-03 10:12:00")

for order, pid in [(O13, 29), (O14A, 30), (O14B, 30), (O14C, 30), (O15, 31),
                   (O16, 32), (O17A, 33), (O17B, 33), (O23, 39), (O24, 40),
                   (O25, 41), (O26, 42), (O28, 44), (O35, 60)]:
    v = visit_by_patient[pid]
    add_charge(v, "DIAGNOSTIC", order["service_id"], SERVICE_PRICE[order["service_id"]], order=order)

# ---- payments
def pay_cash(pid: int, charges: list[dict], when: str) -> dict:
    v = visit_by_patient[pid]
    return add_payment(v, sum(c["unit_price"] for c in charges), "PAID", "ALLOCATED", "CASH",
                       when, charges, "PAID", created_at=when)

def pay_qr(pid: int, charges: list[dict], status: str, alloc: str, when: str,
           amount: int | None = None, external: str | None = None) -> dict:
    v = visit_by_patient[pid]
    return add_payment(v, amount if amount is not None else sum(c["unit_price"] for c in charges),
                       status, "ALLOCATED", "VIETQR", when if status == "PAID" else None,
                       charges, alloc, external=external, created_at=when)

# S13 exam paid
pay_cash(29, [c for c in charges_of(visit_by_patient[29]) if c["charge_type"] == "EXAMINATION"], "2026-12-03 08:20:00")
# S14 exam + CBC paid
pay_cash(30, [c for c in charges_of(visit_by_patient[30]) if c["diagnostic_order_id"] in (O14A["id"],) or c["charge_type"] == "EXAMINATION"], "2026-12-03 09:15:00")
pay_cash(34, [c for c in charges_of(visit_by_patient[34]) if c["charge_type"] == "EXAMINATION"], "2026-12-03 08:35:00")
pay_cash(35, charges_of(visit_by_patient[35]), "2026-12-03 09:20:00")
pay_cash(36, [c for c in charges_of(visit_by_patient[36]) if c["charge_type"] == "EXAMINATION"], "2026-12-03 09:35:00")
pay_cash(37, [c for c in charges_of(visit_by_patient[37]) if c["charge_type"] == "EXAMINATION"], "2026-12-03 10:35:00")
pay_cash(38, charges_of(visit_by_patient[38]), "2026-12-03 11:05:00")
pay_cash(43, charges_of(visit_by_patient[43]), "2026-12-03 08:45:00")

# S23 pending, S24 expired
pay_qr(39, charges_of(visit_by_patient[39]), "PENDING", "PENDING", "2026-12-03 08:15:00",
       external=None)
PAY24 = pay_qr(40, charges_of(visit_by_patient[40]), "EXPIRED", "EXPIRED", "2026-12-03 07:00:00")
# S25 underpaid MISMATCH, no exception (known BF04 behaviour)
PAY25 = pay_qr(41, charges_of(visit_by_patient[41]), "MISMATCH", "RECONCILE", "2026-12-03 08:30:00",
               amount=100000, external="FT261203000041")
PAY25["paid_at"] = "2026-12-03 08:30:00"
# S26 overpaid MISMATCH + OPEN exception
PAY26 = pay_qr(42, charges_of(visit_by_patient[42]), "MISMATCH", "RECONCILE", "2026-12-03 09:05:00",
               amount=400000, external="FT261203000042")
PAY26["paid_at"] = "2026-12-03 09:05:00"
payment_gateway_events.append(dict(id=GATEWAY_ID, provider="SEPAY",
                                   external_id="SEPAY-20261203-000042", payment_id=PAY26["id"],
                                   payment_code=PAY26["payment_code"], transfer_amount=400000,
                                   reference_code=PAY26["payment_code"], outcome="OVERPAID",
                                   received_at="2026-12-03 09:08:00+07"))
EXAM26 = [c for c in charges_of(visit_by_patient[42]) if c["charge_type"] == "EXAMINATION"][0]
payment_exceptions.append(dict(id=EXC_ID, exception_code="EXC-202612-0001", hospital_id=1,
                               visit_id=visit_by_patient[42]["id"], visit_charge_id=EXAM26["id"],
                               payment_id=PAY26["id"], payment_gateway_event_id=GATEWAY_ID,
                               category="GATEWAY_OVERPAID", status="OPEN", amount=100000,
                               currency="VND", reason="Bệnh nhân chuyển khoản vượt số tiền cần thanh toán",
                               opened_at="2026-12-03 09:10:00", opened_by_user_id=11,
                               resolved_at=None, resolved_by_user_id=None, resolution_method=None,
                               refund_amount=None, refund_receipt_code=None, refunded_at=None,
                               resolution_note=None, updated_at="2026-12-03 09:10:00"))

# S25 underpaid: the merged charge fix creates a GATEWAY_UNDERPAID OPEN exception.
GATEWAY_UNDER_ID = 1002
payment_gateway_events.append(dict(id=GATEWAY_UNDER_ID, provider="SEPAY",
                                   external_id="SEPAY-20261203-000041", payment_id=PAY25["id"],
                                   payment_code=PAY25["payment_code"], transfer_amount=100000,
                                   reference_code=PAY25["payment_code"], outcome="UNDERPAID",
                                   received_at="2026-12-03 08:32:00+07"))
EXAM25 = [c for c in charges_of(visit_by_patient[41]) if c["charge_type"] == "EXAMINATION"][0]
payment_exceptions.append(dict(id=1002, exception_code="EXC-202612-0002", hospital_id=1,
                               visit_id=visit_by_patient[41]["id"], visit_charge_id=EXAM25["id"],
                               payment_id=PAY25["id"], payment_gateway_event_id=GATEWAY_UNDER_ID,
                               category="GATEWAY_UNDERPAID", status="OPEN", amount=200000,
                               currency="VND", reason="Bệnh nhân chuyển khoản thiếu so với số tiền cần thanh toán",
                               opened_at="2026-12-03 08:33:00", opened_by_user_id=11,
                               resolved_at=None, resolved_by_user_id=None, resolution_method=None,
                               refund_amount=None, refund_receipt_code=None, refunded_at=None,
                               resolution_note=None, updated_at="2026-12-03 08:33:00"))

# Live QR patient: PENDING VietQR so the owner can fire an underpaid webhook.
PAY_QR_LIVE = pay_qr(60, charges_of(visit_by_patient[60]), "PENDING", "PENDING",
                     "2026-12-03 13:35:00")

# ---- post-exam queues
Q13 = add_queue(visit_by_patient[29], CLS_POINT[5], "DIAGNOSTIC", "WAITING", "2026-12-03",
                "2026-12-03 08:15:00", "2026-12-03 08:15:00", "PRESENT", "ON_TIME_OR_GRACE", order=O13)
Q14A = add_queue(visit_by_patient[30], CLS_POINT[5], "DIAGNOSTIC", "COMPLETED", "2026-12-03",
                 "2026-12-03 08:45:00", "2026-12-03 08:45:00", "PRESENT", "ON_TIME_OR_GRACE", order=O14A)
Q14B = add_queue(visit_by_patient[30], CLS_POINT[6], "DIAGNOSTIC", "WAITING", "2026-12-03",
                 "2026-12-03 08:50:00", "2026-12-03 08:50:00", "PRESENT", "ON_TIME_OR_GRACE", order=O14B)
Q15 = add_queue(visit_by_patient[31], CLS_POINT[5], "DIAGNOSTIC", "IN_PROGRESS", "2026-12-03",
                "2026-12-03 09:15:00", "2026-12-03 09:15:00", "PRESENT", "ON_TIME_OR_GRACE", order=O15)
Q18 = add_queue(visit_by_patient[34], 11, "PHARMACY", "WAITING", "2026-12-03",
                "2026-12-03 08:45:00", "2026-12-03 08:45:00", "PRESENT", "ON_TIME_OR_GRACE", rx=RX18)
Q19 = add_queue(visit_by_patient[35], 11, "PHARMACY", "READY", "2026-12-03",
                "2026-12-03 09:15:00", "2026-12-03 09:15:00", "PRESENT", "ON_TIME_OR_GRACE", rx=RX19)
Q20 = add_queue(visit_by_patient[36], 11, "PHARMACY", "WAITING", "2026-12-03",
                "2026-12-03 09:45:00", "2026-12-03 09:45:00", "PRESENT", "ON_TIME_OR_GRACE", rx=RX20)
Q21 = add_queue(visit_by_patient[37], 11, "PHARMACY", "WAITING", "2026-12-03",
                "2026-12-03 10:45:00", "2026-12-03 10:45:00", "PRESENT", "ON_TIME_OR_GRACE", rx=RX21)
Q22 = add_queue(visit_by_patient[38], 11, "PHARMACY", "WAITING", "2026-12-03",
                "2026-12-03 11:15:00", "2026-12-03 11:15:00", "PRESENT", "ON_TIME_OR_GRACE", rx=RX22)
for order, visit in [(O13, visit_by_patient[29]), (O14A, visit_by_patient[30]), (O14B, visit_by_patient[30]), (O15, visit_by_patient[31])]:
    order["queue_entry_id"] = next(q["id"] for q in queue_entries if q["diagnostic_order_id"] == order["id"])

# ---- dispensing S19 / S22 (READY) and reservations
DISP19 = add_dispense(RX19, "READY", "2026-12-03 09:25:00", None, {})
DISP22 = add_dispense(RX22, "READY", "2026-12-03 11:20:00", None, {})
for rx, disp in ((RX19, DISP19), (RX22, DISP22)):
    for item in [i for i in prescription_items if i["prescription_id"] == rx["id"]]:
        batch = pick_batch(item["medicine_id"], int(item["prescribed_quantity"]), "2026-12-03")
        if batch is None:
            batch = stock_state[item["medicine_id"]][0]
        add_dispense_item(disp, item["id"], batch["id"], int(item["prescribed_quantity"]), 0)
        medicine_stock_reservations.append(dict(
            id=RESERVE_ID, hospital_id=1, prescription_id=rx["id"],
            prescription_item_id=item["id"], medicine_id=item["medicine_id"],
            medicine_batch_id=batch["id"], quantity=int(item["prescribed_quantity"]),
            reserved_at="2026-12-03 09:20:00", expires_at="2026-12-03 10:20:00",
            status="ACTIVE", is_paid_hold=True, released_at=None, consumed_at=None,
            created_at="2026-12-03 09:20:00", created_by_user_id=CASHIER_USER,
            updated_at=None, updated_by_user_id=None))
        RESERVE_ID += 1

# ---- return schedules + scan code
visit_return_schedules.append(dict(
    id=RETURN_ID, hospital_id=1, visit_id=visit_by_patient[32]["id"],
    diagnostic_order_id=O16["id"], schedule_code="RS-202612-0001",
    expected_result_at="2026-12-04 00:30:00", scheduled_return_at="2026-12-04 08:00:00",
    status="SCHEDULED", instructions="Quay lại phòng khám Truyền nhiễm để nhận kết quả.",
    note="Phiếu hẹn lập ngày 03/12, kết quả dự kiến sau nửa đêm.",
    arrived_at=None, no_show_at=None, incomplete_at=None, reschedule_count=0,
    created_at="2026-12-03 15:20:00", created_by_user_id=5, updated_at="2026-12-03 15:20:00",
    updated_by_user_id=5, last_status_changed_at="2026-12-03 15:20:00", version=1))
visit_by_patient[33]["ready_for_return_at"] = "2026-12-03 10:35:00"
visit_return_schedules.append(dict(
    id=RETURN_ID + 1, hospital_id=1, visit_id=visit_by_patient[33]["id"],
    diagnostic_order_id=O17A["id"], schedule_code="RS-202612-0002",
    expected_result_at="2026-12-03 10:30:00", scheduled_return_at="2026-12-05 08:00:00",
    status="SCHEDULED", instructions="Tái khám cùng bác sĩ điều trị để đọc kết quả.",
    note="Bác sĩ hẹn trả kết quả sau hai ngày.", arrived_at=None, no_show_at=None,
    incomplete_at=None, reschedule_count=0, created_at="2026-12-03 10:35:00",
    created_by_user_id=5, updated_at="2026-12-03 10:35:00", updated_by_user_id=5,
    last_status_changed_at="2026-12-03 10:35:00", version=1))
scan_codes.append(dict(id=SCAN_ID, code="RS-4F6H8K2NPQ", target_type="RETURN_SCHEDULE",
                       target_id=RETURN_ID, hospital_id=1, created_at="2026-12-03 15:21:00",
                       created_by_user_id=5, revoked_at=None, revoked_by_user_id=None))
# Scan targets: BOOKED S01 live appointment (scan-and-check-in), active visit,
# SCHEDULED return slip, ORDERED diagnostic order.
SCAN_DOC = {
    "APPOINTMENT": ("AP-2B4C6F8HJK", LIVE_ACTION_APPS["S01"]["id"]),
    "VISIT": ("VS-3C5F7H9KMN", visit_by_patient[11]["id"]),
    "DIAGNOSTIC_ORDER": ("DO-5H7K9N3PRS", O13["id"]),
    "RETURN_SCHEDULE": ("RS-4F6H8K2NPQ", RETURN_ID),
}
SCAN_ALPHABET = set("23456789BCFGHJKMNPQRSTVXZ")
SCAN_PREFIX = {"APPOINTMENT": "AP", "VISIT": "VS", "DIAGNOSTIC_ORDER": "DO", "RETURN_SCHEDULE": "RS"}
for _target_type, (_code, _target) in SCAN_DOC.items():
    _head, _random = _code.split("-", 1)
    if _head != SCAN_PREFIX[_target_type] or len(_random) != 10 or set(_random) - SCAN_ALPHABET:
        raise RuntimeError(f"invalid scan code {_code} for {_target_type}")
for i, (target_type, (code, target_id)) in enumerate(SCAN_DOC.items(), start=1):
    if target_type == "RETURN_SCHEDULE":
        continue
    scan_codes.append(dict(id=SCAN_ID + i, code=code, target_type=target_type,
                           target_id=target_id, hospital_id=1,
                           created_at="2026-12-03 08:05:00", created_by_user_id=5,
                           revoked_at=None, revoked_by_user_id=None))

# ---- notifications / audit
for idx, pid in enumerate((24, 25, 26)):
    appt = next(a for a in appointments if a["patient_id"] == pid)
    notifications.append(dict(id=NOTIF_ID, patient_id=pid, appointment_id=appt["id"], visit_id=None,
                              channel="EMAIL", recipient=patients[pid - 11]["email"] or "lienhe@mail.example",
                              subject="Thông báo thay đổi khung giờ khám",
                              body="Khung giờ khám đã đóng. Bệnh viện sẽ liên hệ để sắp xếp lịch mới.",
                              status="SENT", retry_count=0,
                              idempotency_key=f"slot-closed-{appt['id']}",
                              scheduled_at="2026-12-02 16:00:00", sent_at="2026-12-02 16:01:00",
                              last_error=None, created_at="2026-12-02 16:00:00", read_at=None,
                              notification_type="APPOINTMENT_SLOT_CLOSED",
                              processing_token=None, lease_until=None,
                              recipient_user_id=PATIENT_USER.get(pid)))
    NOTIF_ID += 1
audit_logs.append(dict(id=AUDIT_ID, actor_user_id=3, hospital_id=1, action="QUEUE_MISSED_TURN",
                       entity_type="QUEUE_ENTRY", entity_id=str(Q13["id"]), reason=None,
                       change_data=json.dumps({"from": "WAITING", "to": "SKIPPED"}, ensure_ascii=False),
                       occurred_at="2026-12-03 08:20:00", ip_address="10.20.1.15"))
AUDIT_ID += 1
audit_logs.append(dict(id=AUDIT_ID, actor_user_id=5, hospital_id=1, action="APPOINTMENT_SLOT_CLOSED",
                       entity_type="EXAMINATION_SLOT", entity_id=str(CLOSED_SLOT),
                       reason="Bác sĩ đi công tác", change_data=json.dumps({"status": "CLOSED"}, ensure_ascii=False),
                       occurred_at="2026-12-02 15:30:00", ip_address="10.20.1.10"))
AUDIT_ID += 1
# S07 queue entry is the skipped one; fix entity id
audit_logs[0]["entity_id"] = str(next(q["id"] for q in queue_entries if q["visit_id"] == visit_by_patient[18]["id"]))

# ---------------------------------------------------------------------------
# past history: 120 completed visits across patients 53..100 (Sep..Nov 2026)
# ---------------------------------------------------------------------------
PAST_START = date(2026, 9, 2)
PAST_DOCTORS = {dept: next(d for d in range(4, 52) if DOCTOR_META[d]["dept"] == dept and d not in INACTIVE_DOCTORS)
                for dept in DEPT_ICD}
GENERIC_MEDS = [mid for mid in sorted(MED_PRICE)
                if MED_INFO[mid]["name"] not in ("Azithromycin 500mg", "Bisoprolol 2.5mg")
                and not (mid == 150)]


def past_date(index: int) -> date:
    d = PAST_START + timedelta(days=(index * 3) % 86)
    while d.weekday() == 6:  # skip Sunday
        d += timedelta(days=1)
    return d


def add_legacy_payment(visit: dict, amount: int, when: str) -> None:
    global PAY_ID
    payments.append(dict(id=PAY_ID, payment_code=f"PAY-2026-{PAY_ID}", visit_id=visit["id"],
                         amount=amount, external_reference=None, status="PAID", paid_at=when,
                         created_at=when, visit_charge_id=None, payment_scope="LEGACY_VISIT",
                         payment_method=None, collected_by_staff_id=None, idempotency_key=None))
    PAY_ID += 1


# S12 needs an earlier completed visit under DOC-003 in RM-002.
prev_visit = dict(id=VISIT_ID, visit_code=f"VIS-202610-{VISIT_ID}", patient_id=28,
                  appointment_id=None, assigned_doctor_id=3, examination_room_id=2,
                  checked_in_by_staff_id=3, reason_for_visit="Đau thượng vị, ợ chua",
                  status="COMPLETED", checked_in_at="2026-10-15 08:55:00",
                  completed_at="2026-10-15 09:40:00", completed_by_doctor_id=3,
                  ready_for_return_at=None, last_present_date="2026-10-15", presence_state="PRESENT",
                  last_resumed_at=None, overdue_return_approved_by_doctor_id=None,
                  overdue_return_approved_at=None, overdue_return_approval_note=None,
                  overdue_return_result_snapshot=None, presence_session_no=1,
                  administrative_status="CHECKED_OUT",
                  administrative_checked_out_at="2026-10-15 09:45:00",
                  administrative_checked_out_by_user_id=5, administrative_note=None,
                  return_incomplete_at=None, return_incomplete_reason=None,
                  visit_purpose="FIRST_VISIT", follow_up_of_visit_id=None)
visits.append(prev_visit)
VISIT_ID += 1
visit_by_patient[28]["follow_up_of_visit_id"] = prev_visit["id"]
add_queue(prev_visit, POINT_DOC003, "EXAMINATION", "COMPLETED", "2026-10-15",
          "2026-10-15 08:55:00", "2026-10-15 08:55:00", "PRESENT", "WALK_IN")
add_charge(prev_visit, "EXAMINATION", 1, SERVICE_PRICE[1])
add_diagnosis(prev_visit, "K21.9", True, "Trào ngược dạ dày - thực quản, điều trị nội khoa.")
add_record(prev_visit, "Đau thượng vị, ợ chua sau ăn", "Trào ngược dạ dày - thực quản")
RX_PREV = add_prescription(prev_visit, "DISPENSED",
                           [(med_id("Omeprazol 20mg"), 20), (med_id("Simethicon 80mg"), 30)],
                           "2026-10-15 09:30:00")
for item in [i for i in prescription_items if i["prescription_id"] == RX_PREV["id"]]:
    add_charge(prev_visit, "MEDICINE", None, int(item["prescribed_quantity"]) * MED_PRICE[item["medicine_id"]],
               rx=RX_PREV, item=item, medicine={"id": item["medicine_id"]},
               qty=int(item["prescribed_quantity"]), med_price=MED_PRICE[item["medicine_id"]])
DISP_PREV = add_dispense(RX_PREV, "DISPENSED", "2026-10-15 09:35:00", "2026-10-15 09:40:00", {})
for item in [i for i in prescription_items if i["prescription_id"] == RX_PREV["id"]]:
    qty = int(item["prescribed_quantity"])
    batch = pick_batch(item["medicine_id"], qty, "2026-10-15")
    if batch is None:
        batch = stock_state[item["medicine_id"]][0]
    batch["quantity_on_hand"] -= qty
    add_dispense_item(DISP_PREV, item["id"], batch["id"], qty, qty)
    stock_transactions.append(dict(id=STOCK_ID, medicine_batch_id=batch["id"],
                                   dispense_item_id=dispense_items[-1]["id"],
                                   transaction_type="DISPENSE", quantity_delta=-qty,
                                   performed_by_staff_id=8, reason="Cấp phát thuốc theo đơn",
                                   source_reference=RX_PREV["prescription_code"],
                                   occurred_at="2026-10-15 09:40:00"))
    STOCK_ID += 1
add_legacy_payment(prev_visit, sum(c["unit_price"] for c in charges_of(prev_visit)), "2026-10-15 09:45:00")

past_index = 0
for pid in range(53, 101):
    count = (pid - 53) % 6
    for j in range(count):
        day = past_date(past_index)
        past_index += 1
        dept = list(DEPT_ICD)[(pid + j) % len(DEPT_ICD)]
        doctor = PAST_DOCTORS[dept]
        room = DOCTOR_META[doctor]["room"]
        hh = 8 + (j % 4)
        checkin = f"{day.isoformat()} {hh:02d}:{10 + (pid % 40):02d}:00"
        completed = f"{day.isoformat()} {hh + 1:02d}:{15 + (pid % 30):02d}:00"
        code = DEPT_ICD[dept][(pid + j) % len(DEPT_ICD[dept])]
        v = dict(id=VISIT_ID, visit_code=f"VIS-202610-{VISIT_ID}", patient_id=pid,
                 appointment_id=None, assigned_doctor_id=doctor, examination_room_id=room,
                 checked_in_by_staff_id=3, reason_for_visit=REASON_BY_DEPT[dept],
                 status="COMPLETED", checked_in_at=checkin, completed_at=completed,
                 completed_by_doctor_id=doctor, ready_for_return_at=None,
                 last_present_date=day.isoformat(), presence_state="PRESENT",
                 last_resumed_at=None, overdue_return_approved_by_doctor_id=None,
                 overdue_return_approved_at=None, overdue_return_approval_note=None,
                 overdue_return_result_snapshot=None, presence_session_no=1,
                 administrative_status="CHECKED_OUT",
                 administrative_checked_out_at=completed,
                 administrative_checked_out_by_user_id=5, administrative_note=None,
                 return_incomplete_at=None, return_incomplete_reason=None,
                 visit_purpose="FOLLOW_UP" if (pid + j) % 3 == 0 else "FIRST_VISIT",
                 follow_up_of_visit_id=None)
        visits.append(v)
        VISIT_ID += 1
        add_queue(v, DOCTOR_POINT[doctor], "EXAMINATION", "COMPLETED", day.isoformat(),
                  checkin, checkin, "PRESENT", "WALK_IN")
        add_charge(v, "EXAMINATION", exam_service_for(doctor), SERVICE_PRICE[exam_service_for(doctor)])
        add_diagnosis(v, code, True, f"Chẩn đoán {DEPT_LABEL[dept].lower()} theo dõi và điều trị ngoại trú.")
        add_record(v, REASON_BY_DEPT[dept], f"Đã xử lý đợt điều trị {DEPT_LABEL[dept].lower()}.")
        # optional diagnostic order + verified result
        if (pid + j) % 3 != 0:
            service = 5 if (pid + j) % 2 == 0 else 6
            order = add_order(v, service, "COMPLETED", 1, checkin, CLS_POINT[service])
            add_result(order, "VERIFIED", completed, checkin)
            add_charge(v, "DIAGNOSTIC", service, SERVICE_PRICE[service], order=order)
        # optional dispensed prescription
        if (pid + j) % 2 == 0:
            items = [(GENERIC_MEDS[(pid * 3 + j) % len(GENERIC_MEDS)], 10 + (pid % 3) * 10)]
            if (pid + j) % 4 == 0:
                items.append((GENERIC_MEDS[(pid * 5 + j + 7) % len(GENERIC_MEDS)], 20))
            rx = add_prescription(v, "DISPENSED", items, completed)
            for item in [i for i in prescription_items if i["prescription_id"] == rx["id"]]:
                qty = int(item["prescribed_quantity"])
                add_charge(v, "MEDICINE", None, qty * MED_PRICE[item["medicine_id"]],
                           rx=rx, item=item, medicine={"id": item["medicine_id"]},
                           qty=qty, med_price=MED_PRICE[item["medicine_id"]])
            disp = add_dispense(rx, "DISPENSED", completed, completed, {})
            for item in [i for i in prescription_items if i["prescription_id"] == rx["id"]]:
                qty = int(item["prescribed_quantity"])
                batch = pick_batch(item["medicine_id"], qty, day.isoformat())
                if batch is None:
                    batch = stock_state[item["medicine_id"]][0]
                use = min(qty, int(batch["quantity_on_hand"]))
                batch["quantity_on_hand"] -= use
                add_dispense_item(disp, item["id"], batch["id"], qty, use,
                                  None if use == qty else "Thiếu hàng, cấp phát bổ sung sau")
                if use:
                    stock_transactions.append(dict(id=STOCK_ID, medicine_batch_id=batch["id"],
                                                   dispense_item_id=dispense_items[-1]["id"],
                                                   transaction_type="DISPENSE", quantity_delta=-use,
                                                   performed_by_staff_id=8,
                                                   reason="Cấp phát thuốc theo đơn",
                                                   source_reference=rx["prescription_code"],
                                                   occurred_at=completed))
                    STOCK_ID += 1
        add_legacy_payment(v, sum(c["unit_price"] for c in charges_of(v)), completed)

# fairness state for every point that has a 03/12 queue entry
used_points = sorted({q["service_point_id"] for q in queue_entries if q["queue_date"] == "2026-12-03"})
for point in used_points:
    fairness_states.append(dict(service_point_id=point, queue_date="2026-12-03",
                                consecutive_priority_started=0, last_started_queue_entry_id=None,
                                policy_version=1))

# ---------------------------------------------------------------------------
# SQL emission
# ---------------------------------------------------------------------------
parts: list[str] = []
parts.append("-- MedFlow-AI realistic demo dataset for 2026-12-03\n")
parts.append("-- Generated by scripts/build_demo_seed.py. Do not edit by hand.\n")
parts.append("-- Applies AFTER database/scripts/reset-dev-db.ps1; refuses if already applied.\n\n")
parts.append("SET client_encoding = 'UTF8';\n")
parts.append("BEGIN;\n")
parts.append("SET LOCAL lock_timeout = '30s';\n\n")
parts.append("""DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM patients WHERE patient_code = 'PAT-0011') THEN
        RAISE EXCEPTION 'demo seed already applied: PAT-0011 exists';
    END IF;
END $$;

""")

parts.append("-- 1. departments / specialties / rooms\n")
parts.append(ins("departments", ["id", "hospital_id", "department_code", "name", "is_active"], [d for d in departments if d["id"] >= 7]))
parts.append(ins("specialties", ["id", "specialty_code", "name", "is_active"], [s for s in specialties if s["id"] >= 6]))
parts.append(ins("hospital_rooms", ["id", "hospital_id", "department_id", "room_code", "name",
                                    "room_type", "location", "capacity", "status"], rooms))
parts.append("-- 2. users / roles / staff / doctors\n")
parts.append(ins("users", ["id", "email", "password_hash", "auth_provider", "status",
                           "email_verified_at", "failed_login_attempts", "locked_until"], users + patient_users))
parts.append(ins("user_roles", ["user_id", "role_id"], user_roles +
                 [dict(user_id=u["id"], role_id=1) for u in patient_users]))
parts.append(ins("staff", ["id", "user_id", "hospital_id", "department_id", "staff_code",
                           "full_name", "status"], staff))
parts.append(ins("doctors", ["id", "staff_id", "hospital_id", "doctor_code", "specialty_id",
                             "professional_title", "is_active", "profile_image_url",
                             "years_of_experience", "license_number", "professional_bio",
                             "qualifications_summary"], doctors))
parts.append("-- 3. services / prices / authorizations\n")
parts.append(ins("services", ["id", "hospital_id", "department_id", "specialty_id", "service_code",
                              "name", "service_type", "description", "allows_online_booking",
                              "requires_result_verification", "is_active", "diagnostic_group",
                              "requires_fasting"], services))
parts.append(ins("service_prices", ["id", "service_id", "price_amount", "effective_from", "effective_to"],
                 service_prices))
parts.append(ins("doctor_service_authorizations", ["doctor_id", "service_id", "is_active"],
                 doctor_service_authorizations))
parts.append("-- 4. queue service points / slots\n")
parts.append(ins("queue_service_points", ["id", "hospital_id", "room_id", "doctor_id", "service_id",
                                          "point_type", "name", "is_active"], points))
parts.append(ins("examination_slots", ["id", "service_id", "doctor_id", "room_id", "starts_at",
                                       "ends_at", "capacity", "status"], slot_rows))
parts.append("-- 5. ICD catalog / medicines / prices / batches\n")
parts.append(ins("icd10_codes", ["id", "parent_id", "code", "name_vi", "catalog_version",
                                 "node_type", "is_selectable", "not_primary_dx"], icd10_codes))
parts.append(ins("medicines", ["id", "hospital_id", "medicine_code", "name", "active_ingredient",
                               "strength", "dosage_form", "dispensing_unit", "content_quantity",
                               "content_unit", "is_active"], medicines))
parts.append(ins("medicine_prices", ["id", "hospital_id", "medicine_id", "price_amount",
                                     "effective_from", "effective_to", "decision_number",
                                     "applied_by", "note", "created_at", "created_by_user_id"],
                 medicine_prices))
parts.append(ins("medicine_batches", ["id", "medicine_id", "batch_number", "received_at",
                                      "expiry_date", "quantity_on_hand", "is_blocked"], batches))
parts.append("-- 6. patients / family links\n")
parts.append(ins("patients", ["id", "user_id", "patient_code", "full_name", "date_of_birth",
                              "gender", "phone", "email", "identification_hash",
                              "identification_last4", "status",
                              "address", "blood_type", "identification_hash_hmac", "hash_version",
                              "emergency_contact_name", "emergency_contact_relationship",
                              "emergency_contact_phone", "identity_status", "unverified_reason",
                              "identity_note"], patients))
parts.append(ins("patient_family_links", ["owner_patient_id", "member_patient_id", "relationship",
                                          "verification_status", "verified_at", "valid_until",
                                          "revoked_at", "verification_method", "verified_by_staff_id",
                                          "legacy_access_until", "member_created_by_owner"], family_links))
parts.append("-- 7. appointments / visits\n")
parts.append(ins("appointments", ["id", "appointment_code", "patient_id", "slot_id", "booking_channel",
                                   "idempotency_key", "reception_note", "status", "booked_by_user_id",
                                   "booked_at", "reason_for_visit", "cancellation_reason", "cancelled_at",
                                   "cancelled_by_user_id", "root_appointment_id",
                                   "rescheduled_from_appointment_id"], appointments))
# S12 follow-up FK points to a past visit inserted later in the same statement batch;
# emit it as NULL and update after the visits insert.
S12_FOLLOW_ID = visit_by_patient[28]["follow_up_of_visit_id"]
visit_by_patient[28]["follow_up_of_visit_id"] = None
parts.append(ins("visits", ["id", "visit_code", "patient_id", "appointment_id", "assigned_doctor_id",
                            "examination_room_id", "checked_in_by_staff_id", "reason_for_visit",
                            "status", "checked_in_at", "completed_at", "completed_by_doctor_id",
                            "ready_for_return_at", "last_present_date", "presence_state",
                            "last_resumed_at", "overdue_return_approved_by_doctor_id",
                            "overdue_return_approved_at", "overdue_return_approval_note",
                            "overdue_return_result_snapshot", "presence_session_no",
                            "administrative_status", "administrative_checked_out_at",
                            "administrative_checked_out_by_user_id", "administrative_note",
                            "return_incomplete_at", "return_incomplete_reason", "visit_purpose",
                            "follow_up_of_visit_id"], visits))
parts.append(f'UPDATE "visits" SET "follow_up_of_visit_id" = {S12_FOLLOW_ID} WHERE "id" = {visit_by_patient[28]["id"]};\n\n')
parts.append("-- 8. diagnoses / records / prescriptions\n")
parts.append(ins("visit_diagnoses", ["id", "visit_id", "icd10_code_id", "is_primary", "code_snapshot",
                                      "name_snapshot", "catalog_version", "clinical_diagnosis",
                                      "status", "confirmed_at", "recorded_by_doctor_id",
                                      "recorded_at"], visit_diagnoses))
parts.append(ins("medical_records", ["id", "visit_id", "created_by_doctor_id", "status", "finalized_at"],
                 medical_records))
parts.append(ins("medical_record_revisions", ["id", "medical_record_id", "revision_no",
                                               "presenting_complaint", "symptom_history",
                                               "relevant_history_allergies", "vital_signs",
                                               "clinical_findings", "clinical_conclusion",
                                               "edited_by_doctor_id", "recorded_at", "is_confirmed",
                                               "amendment_reason"], medical_record_revisions))
parts.append(ins("prescriptions", ["id", "prescription_code", "visit_id", "prescribing_doctor_id",
                                    "fulfillment_choice", "status", "issued_at", "created_at",
                                    "replaces_prescription_id"], prescriptions))
parts.append(ins("prescription_items", ["id", "prescription_id", "medicine_id", "prescribed_quantity",
                                         "single_dose_quantity", "single_dose_unit", "dose_schedule_text",
                                         "frequency", "duration_days", "administration_route",
                                         "instructions"], prescription_items))
parts.append("-- 9. diagnostic orders / queue entries\n")
# queue_entry_id is written after the queue rows exist (circular FK).
order_queue_links = [(o["id"], o["queue_entry_id"]) for o in diagnostic_orders if o["queue_entry_id"]]
for o in diagnostic_orders:
    o["queue_entry_id"] = None
parts.append(ins("diagnostic_orders", ["id", "order_code", "visit_id", "ordering_doctor_id",
                                        "service_id", "queue_entry_id", "instruction",
                                        "required_for_conclusion", "priority", "status",
                                        "confirmed_by_staff_id", "confirmed_at", "ordered_at",
                                        "selection_status", "deferred_until_date",
                                        "validity_extended_until", "revalidated_by_doctor_id",
                                        "revalidated_at", "revalidation_note",
                                        "assigned_service_point_id", "sequence_no"], diagnostic_orders))
parts.append(ins("queue_entries", ["id", "visit_id", "appointment_id", "service_point_id",
                                    "current_service_point_id", "queue_date", "queue_number",
                                    "queue_type", "status", "scheduled_at", "presence_status",
                                    "arrived_at", "arrival_class", "manual_priority", "state_version",
                                    "ready_at", "called_at", "started_at", "completed_at",
                                    "blocked_reason", "backfilled_at", "backfill_reason",
                                    "idempotency_key", "coordination_purpose", "diagnostic_order_id",
                                    "prescription_id"], queue_entries))
for oid, qid in order_queue_links:
    parts.append(f'UPDATE "diagnostic_orders" SET "queue_entry_id" = {qid} WHERE "id" = {oid};\n')
parts.append("\n-- 10. charges / results / payments\n")
parts.append(ins("visit_charges", ["id", "visit_id", "service_id", "diagnostic_order_id", "unit_price",
                                    "payment_requirement", "charge_type", "status", "created_at",
                                    "cancelled_at", "prescription_id", "prescription_item_id",
                                    "medicine_id", "quantity", "medicine_unit_price"], visit_charges))
parts.append(ins("diagnostic_results", ["id", "diagnostic_order_id", "status", "finalized_at",
                                         "finalized_by_staff_id"], diagnostic_results))
parts.append(ins("diagnostic_result_versions", ["id", "diagnostic_result_id", "version_no",
                                                 "result_text", "conclusion", "report_file_url",
                                                 "entered_by_staff_id", "entered_at", "is_finalized",
                                                 "verified_by_staff_id", "verified_at",
                                                 "correction_reason"], diagnostic_result_versions))
parts.append(ins("payments", ["id", "payment_code", "visit_id", "amount", "external_reference",
                               "status", "paid_at", "created_at", "visit_charge_id", "payment_scope",
                               "payment_method", "collected_by_staff_id", "idempotency_key"], payments))
parts.append(ins("payment_allocations", ["id", "payment_id", "visit_charge_id", "visit_id",
                                          "allocated_amount", "status", "created_at"], payment_allocations))
parts.append(ins("payment_gateway_events", ["id", "provider", "external_id", "payment_id",
                                             "payment_code", "transfer_amount", "reference_code",
                                             "outcome", "received_at"], payment_gateway_events))
parts.append(ins("payment_exceptions", ["id", "exception_code", "hospital_id", "visit_id",
                                         "visit_charge_id", "payment_id", "payment_gateway_event_id",
                                         "category", "status", "amount", "currency", "reason",
                                         "opened_at", "opened_by_user_id", "resolved_at",
                                         "resolved_by_user_id", "resolution_method", "refund_amount",
                                         "refund_receipt_code", "refunded_at", "resolution_note",
                                         "updated_at"], payment_exceptions))
parts.append("-- 11. dispensing / stock / reservations\n")
parts.append(ins("medication_dispenses", ["id", "prescription_id", "prepared_by_staff_id",
                                           "dispensed_by_staff_id", "status", "prepared_at",
                                           "dispensed_at", "idempotency_key"], medication_dispenses))
parts.append(ins("dispense_items", ["id", "dispense_id", "prescription_item_id", "medicine_batch_id",
                                     "planned_quantity", "dispensed_quantity", "shortage_reason"],
                 dispense_items))
parts.append(ins("stock_transactions", ["id", "medicine_batch_id", "dispense_item_id",
                                         "transaction_type", "quantity_delta", "performed_by_staff_id",
                                         "reason", "source_reference", "occurred_at"], stock_transactions))
parts.append(ins("medicine_stock_reservations", ["id", "hospital_id", "prescription_id",
                                                  "prescription_item_id", "medicine_id",
                                                  "medicine_batch_id", "quantity", "reserved_at",
                                                  "expires_at", "status", "is_paid_hold", "released_at",
                                                  "consumed_at", "created_at", "created_by_user_id",
                                                  "updated_at", "updated_by_user_id"], medicine_stock_reservations))
parts.append("-- 12. returns / scan codes / queue fairness / notifications / audits\n")
parts.append(ins("visit_return_schedules", ["id", "hospital_id", "visit_id", "diagnostic_order_id",
                                             "schedule_code", "expected_result_at",
                                             "scheduled_return_at", "status", "instructions", "note",
                                             "arrived_at", "no_show_at", "incomplete_at",
                                             "reschedule_count", "created_at", "created_by_user_id",
                                             "updated_at", "updated_by_user_id",
                                             "last_status_changed_at", "version"], visit_return_schedules))
parts.append(ins("scan_codes", ["id", "code", "target_type", "target_id", "hospital_id",
                                 "created_at", "created_by_user_id", "revoked_at",
                                 "revoked_by_user_id"], scan_codes))
parts.append(ins("queue_fairness_states", ["service_point_id", "queue_date",
                                           "consecutive_priority_started", "last_started_queue_entry_id",
                                           "policy_version"], fairness_states))
parts.append(ins("notifications", ["id", "patient_id", "appointment_id", "visit_id", "channel",
                                    "recipient", "subject", "body", "status", "retry_count",
                                    "idempotency_key", "scheduled_at", "sent_at", "last_error",
                                    "created_at", "read_at", "notification_type", "processing_token",
                                    "lease_until", "recipient_user_id"], notifications))
parts.append(ins("audit_logs", ["id", "actor_user_id", "hospital_id", "action", "entity_type",
                                 "entity_id", "reason", "change_data", "occurred_at", "ip_address"],
                 audit_logs))

parts.append("-- 13. sequence alignment\n")
for table in ["departments", "specialties", "hospital_rooms", "users", "staff", "doctors",
              "services", "service_prices", "queue_service_points", "examination_slots",
              "icd10_codes", "medicines", "medicine_prices", "medicine_batches", "patients",
              "appointments", "visits", "visit_diagnoses", "medical_records",
              "medical_record_revisions", "prescriptions", "prescription_items",
              "diagnostic_orders", "diagnostic_results", "diagnostic_result_versions",
              "visit_charges", "payments", "payment_allocations", "payment_exceptions",
              "payment_gateway_events", "medication_dispenses", "dispense_items",
              "stock_transactions", "medicine_stock_reservations", "visit_return_schedules",
              "scan_codes", "queue_entries", "notifications", "audit_logs"]:
    parts.append(
        f'SELECT setval(pg_get_serial_sequence(\'"{table}"\', \'id\'), '
        f'GREATEST(COALESCE((SELECT MAX("id") FROM "{table}"), 0), 1), true);\n')
parts.append("\n")

parts.append("""-- 14. verification guards
DO $$
DECLARE bad integer;
BEGIN
    SELECT count(*) INTO bad FROM visits
     WHERE patient_id BETWEEN 11 AND 100
       AND checked_in_at >= '2026-12-01' AND checked_in_at < '2026-12-02';
    IF bad > 0 THEN RAISE EXCEPTION 'E2E date collision: % demo visits on 2026-12-01', bad; END IF;

    SELECT count(*) INTO bad
      FROM (SELECT examination_room_id, count(*) AS c
              FROM visits
             WHERE completed_at IS NULL
               AND status NOT IN ('COMPLETED','CANCELLED','NO_SHOW','DONE')
               AND examination_room_id IS NOT NULL
               AND checked_in_at >= '2026-12-03' AND checked_in_at < '2026-12-04'
             GROUP BY examination_room_id) x
      JOIN hospital_rooms r ON r.id = x.examination_room_id
     WHERE x.c > r.capacity;
    IF bad > 0 THEN RAISE EXCEPTION 'room capacity violated in % rooms', bad; END IF;

    SELECT count(*) INTO bad FROM (
        SELECT visit_id FROM visit_charges
         WHERE charge_type = 'EXAMINATION' AND status = 'ACTIVE'
         GROUP BY visit_id HAVING count(*) > 1) x;
    IF bad > 0 THEN RAISE EXCEPTION 'multiple active exam charges on % visits', bad; END IF;

    SELECT count(*) INTO bad FROM doctors d LEFT JOIN staff s ON s.id = d.staff_id WHERE s.id IS NULL;
    IF bad > 0 THEN RAISE EXCEPTION 'orphan doctors: %', bad; END IF;

    SELECT count(*) INTO bad FROM visits v LEFT JOIN patients p ON p.id = v.patient_id WHERE p.id IS NULL;
    IF bad > 0 THEN RAISE EXCEPTION 'orphan visits: %', bad; END IF;

    SELECT count(*) INTO bad FROM payments p LEFT JOIN visits v ON v.id = p.visit_id WHERE v.id IS NULL;
    IF bad > 0 THEN RAISE EXCEPTION 'orphan payments: %', bad; END IF;

    SELECT count(*) INTO bad
      FROM appointments a JOIN examination_slots s ON s.id = a.slot_id
     WHERE s.starts_at >= '2026-12-03' AND s.starts_at < '2026-12-04'
       AND (extract(minute from s.starts_at)::int NOT IN (0, 30)
            OR NOT ((s.starts_at::time >= '07:30' AND s.starts_at::time < '11:30')
                 OR (s.starts_at::time >= '13:30' AND s.starts_at::time < '16:30')));
    IF bad > 0 THEN RAISE EXCEPTION '% appointments off-grid/outside hours on 03/12', bad; END IF;

    SELECT count(*) INTO bad FROM appointments
     WHERE status = 'BOOKED' AND patient_id IN (53,54,55,56,57,58,59,61,62);
    IF bad < 9 THEN RAISE EXCEPTION 'only % live-action BOOKED appointments', bad; END IF;

    SELECT count(*) INTO bad FROM appointments
     WHERE status = 'BOOKED' AND patient_id IN (14,24,25,26,27);
    IF bad < 5 THEN RAISE EXCEPTION 'S03/S10/S11 BOOKED rows missing'; END IF;

    SELECT count(*) INTO bad FROM payment_exceptions
     WHERE category = 'GATEWAY_UNDERPAID' AND status = 'OPEN';
    IF bad <> 1 THEN RAISE EXCEPTION 'expected one OPEN GATEWAY_UNDERPAID exception, found %', bad; END IF;

    SELECT count(DISTINCT target_type) INTO bad FROM scan_codes
     WHERE target_type IN ('APPOINTMENT','VISIT','RETURN_SCHEDULE','DIAGNOSTIC_ORDER');
    IF bad <> 4 THEN RAISE EXCEPTION 'expected 4 scan-code target types, found %', bad; END IF;

    SELECT count(*) INTO bad FROM scan_codes
     WHERE code !~ '^(RS|AP|VS|DO)-[23456789BCFGHJKMNPQRSTVXZ]{10}$';
    IF bad > 0 THEN RAISE EXCEPTION '% scan codes have invalid format', bad; END IF;
END $$;

COMMIT;
""")

SQL_OUT.parent.mkdir(parents=True, exist_ok=True)
SQL_OUT.write_text("".join(parts), encoding="utf-8")
print(f"wrote {SQL_OUT} ({SQL_OUT.stat().st_size} bytes)")

# ---------------------------------------------------------------------------
# Excel workbook
# ---------------------------------------------------------------------------
staff_name = {s["id"]: s["full_name"] for s in staff}
doctor_name = {d["id"]: staff_name[d["staff_id"]] for d in doctors}
doctor_name.update({1: "BS Nguyễn Minh Đức", 2: "BS Trần Thu Hà", 3: "BS Lê Hoàng Nam"})
EXISTING_ROOMS = [
    (1, "RM-001", "Khám Tiêu hóa 101", 2, "EXAMINATION", 2), (2, "RM-002", "Khám Tiêu hóa 102", 2, "EXAMINATION", 2),
    (3, "RM-003", "Khám Tim mạch 201", 3, "EXAMINATION", 2), (4, "RM-004", "Khám Tim mạch 202", 3, "EXAMINATION", 2),
    (5, "RM-005", "Phòng Cận lâm sàng 205", 4, "DIAGNOSTIC", 1), (6, "RM-006", "Phòng Cận lâm sàng 206", 4, "DIAGNOSTIC", 1),
    (7, "RM-007", "Phòng Cận lâm sàng 207", 4, "DIAGNOSTIC", 1), (8, "RM-008", "Phòng Cận lâm sàng 208", 4, "DIAGNOSTIC", 1),
    (9, "RM-009", "Phòng Cận lâm sàng 209", 4, "DIAGNOSTIC", 1), (10, "RM-010", "Phòng Cận lâm sàng 210", 4, "DIAGNOSTIC", 1),
    (11, "RM-PHA-01", "Quầy Cấp phát thuốc trung tâm", 5, "PHARMACY", 2),
]
EXISTING_DOCTORS = [
    ("DOC-001", 1, "BS Nguyễn Minh Đức", 2, 1, "BS.CKII", 15, "CCHN-000101", "doctor01@medflow.test", True),
    ("DOC-002", 2, "BS Trần Thu Hà", 3, 2, "ThS.BS", 12, "CCHN-000102", "doctor02@medflow.test", True),
    ("DOC-003", 3, "BS Lê Hoàng Nam", 2, 1, "BS.CKI", 8, "DEMO-CCHN-003", "doctor03@medflow.test", True),
]
EXISTING_SERVICES = [
    (1, "EX-GI-01", "Khám Tiêu hóa lần đầu", 2, "EXAMINATION", None, 20000),
    (2, "EX-CARD-01", "Khám Tim mạch lần đầu", 3, "EXAMINATION", None, 220000),
    (3, "EX-GI-02", "Khám Tiêu hóa tái khám", 2, "EXAMINATION", None, 170000),
    (4, "EX-CARD-02", "Khám Tim mạch tái khám", 3, "EXAMINATION", None, 180000),
    (5, "DIA-CBC", "Công thức máu", 4, "DIAGNOSTIC", "BLOOD_TEST", 90000),
    (6, "DIA-US", "Siêu âm bụng", 4, "DIAGNOSTIC", "IMAGING", 180000),
    (7, "DIA-ECG", "Điện tâm đồ", 4, "DIAGNOSTIC", "FUNCTIONAL", 120000),
    (8, "DIA-HP", "Test H. pylori", 4, "DIAGNOSTIC", "BLOOD_TEST", 250000),
    (9, "DIA-GLU", "Định lượng glucose", 4, "DIAGNOSTIC", "BLOOD_TEST", 70000),
    (10, "DIA-XRAY", "X-quang ngực", 4, "DIAGNOSTIC", "IMAGING", 160000),
]
dept_name = {d["id"]: d["name"] for d in departments}
spec_name = {s["id"]: s["name"] for s in specialties}
room_code = {r["id"]: r["room_code"] for r in rooms}
service_name = {s["id"]: s["name"] for s in services}
service_code = {s["id"]: s["service_code"] for s in services}
service_name.update({1: "Khám Tiêu hóa lần đầu", 2: "Khám Tim mạch lần đầu", 3: "Khám Tiêu hóa tái khám",
                     4: "Khám Tim mạch tái khám", 5: "Công thức máu", 6: "Siêu âm bụng",
                     7: "Điện tâm đồ", 8: "Test H. pylori", 9: "Định lượng glucose", 10: "X-quang ngực"})
service_code.update({1: "EX-GI-01", 2: "EX-CARD-01", 3: "EX-GI-02", 4: "EX-CARD-02",
                     5: "DIA-CBC", 6: "DIA-US", 7: "DIA-ECG", 8: "DIA-HP", 9: "DIA-GLU", 10: "DIA-XRAY"})
patient_code = {p["id"]: p["patient_code"] for p in patients}
patient_name = {p["id"]: p["full_name"] for p in patients}
visit_patient = {v["id"]: v["patient_id"] for v in visits}
visit_doctor = {v["id"]: v["assigned_doctor_id"] for v in visits}
visit_appointment = {v["id"]: v["appointment_id"] for v in visits}
wd = Workbook()
wd.remove(wd.active)


def sheet(title: str, headers: list[str], rows: list[list]):
    ws = wd.create_sheet(title)
    ws.append(headers)
    for cell in ws[1]:
        cell.font = Font(bold=True, color="FFFFFF")
        cell.fill = PatternFill("solid", fgColor="1F4E78")
        cell.alignment = Alignment(vertical="center")
    for row in rows:
        ws.append(row)
    for i, header in enumerate(headers, start=1):
        width = max(len(str(header)) + 4, *(len(str(r[i - 1])) + 2 if r[i - 1] is not None else 2 for r in rows[:200])) if rows else len(header) + 4
        ws.column_dimensions[get_column_letter(i)].width = min(60, max(10, width))
    ws.freeze_panes = "A2"
    ws.auto_filter.ref = ws.dimensions


sheet("Khoa", ["Mã khoa", "Tên khoa", "Đang hoạt động"],
      [[d["department_code"], d["name"], "Có" if d["is_active"] else "Không"] for d in departments])
sheet("Phòng", ["Mã phòng", "Tên phòng", "Khoa", "Loại", "Sức chứa", "Trạng thái"],
      [[r[1], r[2], dept_name[r[3]], r[4], r[5], "ACTIVE"] for r in EXISTING_ROOMS] +
      [[r["room_code"], r["name"], dept_name[r["department_id"]], r["room_type"], r["capacity"], r["status"]] for r in rooms])
sheet("Bác sĩ", ["Mã bác sĩ", "Họ tên", "Khoa", "Chuyên khoa", "Học hàm/học vị", "Kinh nghiệm (năm)", "Số CCHN", "Email", "Đang hoạt động"],
      [[r[0], r[2], dept_name[r[3]], spec_name[r[4]], r[5], r[6], r[7], r[8], "Có" if r[9] else "Không"] for r in EXISTING_DOCTORS] +
      [[d["doctor_code"], doctor_name[d["id"]], dept_name[DOCTOR_META[d["id"]]["dept"]],
        spec_name[d["specialty_id"]], d["professional_title"], d["years_of_experience"],
        d["license_number"], next(u["email"] for u in users if u["id"] == next(s["user_id"] for s in staff if s["id"] == d["staff_id"])),
        "Có" if d["is_active"] else "Không"] for d in doctors])
slot_summary: dict[tuple[int, str], list[dict]] = {}
for s in slot_rows:
    if s["doctor_id"] and s["doctor_id"] >= 4:
        slot_summary.setdefault((s["doctor_id"], s["starts_at"][:10]), []).append(s)
sheet("Lịch trực", ["Mã bác sĩ", "Bác sĩ", "Ngày", "Số khung giờ", "Khung sớm nhất", "Khung muộn nhất", "Sức chứa/khung"],
      [[f"DOC-{did:03d}", doctor_name[did], day, len(items),
        min(i["starts_at"][11:16] for i in items), max(i["starts_at"][11:16] for i in items), 3]
       for (did, day), items in sorted(slot_summary.items())])
sheet("Dịch vụ & giá", ["Mã dịch vụ", "Tên dịch vụ", "Khoa", "Loại", "Nhóm CLS", "Giá (VND)", "Đặt online"],
      [[r[1], r[2], dept_name[r[3]], r[4], r[5] or "", r[6], "Có" if r[4] == "EXAMINATION" else "Không"] for r in EXISTING_SERVICES] +
      [[s["service_code"], s["name"], dept_name[s["department_id"]], s["service_type"],
        s["diagnostic_group"] or "", SERVICE_PRICE.get(s["id"], 0), "Có" if s["allows_online_booking"] else "Không"]
       for s in services])
sheet("Bệnh nhân", ["Mã bệnh nhân", "Họ tên", "Ngày sinh", "Giới tính", "Điện thoại", "Email", "Địa chỉ", "Nhóm máu", "4 số cuối CCCD", "eKYC", "Lý do chưa xác thực", "Có tài khoản"],
      [[p["patient_code"], p["full_name"], p["date_of_birth"], p["gender"], p["phone"], p["email"] or "",
        p["address"], p["blood_type"] or "", p["identification_last4"] or "", p["identity_status"],
        p["unverified_reason"] or "", "Có" if p["user_id"] else "Không"] for p in patients])
role_name = {1: "Bệnh nhân", 2: "Bác sĩ", 3: "Lễ tân", 4: "KTV cận lâm sàng",
             5: "Dược sĩ", 6: "Quản trị bệnh viện", 7: "Quản trị hệ thống"}
EXISTING_ACCOUNTS = [
    (1, "patient01@medflow.test", "Bệnh nhân", "PAT-0001"),
    (2, "patient02@medflow.test", "Bệnh nhân", "PAT-0002"),
    (3, "doctor01@medflow.test", "Bác sĩ", "STF-001"),
    (4, "doctor02@medflow.test", "Bác sĩ", "STF-002"),
    (5, "reception01@medflow.test", "Lễ tân", "STF-003"),
    (6, "reception02@medflow.test", "Lễ tân", "STF-004"),
    (7, "diagnostic_staff01@medflow.test", "KTV cận lâm sàng", "STF-005"),
    (8, "diagnostic_staff02@medflow.test", "KTV cận lâm sàng", "STF-006"),
    (9, "pharmacy_staff01@medflow.test", "Dược sĩ", "STF-007"),
    (10, "pharmacy_staff02@medflow.test", "Dược sĩ", "STF-008"),
    (11, "hospital_admin01@medflow.test", "Quản trị bệnh viện", "STF-009"),
    (12, "hospital_admin02@medflow.test", "Quản trị bệnh viện", "STF-010"),
    (13, "system_admin01@medflow.test", "Quản trị hệ thống", "STF-011"),
    (14, "system_admin02@medflow.test", "Quản trị hệ thống", "STF-012"),
    (15, "doctor03@medflow.test", "Bác sĩ", "STF-013"),
]
user_role = {}
for ur in user_roles:
    user_role.setdefault(ur["user_id"], role_name.get(ur["role_id"], str(ur["role_id"])))
user_link = {}
for s in staff:
    user_link[s["user_id"]] = s["staff_code"]
for p in patients:
    if p["user_id"]:
        user_link[p["user_id"]] = p["patient_code"]
account_rows = [[i, email, role, link, "ACTIVE", "Demo@12345", "Tài khoản giữ nguyên"]
                for i, email, role, link in EXISTING_ACCOUNTS]
account_rows += [[u["id"], u["email"], user_role.get(u["id"], ""), user_link.get(u["id"], ""),
                  u["status"], "Demo@12345", "Tạo bởi seed"]
                 for u in users + patient_users]
sheet("Tài khoản", ["ID", "Email", "Vai trò", "Mã liên kết", "Trạng thái", "Mật khẩu", "Ghi chú"],
      account_rows)
sheet("Người thân", ["Chủ hồ sơ", "Thành viên", "Quan hệ", "Trạng thái", "Phương thức", "Xác thực lúc", "Hiệu lực đến", "Thành viên tự tạo"],
      [[patient_code[l["owner_patient_id"]], patient_code[l["member_patient_id"]], l["relationship"],
        l["verification_status"], l["verification_method"] or "", l["verified_at"] or "",
        l["valid_until"] or "", "Có" if l["member_created_by_owner"] else "Không"] for l in family_links])
slot_time = {s["id"]: s["starts_at"] for s in slot_rows}
sheet("Lịch hẹn 03-12", ["Mã lịch hẹn", "Bệnh nhân", "Bác sĩ", "Khung giờ", "Trạng thái", "Kênh đặt", "Lý do", "Ghi chú"],
      [[a["appointment_code"], patient_code[a["patient_id"]],
        doctor_name.get(a.get("doctor_id") or next((v["assigned_doctor_id"] for v in visits if v["appointment_id"] == a["id"]), 0), ""),
        slot_time.get(a["slot_id"], ""), a["status"], a["booking_channel"], a["reason_for_visit"],
        a["reception_note"] or ""] for a in appointments if a["status"] != "NO_SHOW" or a["patient_id"] == 17])
sheet("Lượt khám", ["Mã lượt khám", "Bệnh nhân", "Bác sĩ", "Phòng", "Trạng thái", "Check-in", "Hoàn tất", "Mục đích", "Hành chính"],
      [[v["visit_code"], patient_code[v["patient_id"]], doctor_name.get(v["assigned_doctor_id"], ""),
        room_code.get(v["examination_room_id"], ""), v["status"], v["checked_in_at"],
        v["completed_at"] or "", v["visit_purpose"] or "", v["administrative_status"]] for v in visits])
result_by_order = {r["diagnostic_order_id"]: r for r in diagnostic_results}
sheet("Chỉ định CLS & kết quả", ["Mã chỉ định", "Lượt khám", "Bệnh nhân", "Dịch vụ", "Trạng thái", "Kết quả", "Điểm phục vụ", "Thời điểm chỉ định"],
      [[o["order_code"], next(v["visit_code"] for v in visits if v["id"] == o["visit_id"]),
        patient_code[visit_patient[o["visit_id"]]], service_name[o["service_id"]], o["status"],
        result_by_order.get(o["id"], {}).get("status", ""), o["assigned_service_point_id"], o["ordered_at"]]
       for o in diagnostic_orders])
sheet("Đơn thuốc", ["Mã đơn", "Lượt khám", "Bệnh nhân", "Bác sĩ", "Trạng thái", "Số dòng", "Tổng số lượng", "Phát hành lúc"],
      [[rx["prescription_code"], next(v["visit_code"] for v in visits if v["id"] == rx["visit_id"]),
        patient_code[visit_patient[rx["visit_id"]]], doctor_name.get(rx["prescribing_doctor_id"], ""),
        rx["status"], len([i for i in prescription_items if i["prescription_id"] == rx["id"]]),
        sum(int(i["prescribed_quantity"]) for i in prescription_items if i["prescription_id"] == rx["id"]),
        rx["issued_at"]] for rx in prescriptions])
sheet("Thuốc & lô", ["Mã thuốc", "Tên thuốc", "Hoạt chất", "Hàm lượng", "Đơn vị", "Giá (VND)", "Mã lô", "Hạn dùng", "Tồn kho", "Khóa"],
      [[m["medicine_code"], m["name"], m["active_ingredient"], m["strength"], m["dispensing_unit"],
        MED_PRICE[m["id"]], BATCH_BY_ID[b["id"]]["batch_number"], b["expiry_date"],
        int(b["quantity_on_hand"]), "Có" if b["is_blocked"] else "Không"]
       for m in medicines for b in stock_state[m["id"]]])
alloc_status_by_payment: dict[int, str] = {}
for a in payment_allocations:
    alloc_status_by_payment.setdefault(a["payment_id"], a["status"])
sheet("Thanh toán", ["Mã thanh toán", "Lượt khám", "Bệnh nhân", "Số tiền", "Trạng thái", "Phương thức", "Phạm vi", "Trạng thái phân bổ", "Tham chiếu"],
      [[p["payment_code"], next(v["visit_code"] for v in visits if v["id"] == p["visit_id"]),
        patient_code[visit_patient[p["visit_id"]]], int(p["amount"]), p["status"],
        p["payment_method"] or "", p["payment_scope"], alloc_status_by_payment.get(p["id"], ""),
        p["external_reference"] or ""] for p in payments])
sheet("Ngoại lệ", ["Mã ngoại lệ", "Loại", "Trạng thái", "Số tiền", "Thanh toán", "Lý do", "Mở lúc"],
      [[e["exception_code"], e["category"], e["status"], int(e["amount"]),
        next((p["payment_code"] for p in payments if p["id"] == e["payment_id"]), ""), e["reason"], e["opened_at"]]
       for e in payment_exceptions])
def appt_code(pid: int) -> str:
    return next(a["appointment_code"] for a in appointments if a["patient_id"] == pid)


def vcode(pid: int) -> str:
    return visit_by_patient[pid]["visit_code"]


scenarios = [
    ("S01", 11, "Đến đúng giờ; thêm lịch BOOKED để check-in live.", "09:00", "Lễ tân (reception01)",
     f"{LIVE_ACTION_APPS['S01']['appointment_code']} BOOKED 09:00 (PAT-0053); PAT-0011 đã CHECKED_IN 08:00."),
    ("S02", 12, "Đến sớm, chèn khám sớm an toàn được phép.", "10:00", "Lễ tân (reception01)",
     f"{LIVE_ACTION_APPS['S02']['appointment_code']} BOOKED 10:00 (PAT-0054); PAT-0012 đã CHECKED_IN 08:05."),
    ("S03", 13, "Đến sớm nhưng khoảng trống không an toàn; PAT-0014 giữ khung 08:30.", "08:30", "Lễ tân (reception01)",
     f"{appt_code(14)} BOOKED 08:30 (PAT-0014) là lịch bảo vệ; PAT-0013 đã CHECKED_IN 08:05."),
    ("S04", 15, "Trễ trong thời gian ân hạn 15 phút.", "10:30", "Lễ tân (reception01)",
     f"{LIVE_ACTION_APPS['S04']['appointment_code']} BOOKED 10:30 (PAT-0055); PAT-0015 đã CHECKED_IN 08:40."),
    ("S05", 16, "Trễ quá ân hạn, mất bảo vệ khung giờ.", "11:00", "Lễ tân (reception01)",
     f"{LIVE_ACTION_APPS['S05']['appointment_code']} BOOKED 11:00 (PAT-0056); PAT-0016 đã CHECKED_IN 08:35."),
    ("S06", 17, "Không đến, lịch hẹn NO_SHOW.", "09:00", "Lễ tân (reception01)",
     f"{appt_code(17)} NO_SHOW; không có visit/queue."),
    ("S07", 18, "Bị bỏ lượt, có audit QUEUE_MISSED_TURN.", "13:30", "Lễ tân (reception01)",
     f"{LIVE_ACTION_APPS['S07']['appointment_code']} BOOKED 13:30 (PAT-0057); PAT-0018 đã bị SKIPPED, có audit."),
    ("S08", 19, "Phòng Thần kinh còn 1 chỗ; PAT-0020 walk-in vào cùng phòng.", "14:00", "Lễ tân (reception01)",
     f"{LIVE_ACTION_APPS['S08']['appointment_code']} BOOKED 14:00 (PAT-0058); phòng RM-NEU-01 đang có PAT-0019, PAT-0020."),
    ("S09", 21, "Phòng Tai Mũi Họng đầy 2/2; PAT-0023 walk-in bị từ chối.", "14:30", "Lễ tân (reception01)",
     f"{LIVE_ACTION_APPS['S09']['appointment_code']} BOOKED 14:30 (PAT-0059); RM-ENT-01 đang đầy 2/2."),
    ("S10", 24, "Khung 14:00 bị đóng; lịch hẹn có marker RESCHEDULE_REQUIRED.", "14:00", "Quản trị viên (hospital_admin01)",
     f"{appt_code(24)}, {appt_code(25)}, {appt_code(26)} BOOKED tại slot đóng; bulk reschedule sang 04/12."),
    ("S11", 27, "Bác sĩ DOC-044 tạm ngưng; check-in bị chặn.", "09:00", "Lễ tân (reception01)",
     f"{appt_code(27)} BOOKED 09:00; check-in trả 409 bác sĩ tạm ngưng."),
    ("S12", 28, "Tái khám cùng bác sĩ DOC-003, có lịch sử tháng 10.", "13:30", "Bác sĩ (doctor03)",
     f"{vcode(28)} tái khám 13:30 tại RM-GI-04; lịch sử VIS-202610."),
    ("S13", 29, "Chờ kết quả CBC, một chỉ định đang xếp hàng.", "08:00", "KTV cận lâm sàng",
     "Hàng đợi CBC WAITING tại SP3; exam charge đã thanh toán."),
    ("S14", 30, "Nhiều chỉ định CLS, chỉ một hàng đợi chẩn đoán đang hoạt động.", "08:30", "KTV cận lâm sàng",
     "CBC COMPLETED/VERIFIED; US abdomen WAITING; ECG chưa xếp hàng."),
    ("S15", 31, "Kết quả chờ xác nhận lần hai.", "09:00", "KTV cận lâm sàng",
     "Diagnostic result PENDING_VERIFY; version 1 chưa finalize."),
    ("S16", 32, "Kết quả qua nửa đêm, phiếu hẹn lập ngày 03/12; visit ban ngày.", "15:00", "Bác sĩ (DOC-048)",
     "X-quang 15:10; kết quả VERIFIED 04/12 01:05; phiếu hẹn 04/12 08:00."),
    ("S17", 33, "Kết quả đã có, hẹn trả kết quả 05/12 cùng bác sĩ.", "09:00", "Bác sĩ (DOC-050)",
     "CBC + US VERIFIED; return schedule 05/12 08:00."),
    ("S18", 34, "Đơn thuốc đã phát hành, chưa thanh toán, quầy Dược đang chờ.", "08:00", "Dược sĩ (pharmacy_staff01)",
     "RX ISSUED, 2 dòng; medicine charges ACTIVE chưa thanh toán."),
    ("S19", 35, "Đã thanh toán, nhà thuốc sẵn sàng cấp phát.", "08:30", "Dược sĩ (pharmacy_staff01)",
     "RX READY; dispense READY; reservation ACTIVE."),
    ("S20", 36, "Tồn kho không đủ cho số lượng kê.", "09:00", "Dược sĩ (pharmacy_staff01)",
     "Azithromycin chỉ còn 3 viên; prepare phải trả 409."),
    ("S21", 37, "FEFO ưu tiên lô cận hạn.", "10:00", "Dược sĩ (pharmacy_staff01)",
     "Bisoprolol lô A hạn 10/01/2027 qty 5; lô B hạn 2028 qty 100."),
    ("S22", 38, "Đơn đã thanh toán, chờ lấy thuốc.", "10:30", "Dược sĩ (pharmacy_staff01)",
     "RX READY; dispense READY; charges PAID."),
    ("S23", 39, "QR đang chờ thanh toán.", "08:00", "Lễ tân (reception01)",
     "Payment PENDING, allocations PENDING; chờ webhook."),
    ("S24", 40, "QR đã hết hạn.", "08:30", "Lễ tân (reception01)",
     "Payment EXPIRED, allocations EXPIRED."),
    ("S25", 41, "Chuyển khoản thiếu; exception GATEWAY_UNDERPAID OPEN.", "08:33", "Quản trị viên (hospital_admin01)",
     "EXC-202612-0002 GATEWAY_UNDERPAID OPEN 200.000; payment MISMATCH 100.000/300.000."),
    ("S26", 42, "Chuyển khoản thừa, ngoại lệ GATEWAY_OVERPAID đang mở.", "09:10", "Quản trị viên (hospital_admin01)",
     "EXC-202612-0001 GATEWAY_OVERPAID OPEN 100.000."),
    ("S27", 43, "Thanh toán tiền mặt thành công.", "08:00", "Lễ tân (reception01)",
     "Payment PAID CASH; allocation PAID."),
    ("S28", 44, "Còn công nợ, chặn kết thúc hành chính.", "08:30", "Lễ tân (reception01)",
     "Visit COMPLETED, administrative PENDING; 2 charges ACTIVE chưa thanh toán."),
    ("S29", 45, "Người thân đang chờ xác thực.", "Trong ngày", "Bệnh nhân (patient.pat-0045)",
     "Family link (45,46) PENDING."),
    ("S30", 47, "Người thân đã xác thực bởi nhân viên.", "Trong ngày", "Bệnh nhân (patient.pat-0047)",
     "Family link (47,48) VERIFIED bởi STF-003."),
    ("S31", 49, "Walk-in không có tài khoản.", "08:10", "Lễ tân (reception01)",
     "Visit CHECKED_IN, queue WAITING, không user_id."),
    ("S32", 50, "Người lớn chưa eKYC, thiếu giấy tờ.", "Trong ngày", "Lễ tân (reception01)",
     "identity_status UNVERIFIED, reason NO_VALID_DOCUMENT."),
    ("S33", 51, "Trẻ em chưa eKYC.", "Trong ngày", "Lễ tân (reception01)",
     "identity_status UNVERIFIED, reason CHILD."),
    ("S34", 52, "Hồ sơ đã eKYC tự động.", "Trong ngày", "Bệnh nhân (patient.pat-0052)",
     "identity_status VERIFIED, SHA-256 CCCD."),
    ("S35", 60, "QR chờ chuyển khoản để diễn tập webhook thiếu tiền.", "13:30", "Quản trị viên (hospital_admin01)",
     f"payment_code={PAY_QR_LIVE['payment_code']}, PENDING; bắn webhook 60.000 -> GATEWAY_UNDERPAID 50.000."),
    ("S36", 61, "Đổi bác sĩ tại quầy: DOC-005 tạm ngưng, DOC-003 còn slot trong ngày.", "14:00", "Lễ tân (reception01)",
     f"{LIVE_ACTION_APPS['S36']['appointment_code']} BOOKED 14:00; alternative-slots DOC-003 10:00; reassign-slot."),
    ("S37", 62, "Hủy lịch tại quầy kèm lý do.", "15:00", "Lễ tân (reception01)",
     f"{LIVE_ACTION_APPS['S37']['appointment_code']} BOOKED 15:00; hủy với lý do, slot được giải phóng."),
    ("S38", 11, "Mã quét in được cho AP/VS/RS/DO.", "08:05", "Lễ tân / KTV",
     "AP=" + SCAN_DOC["APPOINTMENT"][0] + "; VS=" + SCAN_DOC["VISIT"][0] +
     "; RS=" + SCAN_DOC["RETURN_SCHEDULE"][0] + "; DO=" + SCAN_DOC["DIAGNOSTIC_ORDER"][0] + "."),
]
sheet("Tình huống demo", ["Mã tình huống", "Bệnh nhân", "Mô tả", "Giờ thao tác", "Vai trò", "Kết quả mong đợi"],
      [[no, patient_code[pid], desc, when, role, expected] for no, pid, desc, when, role, expected in scenarios])


XLSX_OUT.parent.mkdir(parents=True, exist_ok=True)
wd.save(XLSX_OUT)
print(f"wrote {XLSX_OUT} ({XLSX_OUT.stat().st_size} bytes)")

# quick model report
print("counts:",
      f"users+={len(users)+len(patient_users)}", f"staff={len(staff)}", f"doctors={len(doctors)}",
      f"patients={len(patients)}", f"services={len(services)}", f"slots={len(slot_rows)}",
      f"icd+={len(icd10_codes)}", f"medicines={len(medicines)}", f"batches={len(batches)}",
      f"appointments={len(appointments)}", f"visits={len(visits)}", f"dx={len(visit_diagnoses)}",
      f"rx={len(prescriptions)}", f"orders={len(diagnostic_orders)}", f"queue={len(queue_entries)}",
      f"charges={len(visit_charges)}", f"payments={len(payments)}", f"allocs={len(payment_allocations)}")
