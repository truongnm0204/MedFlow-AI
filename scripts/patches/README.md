# Scenario G live patch (queue-hold, migration 068)

Isolated queue-hold demo at **DOC-006** (doctor 6, BS Huỳnh Phương Nhi,
`doctor.v2.doc-006@benhvien-medflow.vn`), room 15, exam service point **103**.

- `patch_live_scenario_g.sql` — idempotent INSERT/UPDATE of patients PAT-2006 (G),
  PAT-2007 (H1), PAT-2008 (H2), their visits / queue entries / orders / results /
  charges / payments, plus the evening examination_slot for doctor 6 (17:00-21:00).
  Never touches scenario A-F rows or other rooms' queues. Safe to run twice.
- `apply_patch_g.py` — runner. Reads the live demo clock (`GET /api/v1/system/clock`),
  computes hospital wall-clock demo-now (UTC+7) and substitutes
  `hold_expires_at = demo-now + 40 minutes` (PM update 2026-12-20: pre-staged starting
  point uses +40, NOT the spec default +15) before piping the SQL into psql.

Run:
```
python scripts/patches/apply_patch_g.py
```

Queue layout at point 103 after patching (22/12):

| queue_number | ticket | type                | status  | presence    | hold_expires_at |
|--------------|--------|---------------------|---------|-------------|-----------------|
| 1            | E001   | EXAMINATION         | COMPLETED (morning chain) | — | — |
| 2            | R002   | RETURN_CONSULTATION | WAITING | NOT_ARRIVED | demo-now+40min  |
| 3            | E003   | EXAMINATION         | WAITING | PRESENT     | — |
| 4            | E004   | EXAMINATION         | WAITING | PRESENT     | — |

Ordering proof (mirrors `ExaminationQueueOrderingEngine`):
- While G is NOT_ARRIVED inside the grace window, he is ineligible but NOT swept
  (hold active) — H1/H2 serve first, G keeps queue_number 2.
- Once G confirms presence within the grace window, RETURN_CONSULTATION fast-tracks
  him to serving #1 ahead of walk-ins H1/H2 (tier 1 vs tier 4).

The same construction is mirrored in `scripts/build_demo_2212_seed.py` (section 14)
so a future reseed includes it; there the static `hold_expires_at` is 21:55 with the
rationale documented inline.
