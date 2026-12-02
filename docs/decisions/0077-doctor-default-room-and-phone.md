# ADR-0077: Doctor Default Room & Work Phone Persistence (#954 / #958)

- **Date**: 2026-12-02
- **Status**: Accepted
- **Scope**: `database/migrations/062_doctor_default_room_and_phone.sql`, `MedFlow.Domain`, `MedFlow.Application`, `MedFlow.Infrastructure`, `MedFlow.API`, `medflow-ai-frontend/src/features/admin-doctors/`

## Context

`doctors` table in PostgreSQL (`v4.1` through `061`) had no `default_room_id` or `work_phone` column, while Admin Doctor Create/Edit UI displayed mandatory default-room and work-phone inputs and populated departments/rooms from hardcoded mock arrays (`DEPARTMENTS`, `PK-102`/`PK-101`/`PK-108`).

## Decision

1. **Schema addition (`062_doctor_default_room_and_phone.sql`)**:
   - Add nullable `default_room_id bigint` (FK to `public.hospital_rooms(id) ON DELETE SET NULL`, indexed by `ix_doctors_default_room_id`) and nullable `work_phone character varying(30)` on `public.doctors`.
   - Keep CLR navigation off `Doctor` (only scalar `DefaultRoomId` + `WorkPhone`) and resolve room details via `_db.HospitalRooms` in `DoctorAdminService` so existing unit/integration test `DbContext`s that call `modelBuilder.Ignore<HospitalRoom>()` remain unaffected.
2. **Contract additions**:
   - Extend `CreateDoctorRequest`, `UpdateDoctorAdminRequest`, and `DoctorAdminListItemDto` with optional `DefaultRoomId` / `Room` and `Phone` fields (backward-compatible default `null` parameters).
   - Expose `GET /api/v1/admin/doctors/specialties` so doctor create/edit UIs display only valid DB specialties instead of arbitrary free text that 404s on save.
3. **Frontend alignment**:
   - Replace hardcoded `DEPARTMENTS` and `PK-*` rooms across `DoctorCreatePage` and `DoctorEditModal` with `useAdminDepartments()`, `useAdminRooms()`, and DB specialties/staff queries.

## Consequences

- Default room and work phone changes in Admin Doctor Create/Edit persist in PostgreSQL across reloads.
- Test `DbContext`s specifically testing `DoctorAdminService` must enable `HospitalRooms => Set<HospitalRoom>()` (only `DoctorAdminServiceTests` needed this; `Phase04AdminDeactivationGuardTests` already has it).
