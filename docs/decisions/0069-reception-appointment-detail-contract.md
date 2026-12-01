# 0069 — Reception Appointment Detail Contract (`GET /api/v1/reception/appointments/{idOrCode}`)

- Ngay: 2026-12-01
- Trang thai: accepted
- Lane: high-risk

## Context

E2E `DEMO-10` (lễ tân quét mã `AP-` để check-in) nhận 403: FE gọi `GET /api/v1/appointments/{idOrCode}` thuộc `AppointmentsController` với `[Authorize(Roles = PATIENT)]` — đúng thiết kế cho cổng bệnh nhân. Endpoint resolve mã quét (`GET /api/v1/scan/resolve`) cố ý chỉ trả target tối thiểu, không trả PII. Backend chưa có endpoint staff nào trả chi tiết một lịch hẹn, nên lễ tân không có đường hợp lệ lấy dữ liệu để đối chiếu và check-in.

Ràng buộc:
- Không mở endpoint bệnh nhân cho role khác, không nới `AppointmentsController`.
- CCCD không được tạo mức lộ PII mới: phải che đúng như luồng chi tiết hồ sơ bệnh nhân tại quầy.
- Không lộ sự tồn tại của lịch hẹn thuộc cơ sở khác.

## Decision

1. Thêm `GET /api/v1/reception/appointments/{idOrCode}` trong `ReceptionCheckInController`, nhận cả id số lẫn `appointmentCode` (dùng `AppointmentBookingRules.ParseAppointmentIdentifier`).
2. Authz hai lớp: `[Authorize(Roles = RECEPTION)]` ở action (lớp 1) + service yêu cầu role `RECEPTION`, permission `PATIENT_CHECKIN`, hồ sơ nhân sự `ACTIVE`, cơ sở y tế `ACTIVE` và `appointment.hospital_id == actor.hospital_id` (lớp 2).
3. Lịch hẹn không tồn tại, không xác định được cơ sở, hoặc thuộc cơ sở khác đều trả `404` cùng một message — không lộ existence.
4. Response `ReceptionAppointmentDetailDto` chỉ chứa field check-in cần: `appointmentId`, `appointmentCode`, `patientCode`, `patientName`, `gender` (`MALE`/`FEMALE`/`OTHER`), `birthYear`, `identityCard`, `phoneNumber`, `doctorName`, `department`, `roomName`, `scheduledAt`, `timeRange`, `status`. Không trả email, địa chỉ, BHYT, hash định danh.
5. `identityCard`: nếu `patients.identification_hash` có giá trị → `****** (Đã xác thực CCCD)` (`PatientProfileService.MaskedVerifiedIdentityText`, đúng luồng `ReceptionPatientDetailService`); ngược lại → chuỗi rỗng. Không có nhánh nào trả số CCCD thô.
6. Mỗi lần xem thành công ghi đúng một `audit_logs` row: action `RECEPTION_APPOINTMENT_DETAIL_VIEWED`, entity type `APPOINTMENT`, entity id = appointment id, hospital_id = cơ sở của lịch hẹn.

## Consequences

- Được: lễ tân có đường hợp lệ `scan resolve → GET detail → POST check-in`; FE chỉ cần đổi nguồn dữ liệu trong `scan-result-modal` sau khi merge.
- Được: CCCD giữ nguyên mức che hiện có; không thêm endpoint bệnh nhân nào bị nới quyền.
- Mất: contract chi tiết lịch hẹn cho lễ tân là một DTO riêng, không tái dùng `AppointmentDetailDto` của cổng bệnh nhân (DTO đó chứa nhiều field không cần cho check-in).
- Rủi ro còn lại: `scheduledAt` là giờ tường Việt Nam không kèm offset (giống các DTO lịch hẹn hiện có); client phải hiểu là giờ địa phương.
