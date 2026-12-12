# ADR 0083 — Family-link verification queue, pending profile transparency & adult child semantics
- Status: accepted
- Date: 2026-12-11
- Lane: high-risk

## Context

Batch `#960–#966` fixed five related gaps in family member linking and reception verification workflows:
1. `#960`: Verified family links (including legacy rows where `identity_verified` / `verified_at` are set without mirroring `patient_family_links.cccd_verified`) masked or omitted verified CCCD state in `/api/v1/patients/me/family-members` and the detail UI.
2. `#961`: `PENDING` / `NEEDS_REVIEW` family link requests could not be cancelled or deleted by the family owner in the UI, and `RemoveFamilyMemberAsync` did not consistently locate `MemberCreatedByOwner` links.
3. `#965`: Owner-created `PENDING` profiles hid owner-supplied contact details (`Phone`, `Email`, `Address`, emergency contacts), `AddFamilyMemberModal` forced uppercase CSS rendering on names instead of normalizing whitespace, and `FamilyMemberContactCard` fell back to hardcoded placeholder strings (`"Nguyễn Văn An"`, `"Chủ tài khoản chính"`).
4. `#966`: Adult `CHILD` dependents (`age >= 18`) still received pediatric `SubStatus` (`"Hồ sơ nhi khoa ngoại trú"`), guardian labels, and pediatric escort `ClinicalNotes`.
5. `#962`: `RECEPTION` staff had no dedicated verification queue or rejection workflow for `PENDING` family-link requests, and `ReceptionSidebar` / workbench navigation conflated `check-in`, `patients`, and `appointments` (`#964`).

## Decision

1. **`FamilyProfileService` & FE Family UX (`#960`, `#961`, `#965`, `#966`)**:
   - Compute verified identity status via `IdentificationNumber.HasVerifiedIdentity(member)` so both direct and `LEGACY` verified links return `IsIdentityVerified = true` and masked `"****** (Đã xác thực CCCD)"`, while keeping `PENDING`/`NEEDS_REVIEW` redacted (`"****** (Đang chờ xác minh)"`).
   - Preserve owner-supplied contact fields when `MemberCreatedByOwner && (PENDING || NEEDS_REVIEW)`; collapse consecutive whitespace in names on BE and remove `uppercase` CSS + hardcoded fallback names on FE.
   - Guard pediatric `SubStatus`, `Guardian`, and `ClinicalNotes` strictly behind `age < 18` (`child.DateOfBirth`).
   - Enable `"Hủy yêu cầu liên kết"` on `PENDING`/`NEEDS_REVIEW` cards and detail actions backed by `DELETE /api/v1/patients/me/family-members/{id}`.
2. **Reception Family-Link Verification Queue & Reject (`#962`, `#964`)**:
   - Add `GET /api/v1/reception/patient-identity-claims/family-links` (returning `PENDING` links with masked CCCD only — zero plaintext or SHA-256 hash) and `POST /api/v1/reception/patient-identity-claims/family-links/{linkId}/reject` (validating 5–500 char reason, transitioning to `REJECTED`, persisting the reason on `patient_family_links.rejection_reason` without revoking the link, and writing `PATIENT_FAMILY_LINK_REJECTED` audit logs).
   - Enforce two-layer authorization (`[Authorize(Roles = RoleNames.Reception)]` + service-level active user/hospital checks) with strict hospital affiliation scoping: a receptionist can list, verify, or reject a family link only when their hospital appears in the affiliation set of the owner or member (visits + appointments across slot service/room/doctor). An empty affiliation set (typical for patients self-registering online before any hospital contact) means no receptionist sees or acts on the link — only `SYSTEM_ADMIN` (permission `PATIENT_IDENTITY_VERIFY` or admin perms) can process it. Deliberate trade-off: a first-visit link can only be verified once the owner or member has at least one visit/appointment at that hospital, which creates hospital affiliation on the spot and unblocks the queue — accepted to prevent cross-facility PII access, at the cost of not verifying family links ahead of the very first visit.
   - Owner-editable pending profiles: owners may update contact fields (`Phone`, `Email`, `Address`, emergency contacts) of owner-created `PENDING`/`NEEDS_REVIEW` profiles whose member has no linked account; core identity fields (name, gender, birth date, blood type) stay staff-gated, and non-owner-created links keep full anti-enumeration redaction.
   - Rejected links stay visible to the owner: `REJECTED` links are not revoked, appear on the family page with `RelationshipStatus = "REJECTED"` + `Permissions.RejectionReason`, grant no permissions (no booking, no PHI), can be removed (which revokes and clears the reason) or resubmitted (returns to `PENDING` with the reason cleared).
   - Wire `'Liên kết người thân'` tab in `ReceptionIdentityClaimPage` and restore distinct routes in `ReceptionSidebar` (`/reception/dashboard`, `/reception/patients`, `/reception/appointments`).

## Consequences

- Patients can cancel pending family requests, inspect accurate contact details, and no longer see pediatric labels on adult children.
- Reception staff can process or reject pending family links with a full audit trail and distinct sidebar navigation without exposing sensitive CCCD hashes.
- Migration `063_family_link_rejection_reason.sql` adds `patient_family_links.rejection_reason` (varchar 500, nullable); all other behavior reuses existing `patient_family_links` and `audit_logs` columns.
