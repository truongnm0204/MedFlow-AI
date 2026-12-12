# ADR 0082 — System-admin Hospitals CRUD, Department real facility wiring & dynamic catalog departments

- Status: accepted
- Date: 2026-12-11
- Lane: high-risk

## Context

Three configuration screens contained hardcoded or incomplete catalog wiring (`#963`, `#967`, `#968`):
1. `#963`: `admin-rooms` allowed legacy `OUTPATIENT` / `PROCEDURAL` types in FE forms instead of canonical `EXAMINATION` / `DIAGNOSTIC` / `PHARMACY`, and BE room service did not validate `RoomType` consistently.
2. `#967`: `SYSTEM_ADMIN` had no dedicated CRUD API or management UI for `hospitals`; `DepartmentEditPage` used a hardcoded `DEPARTMENT_FACILITIES` enum (`"MedFlow Cơ sở 1 - Hà Nội"`, `"MedFlow Cơ sở 2 - TP.HCM"`) without sending `hospitalId`; and `SystemAdminDashboardPage` populated its facility filter from mock `SYSTEM_ADMIN_HOSPITAL_OPTIONS`.
3. `#968`: `/services` (`ExaminationServiceCatalogPage`) filtered departments via a static `DEPARTMENTS` array in `ServiceFilterBar`, fell back to `MOCK_EXAMINATION_SERVICES` on deep links, and lacked an inline error retry state when `GET /api/v1/examination-services` failed. Note: `services` static presentation fields (`duration`, `tags`, `standard_steps`) remain out of scope for DB migration here and are tracked separately if needed.

## Decision

1. **Canonical Room Types (`#963`)**:
   - Standardize FE `admin-rooms` creation/edit UI strictly on `EXAMINATION | DIAGNOSTIC | PHARMACY` (mapping legacy `OUTPATIENT -> EXAMINATION` and `PROCEDURAL -> DIAGNOSTIC` on load), while BE `ExaminationRoomService` strictly rejects `OUTPATIENT`/`PROCEDURAL` on create/update (legacy rows in existing data stay readable and FE normalizes them into canonical types when editing).
2. **Hospitals CRUD (`SYSTEM_ADMIN`) & Real `hospitalId` Wiring (`#967`)**:
   - Add `IAdminHospitalService` / `AdminHospitalService` and `AdminHospitalsController` (`/api/v1/admin/hospitals`, alias `/api/v1/system-admin/hospitals`) guarded by `[Authorize(Roles = RoleNames.SystemAdmin)]` plus service-level active `SYSTEM_ADMIN` verification (`RequireSystemAdminAsync`).
   - Enforce unique uppercase `HospitalCode` (`ConflictException` on duplicates), block deactivation when active departments, rooms, staff, or services exist (`ConflictException` + `GET .../dependencies`), and log `HOSPITAL_CREATED`, `HOSPITAL_UPDATED`, `HOSPITAL_DEACTIVATED`, and `HOSPITAL_REACTIVATED` to `AuditLogs`.
   - Build FE `features/admin-hospitals/` under `/system-admin/hospitals*` protected by `<RequireSystemAdmin>`, expose it in `AdminPortalShell` for `SYSTEM_ADMIN`, and wire both `DepartmentEditPage` (`hospitalId` locked for `HOSPITAL_ADMIN`, editable for `SYSTEM_ADMIN`) and `SystemAdminDashboardPage` to real `/hospitals` data.
3. **Dynamic DB Departments & No Mock Fallback on `/services` (`#968`)**:
   - Extend `ServiceSearchResponseDto` with `IReadOnlyList<ServiceDepartmentOptionDto>? Departments = null` derived in `ExaminationServiceCatalogService.SearchAsync` from active `EXAMINATION` services with active `Department` records (before search/filter narrowing so all active service departments remain selectable).
   - Remove `MOCK_EXAMINATION_SERVICES` deep-link fallback and static `DEPARTMENTS` in `ServiceFilterBar`; render an accessible `role="alert"` error banner with `"Thử lại"` on API failure.

## Consequences

- `SYSTEM_ADMIN` can onboard, edit, and safely deactivate/reactivate facilities with full dependency protection and audit logging.
- `DepartmentEditPage`, `SystemAdminDashboardPage`, and `/services` stay synchronized with PostgreSQL data without redeploys or hardcoded facility/department lists.
- Two-layer authorization strictly prevents `HOSPITAL_ADMIN` from accessing `/admin/hospitals` or transferring departments to other facilities.
