# E2E spec conventions (read before writing any spec)

## Runtime
- Specs run via `run-all.ps1` on `medflow_e2e`, backend `http://localhost:5168` (E2E_API_URL), demo clock enabled, FE `:5173`.
- DB reset + backend restart per scenario. Specs must be self-seeding and independent (serial mode).
- `API_URL` = `process.env.E2E_API_URL`. `DEMO_PASSWORD='Demo@12345'`.
- Login helper: POST `/api/v1/auth/login` `{email,password}` → `{accessToken, user:{id,roles,patientCode,...}}`. Send `Authorization: Bearer <token>`.
- Accounts: reception01@medflow.test, doctor01@medflow.test, pharmacy_staff01@medflow.test, patient01@medflow.test, admin@medflow.test.

## Helpers
- `setDemoClock('2026-12-01T08:30')` from `../fixtures/clock` — pin inside reception hours 07:30-11:30/13:30-16:30.
- `createE2EPool()/closeE2EPool(pool)` from `../fixtures/db` — pg Pool to medflow_e2e. Snake_case columns.
- `markFeePaid(pool,{visitCode})` — marks charges paid WITHOUT SePay (DB write). Use only when a test is NOT about payment. For payment tests use real cash/QR endpoints.
- `markFamilyMemberVerified(pool,{...})` — simulate eKYC verification in DB.

## Rules
- Locators: getByRole/getByLabel/getByText (no invented testids; only use testid that exists in FE).
- Real bug → `test.fail()` + `// BUG:` comment + record in COVERAGE.md. NEVER weaken a test to pass. NEVER edit product code.
- Vietnamese labels only in display assertions (statuses are label-mapped). Use `{exact:true}` where collision.
- Assert via API status codes + DB rows for backend-logic criteria; UI only where the criterion is a UI flow.
- Each spec: `test.describe.configure({mode:'serial'})`, `beforeAll` seeds, `afterAll` closes pool/disposes api.

## SePay / QR payment tests
- The backend e2e runs `ASPNETCORE_ENVIRONMENT=Development`; the tracked appsettings has an EMPTY `SePay:WebhookApiKey`, so both runners (`run-all.ps1`, `run-e2e-isolated.ps1`) set env `SePay__WebhookApiKey` AND `E2E_SEPAY_KEY` to `e2e-sepay-key`. Env overrides config and user-secrets.
- In specs, read the key via `process.env.E2E_SEPAY_KEY` for the webhook `Authorization: Apikey <key>` header. NEVER read the owner's appsettings or user-secrets.
- `vietqr_account` is NOT seeded; specs that generate QR must insert it into `hospital_policies` (policy_type `PAYMENT`, key `vietqr_account`, value `{"bin":"970418","accountNumber":"123456789","accountName":"MEDFLOW TEST"}` — bin exactly 6 digits, accountNumber 6-19 digits).
