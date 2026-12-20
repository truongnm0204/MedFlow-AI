#!/usr/bin/env python3
"""Apply patch_live_scenario_g.sql with hold_expires_at anchored to the live demo clock.

The dev clock was PUT to 2026-12-22T14:50 and advances in real time; the SQL patch
itself is timestamp-agnostic. This runner reads the API system clock, computes the
hospital wall-clock demo-now (UTC+7), substitutes hold_expires_at = demo-now + 40 min
(PM update: pre-staged starting point), and pipes the SQL into psql. Idempotent.
"""
import json
import subprocess
import urllib.request
from datetime import datetime, timedelta
from pathlib import Path

def demo_now() -> datetime:
    data = json.loads(urllib.request.urlopen("http://localhost:5380/api/v1/system/clock", timeout=5).read())
    now_utc = datetime.fromisoformat(data["nowUtc"].replace("Z", "+00:00"))
    return (now_utc + timedelta(hours=7)).replace(tzinfo=None)

now = demo_now()
hold = now + timedelta(minutes=40)
print(f"[patch-g] demo-now = {now:%Y-%m-%d %H:%M:%S}  hold_expires_at = {hold:%Y-%m-%d %H:%M:%S}")

sql = Path(__file__).with_name("patch_live_scenario_g.sql").read_text(encoding="utf-8")
sql = sql.replace("(SELECT now_local FROM _g_clock) + interval '40 minutes'",
                  f"'{hold:%Y-%m-%d %H:%M:%S}'::timestamp")
res = subprocess.run(
    ["docker", "exec", "-i", "medflow-postgres", "psql", "-U", "postgres",
     "-d", "medflow_demo_2212", "-X", "-v", "ON_ERROR_STOP=1", "-f", "-"],
    input=sql.encode("utf-8"), capture_output=True)
print(res.stdout.decode("utf-8", "replace"))
if res.returncode != 0:
    print("STDERR:", res.stderr.decode("utf-8", "replace"))
    raise SystemExit(1)
