"""Xuất knowledge/hospital_catalog.json từ seed demo của project (không lấy dữ liệu người)."""
import json
import re
from pathlib import Path

SERVICE = Path(__file__).resolve().parents[1]
SOURCES = [SERVICE.parent / "database/migrations/003_v41_priority1_seed.sql",
           SERVICE.parent / "database/seed/demo_2026-12-03.sql"]
TABLES = ("hospitals", "departments", "services", "service_prices")
_VALUE = re.compile(r"'((?:[^']|'')*)'|([^,()\s][^,()]*)")


def rows(sql, table):
    """Đọc các khối INSERT INTO "table" (cột) VALUES (...), mỗi dòng một bản ghi."""
    pattern = rf'INSERT INTO "{table}" \(([^)]*)\) VALUES\s*\n(.*?);\s*$'
    for match in re.finditer(pattern, sql, re.S | re.M):
        columns = [c.strip().strip('"') for c in match.group(1).split(",")]
        for line in match.group(2).splitlines():
            line = line.strip().rstrip(",")
            if not line.startswith("("):
                continue
            values = [m.group(1).replace("''", "'") if m.group(1) is not None else m.group(2).strip()
                      for m in _VALUE.finditer(line[1:-1])]
            yield dict(zip(columns, values))


def main():
    data = {t: [] for t in TABLES}
    for source in SOURCES:
        sql = source.read_text(encoding="utf-8")
        for table in TABLES:
            data[table] += list(rows(sql, table))
    prices = {r["service_id"]: int(float(r["price_amount"])) for r in data["service_prices"]}
    codes = {r["id"]: r["department_code"] for r in data["departments"]}
    hospital = data["hospitals"][0]
    catalog = {
        "note": "Dữ liệu demo của project, không phải bệnh viện thật.",
        "hospital": {"name": hospital["name"], "address": hospital["address"]},
        "departments": [{"code": r["department_code"], "name": r["name"]} for r in data["departments"]],
        "services": [{"code": r["service_code"], "name": r["name"], "type": r["service_type"],
                      "department_code": codes[r["department_id"]], "price_vnd": prices.get(r["id"]),
                      "online_booking": r["allows_online_booking"] == "TRUE"} for r in data["services"]],
    }
    target = SERVICE / "knowledge/hospital_catalog.json"
    target.parent.mkdir(exist_ok=True)
    target.write_bytes(json.dumps(catalog, ensure_ascii=False, indent=1).encode("utf-8"))
    print(len(catalog["departments"]), "khoa,", len(catalog["services"]), "dịch vụ,",
          sum(s["price_vnd"] is not None for s in catalog["services"]), "có giá")


if __name__ == "__main__":
    main()
