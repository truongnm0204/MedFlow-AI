# 0068 — Mã quét QR dùng chung `scan_codes`, state suy từ nguồn

**Ngày:** 2026-11-30
**Trạng thái:** Accepted (PR-1 nhánh `feat/scan-codes-pr1`, backend)
**Bối cảnh:** Phiếu hẹn trả kết quả CLS (#873) và các loại phiếu khác đang in icon QR giả. Cần mã
thật để nhân viên quét ra đúng hồ sơ và hành động được, nhưng mã không được chứa PII và không trở
thành chứng thực thay cho đăng nhập.

## Quyết định

1. **Một bảng chung `scan_codes` thay vì thêm cột `scan_code` vào 4 bảng nguồn.**
   `(target_type, target_id)` đa hình, `hospital_id` FK `hospitals`, `revoked_at`/`revoked_by_user_id`
   cho thu hồi. Resolve chỉ tra một chỗ; thêm loại phiếu mới không phải sửa entity nghiệp vụ đang có
   nhiều caller. Đánh đổi: `target_id` không có FK → service phải xử lý target đã xoá (trả 404).
   Unique partial `ux_scan_codes_active_target` bảo đảm mỗi target chỉ có một mã đang hiệu lực.
2. **Không lưu `expires_at`.** Trạng thái `ACTIVE/PROCESSED/EXPIRED/REVOKED` suy ra từ bản ghi nguồn
   lúc quét (phiếu hẹn + visit), tránh hai nguồn sự thật. Mã thu hồi trả `REVOKED` và không trả target.
3. **Mã `<PREFIX>-<10 ký tự>`, bảng 25 ký tự `23456789BCFGHJKMNPQRSTVXZ`.**
   CSPRNG 25^10 (~46 bit), không có nguyên âm/`D`/`W` để bộ gõ Telex/VNI không ghép dấu; bỏ
   `0 O 1 I L` để gõ tay không nhầm. Sinh lại tối đa 3 lần khi vướng unique code.
4. **Mã không phải chứng thực.** Endpoint resolve bắt buộc JWT; lớp 1 role, lớp 2 trong service theo
   loại mã: RS → RECEPTION/DIAGNOSTIC_STAFF + permission `VISIT_RETURN_SCHEDULE` + cùng `hospital_id`.
   Sai role/permission → 403; không tồn tại hoặc khác bệnh viện → cùng một 404. Rate limit
   `scan-resolve` theo user/IP; mọi lần resolve (kể cả 403/404) ghi audit `SCAN_CODE_RESOLVED`, mã
   không tồn tại chỉ lưu prefix + 4 ký tự cuối.
5. **`scanUrl = {Scan:PublicBaseUrl}/s/{code}` do backend ghép.** Dev mặc định
   `http://localhost:5173`; production bắt buộc cấu hình domain công khai (validate lúc khởi động,
   từ chối localhost ngoài Development/Test). QR không chứa PII; dữ liệu chỉ trả sau đăng nhập.

## Hệ quả

- `GET /api/v1/visit-return-schedules/{id}/ticket` lần đầu ghi một dòng `scan_codes` (idempotent;
  request song song thì bên thua đọc lại dòng đã có). Không backfill phiếu cũ — in lại là có mã.
- PR-1 chỉ phát hành `RS-`; `AP/VS/DO` đã có trong CHECK và bảng ký tự nhưng resolve trả 400 cho tới
  bước 2.
- Chưa có UI/API thu hồi: chỉ cột `revoked_at`; mất phiếu thì admin thao tác DB.
- Đổi domain in phiếu: cấu hình `Scan:PublicBaseUrl` mới; QR cũ vẫn trỏ domain cũ nên cần giữ
  redirect `/s/*` khi migration domain.
