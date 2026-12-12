# ADR 0084 — Cross-department slot scheduling governed by doctor service authorization (`#973`)

- Status: accepted
- Date: 2026-12-13
- Lane: normal

## Context

When administrators create or edit examination slots (`ExaminationSlotAdminService`), a hospital may authorize a specialist doctor (e.g., Internal Medicine / Endocrinology) to deliver a clinical consultation service belonging to another department within the same hospital via `doctor_service_authorizations` (implemented for `#971` / `#973`). Blocking slots strictly on `doctor.DepartmentId == service.DepartmentId` would reject authorized cross-department coverage already relied upon by existing scheduling workflows and unit tests (`ExaminationSlotAdminServiceTests.CreateAndGetSlot_ResolvesHospitalNameForFacilityAndServiceSpecialtyFirst`).

## Decision

1. **Authorization is the authoritative clinical boundary (`#973`)**:
   - `ExaminationSlotAdminService` allows scheduling a doctor onto a service across departments within the same hospital **if and only if** an active `DoctorServiceAuthorization` links `(doctor.Id, service.Id)`, the room is an `ACTIVE` `EXAMINATION` room (strictly rejecting `OUTPATIENT` and empty types per ADR-0082), and all referenced entities belong to the same `hospital_id`.
2. **Frontend visual guidance on `/admin/slots/new` and slot edit modal**:
   - Filter available doctors and rooms by `hospitalId` (falling back to `facility` name only when mock payloads omit `hospitalId`).
   - Group/prioritize doctors matching the selected service's department first, and label cross-department doctors (`"Khác khoa — yêu cầu đã cấp quyền dịch vụ"`) so administrators avoid accidental cross-department assignment while keeping authorized coverage possible.

## Consequences

- Cross-department consultation coverage remains supported without loosening authorization checks (`doctor_service_authorizations`).
- Administrators see department alignment clearly in slot creation/editing forms before saving.
- Room type enforcement across `DoctorAdminService` and `ExaminationSlotAdminService` strictly accepts canonical `EXAMINATION` rooms only, paired with SQL migration `064` normalizing legacy `OUTPATIENT` rooms and backfilling `queue_service_points`, and migration `065` completing the cleanup for every remaining legacy shape (`PROCEDURAL`, empty/NULL, case variants, unknown values) using the same mapping as the frontend `normalizeRoomType`. After `065` runs, a slot bound to a former legacy room or a doctor whose default room was legacy is editable in place again without forcing a room change; `065` also realigns drifted `queue_service_points.point_type` for the affected rooms.
