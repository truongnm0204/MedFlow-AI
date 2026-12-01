# MedFlowAI E2E (Playwright, TypeScript)

Local-only E2E suite for the outpatient care journey (DEMO-01..10, DEMO-12). Static survey and first spec
draft were prepared pre-merge; **nothing here is wired into CI**.

- Survey: [`SURVEY.md`](./SURVEY.md)
- Tests: `tests/*.spec.ts`
- Helpers: `fixtures/db.ts` (PostgreSQL), `fixtures/clock.ts` (demo clock — contract from PR #911)

Dependencies install with `npm install` (§7). The demo-clock PR (#911, develop `889c0fb`) is merged:
`GET /api/v1/system/clock`, `PUT /api/v1/dev/clock`, `database/scripts/set-demo-clock.ps1` exist.

---

## 1. Prerequisites

| Requirement | Notes |
|---|---|
| Node.js ≥ 20 | repo uses Node 24 |
| Docker Desktop + `medflow-postgres` container | `docker compose up -d postgres` |
| .NET SDK 10 | backend |
| Playwright browsers | `npx playwright install chromium` |

Playwright **does not start** the app: there is no `webServer` block in `playwright.config.ts`.
Start the backend and frontend yourself.

---

## 2. Build the isolated E2E database

Use the dedicated DB name `medflow_e2e`. Never `medflow_db`/`medflow_dev`.

```powershell
pwsh database/scripts/reset-dev-db.ps1 -Database medflow_e2e
```

- Script applies `database/migrations/002..046` into a template and clones it.
- It drops/recreates the target DB. Re-run before a full suite run; migrations `006`/`009` seed
  examination slots relative to the **database build date**, so stale DBs have no usable slots.
- Seeded accounts: `patient01@medflow.test`, `doctor01@medflow.test`,
  `reception01@medflow.test`, `diagnostic_staff01@medflow.test`,
  `pharmacy_staff01@medflow.test`, ... — password `Demo@12345` (see `SURVEY.md` §1.2).

---

## 3. Start the backend against `medflow_e2e`

The Vite dev server proxies `/api` and `/hubs` to `http://localhost:5168` by default.

```powershell
$env:ASPNETCORE_ENVIRONMENT = "Development"
$env:ConnectionStrings__DefaultConnection = "Host=localhost;Port=5433;Database=medflow_e2e;Username=postgres;Password=medflow_dev"
$env:DemoClock__Enabled = "true"
$env:DemoClock__StartAt = "2026-12-01T08:30"   # optional VN-local anchor; omit to start at real time
dotnet run --project medflow-ai-backend/src/MedFlow.API --no-launch-profile --urls http://localhost:5168
```

Verified bring-up: `GET http://localhost:5168/api/v1/system/clock` returns `isDemo: true`, and
login `patient01@medflow.test` / `Demo@12345` returns a JWT. `DemoClock__Enabled=true` is required
for `PUT /api/v1/dev/clock` to work (else it 404s); Development + loopback implied.

The full suite issues many logins/booking writes from one IP and would hit the `auth-login`
limiter (default 10/min) with HTTP 429. For E2E runs, lift it on the backend (env overrides,
no code change):

```powershell
$env:RateLimiting__LoginPermitLimit = "100000"
$env:RateLimiting__RefreshPermitLimit = "100000"
$env:RateLimiting__AppointmentWritePermitLimit = "100000"
$env:RateLimiting__PaymentQrGeneratePermitLimit = "100000"
$env:RateLimiting__OtpVerifyPermitLimit = "100000"
$env:RateLimiting__OtpResendPermitLimit = "100000"
```

`run-all.ps1` (§7) sets these and restarts the backend per scenario for you.

> Do not reuse a backend pointed at `medflow_dev`; tests reason about seeded IDs and can create visits.

---

## 4. Start the frontend

```powershell
cd medflow-ai-frontend
npm run dev
```

Default URL: `http://localhost:5173`. Override only through `E2E_BASE_URL` (suite) and
`VITE_API_PROXY_TARGET` (Vite), keeping them consistent.

---

## 5. Environment variables

| Variable | Default | Used by |
|---|---|---|
| `E2E_BASE_URL` | `http://localhost:5173` | Playwright `use.baseURL` |
| `E2E_API_URL` | `http://localhost:5168` | API login in tests, demo clock |
| `E2E_DB_NAME` | `medflow_e2e` | `fixtures/db.ts` — **must end in `_e2e`**, otherwise it refuses to connect |
| `E2E_DB_HOST` | `localhost` | `fixtures/db.ts` |
| `E2E_DB_PORT` | `5433` | `fixtures/db.ts` |
| `E2E_DB_USER` | `postgres` | `fixtures/db.ts` |
| `E2E_DB_PASSWORD` | `medflow_dev` | `fixtures/db.ts` |
| `E2E_DEMO_CLOCK_ISO` | unset | DEMO-01 spec calls `setDemoClock` only when set |

Payment is **never** exercised through SePay/VietQR. Tests call `markFeePaid()` from
`fixtures/db.ts`, which writes a grouped `ALLOCATED` payment + PAID allocations directly into
`medflow_e2e`.

---

## 6. Demo clock (PR #911 merged)

Business time is offset server-side — only the business `TimeProvider` moves; auth, refresh/session,
OTP and audit stay on real time. Enable on the backend with `DemoClock__Enabled=true` (§3). Between
tests move it forward:

```
PUT  /api/v1/dev/clock   { "at": "2026-12-01T15:00" }   # VN-local yyyy-MM-ddTHH:mm -> moved
PUT  /api/v1/dev/clock   { "reset": true }              # back to real time
GET  /api/v1/system/clock                               # { nowUtc, offsetSeconds, isDemo }
```

`fixtures/clock.ts` exposes `setDemoClock(at)`, `resetDemoClock()`, `getSystemClock()`. Only move
time **forward** (see `medflow-ai-backend/docs/demo-clock.md`); to rewind, reset the DB instead.
Multi-day scenarios (DEMO-05) advance the clock to the next day. The endpoint returns 404 unless the
backend is Development + `DemoClock:Enabled=true` + loopback — `clock.ts` reports that clearly.

---

## 7. Run

```powershell
cd e2e
npm install
npx playwright install chromium
```

### All scenarios (recommended): `run-all.ps1`

```powershell
pwsh e2e/run-all.ps1          # or: .\run-all.ps1 from e2e/
pwsh e2e/run-all.ps1 -Scenarios DEMO-08,DEMO-10
```

`-Scenarios DEMO-0X` resolves `tests/DEMO-0X.spec.ts` (all scenarios use that exact name; a
`DEMO-0X-<slug>.spec.ts` fallback exists if a variant is present).

When several workers share this machine, give each run its own backend port, database and Vite
instance (the default `:5168` + `medflow_e2e` pair is single-tenant):

```powershell
$env:VITE_API_PROXY_TARGET = 'http://localhost:5199'; cd medflow-ai-frontend; npm run dev -- --port 5174
pwsh e2e/run-all.ps1 -Database medflow_iso_e2e -Port 5199 -UiUrl http://localhost:5174 -Scenarios DEMO-08,DEMO-10
```

The runner also starts a per-port copy of the backend apphost (`MedFlow.API-e2e-<port>.exe`), so a
worker cleaning up stale `MedFlow.API.exe` processes cannot kill a run mid-spec.

The specs share the **single seeded demo dataset** (`PAT-0001`, `doctor01`, room `RM-001`) and the
demo clock is forward-only, so running them in one Playwright process collides (patient already has
a same-day appointment; `RM-001` full 3/2). `run-all.ps1` therefore runs each `DEMO-0X.spec.ts`
**one at a time**, resetting `medflow_e2e` and restarting the backend (clock back to
`DemoClock__StartAt`, rate limits lifted) between scenarios. It prints a per-scenario exit code and
a summary, and exits non-zero if any scenario fails. Requires the Vite dev server on `:5173`.

### One scenario / ad-hoc

```powershell
npm test                                  # headless, one worker (whole folder, one shared DB)
npx playwright test tests/DEMO-04.spec.ts # single scenario on the current DB
```

A single spec assumes a freshly reset DB (§2) and a backend with lifted rate limits (§3).

DEMO-02 books its own appointments through the API one day ahead of the current demo day, advances
the demo clock to that day, and pays the exam fee with `markFeePaid()`. It cancels only its own
previous `E2E DEMO-02` rows, so it is rerunnable on the same demo day without a DB reset.

### Demo flow map (L1–L9 → spec)

| Flow | Nội dung | Spec / test |
|---|---|---|
| L1 | Cấu hình chính sách (booking lead, grace, safe backfill), phân quyền | `tests/DEMO-08.spec.ts` |
| L2 | eKYC | **Không test trong E2E** — owner chốt auto-done, không gọi VNPT |
| L3 | Người thân bằng CCCD (chờ xác minh, che PII, xác minh DB, 403/404 chéo) | `tests/DEMO-12-family.spec.ts` |
| L4 | Khám đủ 8 bước + administrative check-out (+ edge chặn khi nợ / chưa finalize) | `tests/DEMO-09-full-journey.spec.ts` |
| L5 | Đến sớm → Safe Backfill | `tests/DEMO-02.spec.ts` |
| L6 | CLS vắt qua ngày + quét QR phiếu RS ngày 2 ("Bệnh nhân đã đến") | `tests/DEMO-05.spec.ts` |
| L7 | Đến muộn → Late Recovery | `tests/DEMO-03.spec.ts` |
| L8 | Walk-in (kể cả ngoài giờ → 409) | `tests/DEMO-07.spec.ts` |
| L9 | Quét QR (AP-/VS-/RS-/DO-, `/s/:code`, mã sai/hết hạn, phân quyền) | `tests/DEMO-10.spec.ts` |

Khác: `tests/DEMO-01.spec.ts` (đặt lịch online), `tests/DEMO-04.spec.ts` (khám → nhiều CLS → quay lại BS), `tests/DEMO-06.spec.ts` (kê đơn → thanh toán → cấp thuốc).

Ngoài 9 luồng demo, `tests/ADMIN-pagesize.spec.ts` là smoke cho `hospital_admin`: các trang catalog lớn
(`/admin/slots`, `/admin/rooms`, `/admin/pricing`, `/admin/staff`) phải tải bằng `pageSize=100`
(qua `fetchAllPages`) và không hiện lỗi phân trang. Đọc-only, chạy được trên `medflow_e2e`.

Toàn bộ suite xanh — không còn `test.fail()` nào; các bug đã tìm ra (modal tràn viewport, Safe Backfill
bỏ qua `canSafeBackfill=false`, reception quét AP- check-in 403) đều đã sửa và có regression test.

---

## 8. Report

```powershell
npm run report           # playwright show-report
```

Artifacts: `playwright-report/` (HTML) and `test-results/` (traces, screenshots, video on failure).
Both are gitignored.

---

## 9. Rules of this suite

- **No CI integration.** Local runs only.
- **One worker, one scenario at a time.** Full runs use `run-all.ps1`: each spec gets a freshly
  reset `medflow_e2e` and a restarted backend because they share the seeded dataset (`PAT-0001`,
  `doctor01`, `RM-001`) and the demo clock is forward-only. E2E backends lift the `auth-login`
  (10/min) and write limiters via `RateLimiting__*` env (§3).
- **`medflow_e2e` only.** `fixtures/db.ts` rejects any DB name not ending in `_e2e`.
- **No fake UI state.** Payment = DB write + reload; never mutate the page with scripts.
- **No invented selectors.** Missing `data-testid`s are listed in `SURVEY.md` §6 as action items.
- Reset the DB before a full journey run to restore deterministic slots/stock.
