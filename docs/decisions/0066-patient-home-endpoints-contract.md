# 0066 — Patient home + quick slots contract

**Ngày:** 2026-11-29
**Trạng thái:** Accepted (triển khai PR `feat/patient-home-endpoints`)
**Bối cảnh:** FE `medflow-ai-frontend/src/features/home` gọi 3 endpoint backend chưa tồn tại.

## Quyết định

1. `GET /api/v1/patients/me/home` trả `PatientHomeSummary` (home.types.ts). Phạm vi dữ liệu là bản thân + người thân có liên kết đặt lịch còn hiệu lực, đồng nhất với `GET /appointments/me`.
2. Status appointment map về 3 giá trị FE: `CHECKED_IN→CHECKED_IN`, `CONFIRMED|BOOKED→CONFIRMED`, `PENDING→PENDING`. `COMPLETED/CANCELLED/NO_SHOW` không xuất hiện trong "sắp tới".
3. `activePrescriptionsCount` đếm `ISSUED|PREPARING|READY`; `DISPENSED` không còn hiệu lực.
4. `POST /api/v1/appointments/quick-slots` chỉ lọc `specialtyId`/`doctorId` khi là số dương. Giá trị rỗng, `all` hoặc slug được coi là không lọc để FE placeholder hiện tại không bị 400.
5. Không có bảng giá đang hiệu lực → `feeLabel` rỗng; không suy đoán giá.
6. `GET /api/v1/patients/me` là alias của `GET /api/v1/patients/me/profile`; FE chỉ cần `id` + `status`.

## Hệ quả

- FE cần gửi specialty/doctor id dạng số để lọc chính xác quick slots.
- Nếu cần thêm trạng thái FE mới, cập nhật `AppointmentStatus` ở FE trước rồi mở rộng `PatientHomeService.MapToPatientHomeStatus`.
