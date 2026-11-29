# 0065 — Patient Enrollment: System-Owned CLS Enrollment & eKYC Identity Status

- Ngay: 2026-11-29
- Trang thai: accepted (Part 1 implemented — Issue #863 / PR #883; Part 2 records shipped eKYC — PR #862)
- Lane: high-risk (public API contract + authorization + PHI)
- Supersedes: patient-facing CLS enrollment/selection clauses of `0061-stage-e-clinical-revalidation-queue-enrollment-and-centralized-return.md` Part 2
- Lien quan: `0060-grouped-payment-allocations-selective-cls-and-cross-day-foundations.md`, `0061-stage-e-clinical-revalidation-queue-enrollment-and-centralized-return.md`, `0044-patient-identity-linking.md`, `0045-family-link-verification.md`

> Numbering note: `0062` is already on `develop`; `0063` is used by the open G4 (#889) and G6 (#891) branches; `0064` is used by the open S3b (#886) branch. `0065` is unused on every remote branch as of 2026-11-29. If a parallel branch claims `0065` before merge, renumber this file at merge time.

## Context

Issue #880 asks the in-repo documentation to match shipped behavior. Two independent shipped decisions are recorded here because the same baseline-gap report groups them:

1. **Patient-facing CLS enrollment (S1 — Issue #863).** Baseline `BR-BF02-06` mục I, `BF-02` §3, bảng X removes the patient's ability to choose the CLS service point and the CLS order of service. `0061` Part 2 was written before that change: its payment-intent contract accepted a client-selected `EnrollDiagnosticOrderId`/`EnrollDiagnosticOrderCode` (validated against the paid `VisitCharge` set), and `POST /api/v1/visits/{idOrCode}/queue-enrollments` allowed a patient who owns the visit to enroll a `DIAGNOSTIC` queue and to influence the service point. PR #883 (`e7f37f9`) removed both behaviors. The queue invariants, two-transaction payment/intent model, centralized return coordination and pharmacy queue from `0061` Part 2 remain in force.
2. **Patient identity verification (eKYC — PR #862).** The #880 gap report states baseline VIII.10 still describes face eKYC and "chưa chốt" exceptions while the merged backend is CCCD-only with explicit `UNVERIFIED` reasons. There was no ADR in `docs/decisions` for the shipped eKYC model, so Part 2 records it for baseline/SRS alignment. It does not supersede `0061`.

Owner decision 12a (2026-11-29): align baseline status names with code only when the business meaning is equivalent; where the nature differs, the logic must be corrected. For S1 the shipped logic is authoritative. For eKYC, `CCCD-only` and the six `UNVERIFIED` reasons are the shipped meaning.

## Decision

### Part 1 — System-owned CLS enrollment (Issue #863 / PR #883)

1. **Patient `DIAGNOSTIC` self-enrollment is removed.**
   - `VisitQueueEnrollmentService.AuthorizeDiagnosticEnrollmentActorAsync` accepts only `RECEPTION`, `DIAGNOSTIC_STAFF`, `HOSPITAL_ADMIN` holding `QUEUE_ENROLL`. Ownership of the visit no longer makes a patient a valid CLS enrollment actor.
   - A patient calling `POST /api/v1/visits/{idOrCode}/queue-enrollments` with `Target = DIAGNOSTIC` receives `403` (`"Vai trò hiện tại không được phép lấy số hàng đợi cận lâm sàng."`) and no `queue_entries` row is created.
2. **Staff enrollment is server-pointed.**
   - `CreateVisitQueueEnrollmentRequestDto.ServicePointId` is retained for `PHARMACY` and `RETURN_CONSULTATION`, but is ignored for `DIAGNOSTIC` (including `0`, negative or foreign ids). `DiagnosticOrderId` remains required for a manual staff enrollment.
   - `DiagnosticServicePointResolver.ResolveForExecutionOrThrow(..., requestedSpId: null, ...)` selects the operational and order-compatible CLS point. If none exists, the request fails closed with `409` instead of falling back to an arbitrary active point.
3. **Payment-triggered CLS enrollment no longer accepts a client-selected order.**
   - `GenerateQrPaymentRequestDto` and `CollectCashPaymentRequestDto` drop `EnrollDiagnosticOrderId` and `EnrollDiagnosticOrderCode`. Old JSON fields are ignored by `System.Text.Json` (no `500`); the DTO contract is the breaking change.
   - After the paid `VisitCharge` set is fixed, `PaymentEnrollmentIntentProcessor.ResolveNextAutoEnrollOrderAsync` picks the next order: same `VisitId`, present in the paid charges, `QueueEntryId IS NULL`, status `ORDERED` or `CONFIRMED`, selection `ACCEPTED`, ordered by `Id ASC`.
   - At most one auto CLS intent is created per payment. This is an intentional interim rule until S5a (#869) replaces `Id ASC` with waiting-count routing; the point is still chosen by the server resolver.
   - The two-transaction model is unchanged: Tx 1 commits `Payment = PAID` + `PaymentAllocation = PAID` + `PaymentEnrollmentIntent`, Tx 2 consumes post-commit under the `0061` lock order and verifies `ExpiresAt`, presence date/session, clinical handoff, the single-active-queue guard, order validity, settlement and a compatible point. Ineligible intents end as `SKIPPED_NOT_ELIGIBLE` without rolling back the financial transaction.
   - Idempotency for cash/QR no longer includes the CLS order; it compares method plus charge set, because the order is now server-chosen.
4. **Patient context is read-only for CLS.**
   - `GET /api/v1/visits/{idOrCode}/queue-enrollment-context` still exposes point/status data to the patient, but every `DIAGNOSTIC` item returns `CanEnrollNow = false` with `blockedReasonCode = PATIENT_DIAGNOSTIC_ENROLLMENT_DISABLED` and the message "Hệ thống tự điều phối điểm và thứ tự lấy số cận lâm sàng sau khi thanh toán; bệnh nhân không tự lấy số cận lâm sàng."
   - Patient self-service remains for `PHARMACY` (`AuthorizePharmacyEnrollmentActorAsync` keeps the ownership branch). `RETURN_CONSULTATION` remains Reception-coordinated per `0061` Part 2.
5. **Intent timestamps use hospital-local time.**
   - `payment_enrollment_intents` columns are `timestamp without time zone`; create/cancel/expire/process paths write `HospitalClock` local time (`EnsureHospitalLocal` where a UTC value is converted). This fixes the Npgsql `Kind=Utc` failure on the auto-enrollment path. No migration.

### Part 2 — Shipped patient identity status (PR #862)

1. **One verification engine, CCCD-only.**
   - Verification modes are `SELF_SERVICE` and `RECEPTION_ASSISTED`; purposes are `ACCOUNT_ACTIVATION` and `PATIENT_PROFILE`. `RECEPTION_MANUAL` does not exist: reception operates the same VNPT engine and cannot set `VERIFIED` manually.
   - `VERIFIED` requires a successful finalize with document OCR (front/back via `ocr/id`, or `ocr/id/front`), card liveness, tampering `is_legal`, and OCR matching the declared full name (exact after normalization), date of birth and CCCD number. Face liveness and face compare are optional; when present their verdicts are enforced, a compare must meet the configured probability threshold, and the session binding must be `VALID`; when compare is absent the binding is `NOT_APPLICABLE`, not a rejection.
   - Session states: `INITIATED -> DOCUMENT_FRONT_DONE -> DOCUMENT_BACK_DONE -> FACE_DONE -> FINALIZED`, then terminal `VERIFIED` / `REJECTED` / `EXPIRED` / `CONSUMED`. Face states remain for SDK tracing even when the optional steps are skipped.
2. **Patient identity is separate from account activation.**
   - Migration `032` adds `patients.identity_status` (`VERIFIED` | `UNVERIFIED`, default `UNVERIFIED`), `unverified_reason` and `identity_note`. `VERIFIED` is written only by a successful eKYC finalize (`TryMarkPatientVerifiedAsync`); pre-eKYC rows remain `UNVERIFIED`. `identity_status` is not an authorization grant.
   - `Ekyc:MandatoryRegistration` defaults to `false`; enabling it does not lock or re-verify existing accounts.
3. **UNVERIFIED creation is exception-based and audited.**
   - Allowed reasons: `CHILD`, `FOREIGNER`, `NO_VALID_DOCUMENT`, `CONSENT_DECLINED`, `VNPT_UNAVAILABLE`, `QUOTA_EXHAUSTED`.
   - `ReceptionPatientProfileService` requires a valid reason, runs the dedupe matrix before writing, writes `identity_status = UNVERIFIED` plus the reason, and audits `PATIENT_PROFILE_CREATED_UNVERIFIED`. `CONSENT_DECLINED`, `VNPT_UNAVAILABLE` and `QUOTA_EXHAUSTED` additionally require a declared CCCD so dedupe can run. A duplicate identification is a `409`, never a silent merge.
   - Migration `033` grants the existing `PATIENT_IDENTITY_VERIFY` permission to the seeded `RECEPTION` role; it creates no manual `VERIFIED` path.
4. **Evidence and transport.**
   - VNPT is reached through a backend proxy; `dataSign` is verified server-side for every captured step (RSA-SHA256/PKCS1v15 over `dataBase64` with `PUBLIC_KEY_CA`) and VNPT is not re-queried. Evidence is encrypted with AES-256-GCM; dedupe uses HMAC-SHA256. Original CCCD and face images are not persisted.
   - Audit actions include `EKYC_SESSION_CREATED`, `EKYC_STEP_SUBMITTED`, `EKYC_VERIFIED`, `EKYC_REJECTED`, `EKYC_QUOTA_EXCEEDED`, `CLAIM_EKYC_MATCHED` and `RECEPTION_EKYC_ASSISTED`.
5. **Production gates still open (as stated in PR #862).**
   - Real end-to-end scan with a volunteer CCCD is pending; the VNPT trial token needs renewal; the production RSA key size must be confirmed (trial is 512-bit). These are deployment gates, not changes to the shipped contract.

## Consequences

- **Duoc (Part 1)**: patients can no longer choose a CLS point or order; staff keep `QUEUE_ENROLL` for manual intervention; server routing is deterministic and fail-closed; the paid financial transaction stays independent from queue eligibility.
- **Mat (Part 1)**: clients must stop sending `EnrollDiagnosticOrderId`/`EnrollDiagnosticOrderCode`; `ServicePointId` sent for `DIAGNOSTIC` is silently ignored (backward-compatible but surprising); manual CLS enrollment remains necessary when no eligible order is auto-picked.
- **Duoc (Part 2)**: baseline VIII.10 can state CCCD-only plus the six `UNVERIFIED` reasons; `VERIFIED` has a single write path; identity verification is decoupled from account activation and dedupe precedes every exception profile.
- **Mat (Part 2)**: reception cannot mark a patient `VERIFIED` even with a physical document; exceptions always create an `UNVERIFIED` profile and require a reason.
- **Rui ro con lai**: auto-pick by `Id ASC` is interim until S5a (#869) and does not minimize waiting time; the single-active-queue guard and presence/session checks still skip intents after payment. eKYC production readiness depends on the volunteer e2e, VNPT token renewal and the production RSA key check above.
