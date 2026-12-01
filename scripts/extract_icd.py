#!/usr/bin/env python3
"""Extract the curated ICD-10 seed CSV from the Vietnamese MoH workbook.

Source: C:/Users/Admin/Downloads/DM ICD10-19_8_BYT.xlsx (sheet "Sheet", header row 5).
Output: database/seed/icd10_curated.csv (code,name_vi,nhom_benh) for the ~280 codes the
demo seed maps to departments. The full workbook is *not* imported: the picker loads every
selectable row into memory.
"""
from __future__ import annotations

import csv
import re
import sys
from pathlib import Path

from openpyxl import load_workbook

ROOT = Path(__file__).resolve().parents[1]
XLSX = Path(r"C:/Users/Admin/Downloads/DM ICD10-19_8_BYT.xlsx")
OUT = ROOT / "database" / "seed" / "icd10_curated.csv"

CODE_RE = re.compile(r"^[A-Z][0-9]{2}(\.[0-9A-Z]{1,4})?$")

CURATED = {
    "Nội tổng quát": "Z00.0 I10 E11.9 E78.5 R50.9 R51 R05 R53 R42 R55 D50.9 M79.7 R07.4 R10.1 K29.5 J06.9 J00 K59.0",
    "Tiêu hoá": "K21.9 K29.5 K29.7 K30 K25.9 K57.9 K58.0 K59.9 K76.0 K80.2 K82.8 K35.8 A09 K31.7 K63.9 K51.9 K21.0 K29.1",
    "Tim mạch": "I10 I20.9 I25.9 I48.9 I50.9 I49.9 I47.9 I95.9 R00.2 I11.9 I13.9 I27.9 I31.9 I34.9 I44.7 I26.9 I51.9",
    "Hô hấp": "J06.9 J18.9 J20.9 J44.9 J45.9 J30.4 J31.0 J40 J96.9 J93.9 J81 J84.9 A15.9 A16.2 J34.2 J35.0 J01.9 J04.0",
    "Thần kinh": "G43.9 G40.9 G20 G30.9 G45.9 G47.0 G51.0 G54.3 G56.0 G61.9 G62.9 G90.4 G93.4 I63.9 I61.9 R42 R55 G44.2 G50.0",
    "Cơ xương khớp": "M54.5 M54.4 M54.2 M17.9 M16.9 M15.9 M06.9 M05.9 M79.7 M75.9 M77.9 M65.9 M70.9 M25.5 M13.9 M08.9 M51.2 M79.1",
    "Nội tiết": "E11.9 E10.9 E03.9 E05.9 E66.9 E78.5 E04.9 E06.9 E27.9 E28.9 E22.9 E21.0 D50.9 E55.9 E02 E07.9",
    "Thận tiết niệu": "N18.9 N39.0 N20.0 N23 N25.9 N28.9 N30.0 N40 N43.3 N45.9 N46 N11.9 N13.9 N17.9 N19 N10 N41.9 N00.9 N04.9",
    "Da liễu": "L20.9 L30.9 L23.9 L24.9 L25.9 L27.9 L40.9 L50.9 L60.0 L70.9 L72.0 L73.0 B35.0 B36.9 L02.3 L08.9 L01.0 L03.9",
    "Tai mũi họng": "H66.9 H65.9 H61.9 H81.1 H83.3 H90.3 H91.1 H92.0 J30.4 J31.0 J32.9 J33.9 J35.0 J38.0 J39.9 J34.2 H60.9 J36",
    "Mắt": "H10.9 H25.9 H40.9 H53.9 H54.3 H57.9 H35.9 H20.9 H30.9 H49.9 H50.9 H04.1 H52.0 H33.0 H47.0 H01.0 H11.9",
    "Răng hàm mặt": "K02.9 K04.0 K05.3 K08.8 K10.2 K11.7 K12.0 K13.0 K14.0 K00.9 K01.0 K03.9 K06.9 K07.9 K09.9 K03.0 K05.1",
    "Sản phụ khoa": "N80.9 O80 N91.2 N92.0 N94.6 N95.1 N97.0 N83.9 N84.9 N85.9 N87.9 N89.9 N90.9 O23.9 O24.9 N86 N76.0 N88.9",
    "Nhi": "J06.9 J20.9 A09 K59.9 R50.9 H66.9 J45.9 E86 A08.0 B05.9 B34.9 L20.9 N39.0 Z00.0 J03.9 L22",
    "Ngoại tổng quát": "K35.8 K40.9 K42.9 K43.9 K44.9 K56.6 K60.2 K61.0 K64.9 K65.9 K80.2 K83.9 K86.9 L02.3 K35.0 K46.0",
    "Chấn thương chỉnh hình": "S52.5 S72.1 S82.4 S42.2 S22.9 S32.0 S62.4 M17.9 M16.9 M75.9 M77.9 M66.0 M67.9 M84.0 M84.2 S30.9 S60.9",
    "Truyền nhiễm": "A09 A15.9 A16.2 A91 B01.9 B02.9 B05.9 B15.9 B16.9 B18.9 B19.9 B34.9 B35.0 B37.9 B49 B54 A01.0 A46",
    "Ung bướu": "C18.9 C34.9 C50.9 C53.9 C61 C73 C80.9 C16.9 C22.9 C25.9 C32.9 C45.9 C56 C67.9 C92.0 D05.9 C20 D24",
}


def clean(value) -> str:
    return str(value or "").replace("\u00a0", " ").strip()


def main() -> int:
    if not XLSX.exists():
        print(f"missing workbook: {XLSX}", file=sys.stderr)
        return 1
    wb = load_workbook(XLSX, read_only=True, data_only=True)
    ws = wb["Sheet"]
    rows: dict[str, dict[str, str]] = {}
    for row in ws.iter_rows(min_row=6, max_col=13, values_only=True):
        code = clean(row[1])
        if not code:
            continue
        name = clean(row[2])
        group = clean(row[3])
        if code in rows:
            continue
        rows[code] = {"code": code, "name_vi": name, "nhom_benh": group}
    wb.close()

    ordered: list[dict[str, str]] = []
    seen: set[str] = set()
    missing: list[str] = []
    for dept, codes in CURATED.items():
        for code in codes.split():
            if code in seen:
                continue
            seen.add(code)
            rec = rows.get(code)
            if rec is None or not CODE_RE.match(code) or code.endswith("*"):
                missing.append(f"{dept}:{code}")
                continue
            ordered.append(rec)

    OUT.parent.mkdir(parents=True, exist_ok=True)
    with OUT.open("w", newline="", encoding="utf-8") as fh:
        writer = csv.DictWriter(fh, fieldnames=["code", "name_vi", "nhom_benh"])
        writer.writeheader()
        writer.writerows(ordered)

    print(f"workbook rows with code: {len(rows)}")
    print(f"curated rows written: {len(ordered)} -> {OUT}")
    if missing:
        print(f"MISSING from workbook ({len(missing)}): {', '.join(missing)}")
        return 2
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
