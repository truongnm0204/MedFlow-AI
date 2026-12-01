#!/usr/bin/env python3
"""Build the demo formulary CSV from the public DAV (Cục Quản lý Dược) endpoints.

Input : database/seed/drug_targets.csv
Output: database/seed/drugs_curated.csv

The SQL seed never calls the network: this committed CSV is the source of truth. Raw API
responses are cached under database/seed/raw/dav/ (gitignored) so a failed run can resume.
"""
from __future__ import annotations

import csv
import json
import re
import sys
import time
import unicodedata
from datetime import datetime, timezone
from pathlib import Path

import requests

ROOT = Path(__file__).resolve().parents[1]
TARGETS = ROOT / "database" / "seed" / "drug_targets.csv"
OUT = ROOT / "database" / "seed" / "drugs_curated.csv"
CACHE = ROOT / "database" / "seed" / "raw" / "dav"

REG_URL = "https://dichvucong.dav.gov.vn/api/services/app/soDangKy/GetAllPublicServerPaging"
PRICE_URL = "https://dichvucong.dav.gov.vn/api/services/app/quanLyGiaThuoc/GetListCongBoPublicPaging"
SOURCE_URL = "https://dichvucong.dav.gov.vn/congbothuoc/index/"
PRICE_SOURCE_URL = "https://dichvucong.dav.gov.vn/congbogiathuoc/index/"
SESSION = requests.Session()
SESSION.headers.update({"User-Agent": "MedFlow demo seed builder", "Content-Type": "application/json"})

# Rough private-hospital unit prices for targets DAV does not price per unit (VND).
FALLBACK_PRICE = {
    "insulin glargin": 240000, "salbutamol": 95000, "budesonid": 120000,
    "tiotropium": 320000, "enoxaparin": 85000, "magnesi sulfat": 12000,
    "benzathin penicillin": 28000, "acid zoledronic": 420000, "ceftriaxon": 38000,
    "ors": 4500, "kem": 1200, "levothyroxin": 850, "amoxicillin": 2200,
    "paracetamol": 900, "omeprazol": 1800, "metformin": 900, "amlodipin": 1500,
}


def norm(value: str) -> str:
    s = unicodedata.normalize("NFD", str(value or ""))
    s = "".join(c for c in s if unicodedata.category(c) != "Mn")
    s = s.replace("đ", "d").replace("Đ", "D").lower()
    return re.sub(r"[^a-z0-9]", "", s)


def strength_norm(value: str) -> str:
    s = str(value or "").lower().replace(",", ".").replace(" ", "")
    return re.sub(r"[^0-9a-z./]", "", s)


def tokens(value: str) -> list[str]:
    s = unicodedata.normalize("NFD", str(value or ""))
    s = "".join(c for c in s if unicodedata.category(c) != "Mn").replace("đ", "d")
    return [t for t in re.split(r"[^A-Za-z]+", s.lower()) if len(t) >= 4]


def cached_post(url: str, body: dict, key: str) -> dict:
    CACHE.mkdir(parents=True, exist_ok=True)
    path = CACHE / f"{key}.json"
    if path.exists():
        try:
            return json.loads(path.read_text(encoding="utf-8"))
        except Exception:
            pass
    last = None
    for attempt in range(2):
        try:
            time.sleep(0.4)
            r = SESSION.post(url, json=body, timeout=20)
            r.raise_for_status()
            data = r.json()
            path.write_text(json.dumps(data, ensure_ascii=False), encoding="utf-8")
            return data
        except Exception as exc:  # noqa: BLE001 - DAV is flaky; retry then fall back
            last = exc
            time.sleep(1.2 * (attempt + 1))
    raise RuntimeError(f"DAV request failed for {key}: {last}")


def search_regs(ingredient: str) -> list[dict]:
    body = {
        "filterText": ingredient,
        "SoDangKyThuoc": {
            "tenThuoc": None, "hoatChatChinh": ingredient, "soDangKy": None, "dongGoi": None,
            "hamLuong": None, "soQuyetDinh": None, "tenCongTyDangKy": None,
            "tenCongTySanXuat": None, "soDangKyCu": None,
        },
        "KichHoat": True, "skipCount": 0, "maxResultCount": 100, "sorting": None,
    }
    data = cached_post(REG_URL, body, "reg_" + norm(ingredient))
    return ((data.get("result") or {}).get("items") or [])


def search_prices(ingredient: str) -> list[dict]:
    body = {
        "filterText": ingredient,
        "CongBoGiaThuoc": {"TenThuoc": ingredient},
        "skipCount": 0, "maxResultCount": 200, "sorting": None,
    }
    data = cached_post(PRICE_URL, body, "price_" + norm(ingredient))
    return ((data.get("result") or {}).get("items") or [])


def ingredient_matches(target: str, actual: str) -> bool:
    text = unicodedata.normalize("NFD", str(actual or ""))
    text = "".join(c for c in text if unicodedata.category(c) != "Mn").replace("đ", "d").lower()
    words = [w for w in re.split(r"[^a-z]+", text) if w]
    if not words:
        return False
    for token in tokens(target):
        if not any(w == token or (len(token) >= 5 and w.startswith(token)) for w in words):
            return False
    return True


def pick_product(target: dict) -> dict | None:
    strength = strength_norm(target["strength"])
    form = norm(target["dosage_form"])
    candidates = []
    for item in search_regs(target["ingredient"]):
        base = item.get("thongTinThuocCoBan") or {}
        if item.get("isHetHan") or item.get("isActive") is False:
            continue
        if (item.get("trangThai") or "").lower() in ("da rut so dang ky", "đã rút số đăng ký"):
            continue
        actual_ing = base.get("hoatChatChinh") or item.get("tenHoatChatChinh") or ""
        if not ingredient_matches(target["ingredient"], actual_ing):
            continue
        actual_strength = strength_norm(base.get("hamLuong"))
        strength_ok = bool(strength) and strength in actual_strength
        form_ok = bool(form) and form in norm(base.get("dangBaoChe"))
        if not strength_ok:
            continue
        manufacturer = (item.get("congTySanXuat") or {})
        country = norm(manufacturer.get("nuocSanXuat"))
        expiry = ((item.get("thongTinDangKyThuoc") or {}).get("ngayHetHanSoDangKy") or "")[:10]
        score = 0
        if "vietnam" in country:
            score += 100
        if form_ok:
            score += 20
        if expiry and expiry > "2026-12-03":
            score += 10
        if item.get("soDangKy"):
            score += 5
        candidates.append((score, expiry, item))
    if not candidates:
        return None
    candidates.sort(key=lambda c: (-c[0], c[1] or "9999", str(c[2].get("soDangKy") or "")))
    return candidates[0][2]


def pack_count(text: str) -> int:
    m = re.search(r"(\d+)\s*(?:v[ỉi]|viên|ống|tuýp|chai|lọ|gói|bình)\s*[x×]\s*(\d+)", str(text or ""), re.I)
    if m:
        return int(m.group(1)) * int(m.group(2))
    m = re.search(r"(?:hộp|hop)\s*(\d+)\s*(?:v[ỉi]|viên|ống|tuýp|chai|lọ|gói|bình)", str(text or ""), re.I)
    if m:
        return int(m.group(1))
    return 0


def price_for(target: dict, product: dict) -> tuple[int, str, str]:
    so_dang_ky = str(product.get("soDangKy") or "")
    best = None
    try:
        prices = search_prices(target["ingredient"])
    except Exception as exc:  # noqa: BLE001 - a missing price must not lose the registration
        print(f"[warn] price lookup failed for {target['ingredient']}: {exc}")
        prices = []
    for item in prices:
        if item.get("isHieuLuc") is False:
            continue
        if so_dang_ky and str(item.get("soDangKy") or "") == so_dang_ky:
            best = item
            break
        if not best and ingredient_matches(target["ingredient"], item.get("hoatChat") or ""):
            if strength_norm(target["strength"]) in strength_norm(item.get("hamLuong")):
                best = item
    if best:
        raw = best.get("giaBanBuon") or best.get("giaBanLe") or best.get("giaBanBuonDuKien")
        unit = (best.get("donViTinh") or "").strip().lower()
        if raw:
            value = float(raw)
            if unit in ("hộp", "hop", "thùng", "thung"):
                count = pack_count(best.get("quyCachDongGoi"))
                if count:
                    value = value / count
            if unit in ("ml",) and value < 50:
                value = value * 100
            marked = value * 1.15
            if marked < 500:
                marked = 500
            return int(round(marked / 100.0) * 100), so_dang_ky, PRICE_SOURCE_URL
    key = norm(target["ingredient"])
    for k, v in FALLBACK_PRICE.items():
        if norm(k) in key or key in norm(k):
            return int(round(v / 100.0) * 100), so_dang_ky, PRICE_SOURCE_URL + " (no unit price; curated)"
    return 2000, so_dang_ky, PRICE_SOURCE_URL + " (no unit price; curated)"


def main() -> int:
    if not TARGETS.exists():
        print(f"missing targets: {TARGETS}", file=sys.stderr)
        return 1
    targets = list(csv.DictReader(TARGETS.open(encoding="utf-8")))
    rows = []
    fallbacks = []
    for idx, target in enumerate(targets, start=101):
        product = None
        try:
            product = pick_product(target)
        except Exception as exc:  # noqa: BLE001
            print(f"[warn] registration lookup failed for {target['ingredient']}: {exc}")
        if product:
            base = product.get("thongTinThuocCoBan") or {}
            manufacturer = product.get("congTySanXuat") or {}
            price, so_dang_ky, price_note = price_for(target, product)
            row = {
                "medicine_code": f"MED-{idx}",
                "name": f"{target['ingredient']} {target['strength']}",
                "active_ingredient": (base.get("hoatChatChinh") or target["ingredient"]).strip()[:200],
                "strength": (base.get("hamLuong") or target["strength"]).strip()[:80],
                "dosage_form": (base.get("dangBaoChe") or target["dosage_form"]).strip()[:80],
                "dispensing_unit": (base.get("donViTinh") or target["unit"]).strip()[:40],
                "content_quantity": "1",
                "content_unit": target["unit"].lower(),
                "price_amount": str(price),
                "registration_number": str(product.get("soDangKy") or ""),
                "manufacturer": (manufacturer.get("tenCongTySanXuat") or "").strip()[:200],
                "source_url": SOURCE_URL,
                "price_source_url": price_note,
                "source_note": f"DAV {product.get('soDangKy')}; {target['ingredient']} {target['strength']}",
                "extracted_at": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
                "department": target["department"],
            }
        else:
            fallbacks.append(target["ingredient"])
            price = FALLBACK_PRICE.get(norm(target["ingredient"]), 2000)
            row = {
                "medicine_code": f"MED-{idx}",
                "name": f"{target['ingredient']} {target['strength']}",
                "active_ingredient": target["ingredient"],
                "strength": target["strength"],
                "dosage_form": target["dosage_form"],
                "dispensing_unit": target["unit"],
                "content_quantity": "1",
                "content_unit": target["unit"].lower(),
                "price_amount": str(int(round(price / 100.0) * 100)),
                "registration_number": "",
                "manufacturer": "",
                "source_url": SOURCE_URL,
                "price_source_url": PRICE_SOURCE_URL,
                "source_note": "curated fallback",
                "extracted_at": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
                "department": target["department"],
            }
        rows.append(row)

    # The demo uses a 100-SKU formulary (ids MED-101..MED-200). Pick round-robin across
    # departments so every department is represented, then renumber deterministically.
    by_department: dict[str, list[dict]] = {}
    for row in rows:
        by_department.setdefault(row["department"], []).append(row)
    selected: list[dict] = []
    while len(selected) < 100 and any(by_department.values()):
        for key in list(by_department):
            if by_department[key] and len(selected) < 100:
                selected.append(by_department[key].pop(0))
    for i, row in enumerate(selected, start=101):
        row["medicine_code"] = f"MED-{i}"
    rows = selected

    OUT.parent.mkdir(parents=True, exist_ok=True)
    with OUT.open("w", newline="", encoding="utf-8") as fh:
        writer = csv.DictWriter(fh, fieldnames=list(rows[0].keys()))
        writer.writeheader()
        writer.writerows(rows)
    selected_fallbacks = [r for r in rows if r["source_note"] == "curated fallback"]
    print(f"targets={len(targets)} written={len(rows)} fallbacks={len(selected_fallbacks)} ({len(selected_fallbacks)*100.0/len(rows):.1f}%)")
    if selected_fallbacks:
        print("fallback ingredients: " + ", ".join(r["name"] for r in selected_fallbacks))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
