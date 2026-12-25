# 0085 — Doctor EMR / Prescription Print & Controlled Prescription CRUD (`#1140`, `#1141`)

- **Date**: 2026-12-25
- **Status**: Accepted
- **Issues**: `#1140`, `#1141`

## Context
Capstone review feedback identified two clinical workflow gaps:
1. Doctors had no UI button or authorized API endpoint to print the Outpatient Prescription and Finalized Medical Record immediately upon completing a visit (`ConsultationCompleteVisitPanel`), because `SCR-PRT-01` (`MedicalRecordPrintPage`) was previously wired only to Patient Portal routes (`/emr/:recordId/print`, `GET /api/v1/patients/me/medical-records/{idOrCode}`).
2. Doctors could overwrite a `DRAFT` prescription (`POST`/`PUT .../prescriptions`), but could not:
   - Read back saved draft/issued line items in the consultation workspace (`LatestItems` was not returned),
   - Delete a `DRAFT` prescription before finalizing,
   - Amend/replace or cancel an `ISSUED` prescription with audit traceability when clinical adjustment is needed before pharmacy preparation/payment.

## Decision
1. **Two-Layer Authorized Doctor EMR Print (`GET /api/v1/doctor/medical-records/{idOrCode}`, `POST /api/v1/doctor/medical-records/{idOrCode}/print-audit`)**:
   - Reuse `PatientMedicalRecordDetailDto` projection via `IPatientMedicalRecordService` so `EmrPrintExamSheet` and `EmrPrintPrescriptionSheet` share one canonical print contract.
   - Layer 1: `[Authorize(Roles = RoleNames.Doctor)]`.
   - Layer 2: Verify active `User`, active `Staff` + `Doctor`, active `Hospital`, and enforce same-hospital ownership on the target `Visit` (`403 ForbiddenException` on cross-hospital access), requiring `FINALIZED` record status. Audit every view/print action.

2. **Controlled Prescription CRUD (`DRAFT` Delete + `ISSUED` Replace/Cancel without Hard Delete)**:
   - Aligns with Vietnamese healthcare regulations (Luật KBCB 15/2023/QH15, Thông tư 26/2025/TT-BYT): **never overwrite or hard-delete an `ISSUED` prescription**.
   - **Draft (`DRAFT` / `PENDING`)**: allow update (`POST`/`PUT`) and hard-delete (`DELETE .../prescriptions/draft`) while `MedicalRecord.Status != "FINALIZED"`, auditing `PRESCRIPTION_DRAFT_DELETED`.
   - **Issued (`ISSUED`)**: allow **Replace** (`POST .../prescriptions/{rxId}/replace`) and **Cancel** (`POST .../prescriptions/{rxId}/cancel`) with mandatory `reason` (1–500 chars) only when:
     - `Status == "ISSUED"` and not already superseded by another active/issued replacement,
     - No `MedicationDispense` in `PREPARING`/`READY`/`DISPENSED`/`COMPLETED`,
     - No active `MedicineStockReservation`,
     - No `PAID` payment or `PAID` allocation on any `MEDICINE` `VisitCharge` linked to that prescription.
   - On Replace/Cancel: set old prescription `Status = "CANCELLED"`, cancel unpaid `MEDICINE` `VisitCharge` rows (`Status = CANCELLED`) and overlapping `PENDING` QR payments; on Replace, insert a new `ISSUED` prescription with `ReplacesPrescriptionId = oldRx.Id` and provision fresh `MEDICINE` `VisitCharge` rows via `MedicineChargeProvisioner`, writing `PRESCRIPTION_REPLACED` / `PRESCRIPTION_CANCELLED` audit logs.
