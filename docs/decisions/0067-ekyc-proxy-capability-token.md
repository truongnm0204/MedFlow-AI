# 0067 — eKYC proxy capability token trong path

**Ngày:** 2026-11-30
**Trạng thái:** Accepted (triển khai nhánh `feat/ekyc-proxy-capability-token`)
**Bối cảnh:** SDK VNPT tự gắn `Authorization: Bearer <placeholder>` cho mọi call. `EkycController.Proxy`
đang có `[Authorize]` nên JWT middleware trả 401 trước khi vào action — SDK sở hữu header
`Authorization`, không thể gửi JWT MedFlow qua header.

## Quyết định

1. `POST /api/v1/ekyc/sessions` (và luồng reception) sinh capability token ngẫu nhiên 256-bit
   (`RandomNumberGenerator`, 32 byte, base64url không padding) và trả về duy nhất một lần trong
   `proxyBasePath = /api/v1/ekyc/proxy/{sessionId}/{proxyToken}`. FE dùng nguyên văn giá trị này.
2. Chỉ lưu `SHA-256(token)` dạng hex lowercase ở `ekyc_verification_sessions.proxy_token_hash`
   (migration 044). Plaintext không bao giờ ghi DB, không log, không vào `ekyc_proxy_call_logs`
   hay `audit_logs.change_data`.
3. Route proxy là `proxy/{sessionId:long}/{proxyToken}/{**path}`, action `Proxy` chuyển từ
   `[Authorize]` sang `[AllowAnonymous]` (chỉ action này; create/status/finalize giữ JWT). Rate limit
   `ekyc-proxy` giữ nguyên.
4. Service (`EkycProxyService.ValidateSessionForForwardAsync`) hash token nhận được và so sánh
   constant-time (`CryptographicOperations.FixedTimeEquals`) với hash đã lưu; sau đó kiểm tra
   status thuộc allowlist pre-finalize (`INITIATED/DOCUMENT_FRONT_DONE/DOCUMENT_BACK_DONE/FACE_DONE`)
   và `expires_at` còn hạn.
5. Ownership lấy từ session (`user_id`/`patient_id`/`registration_session_id`/`performed_by`) —
   không còn `actorUserId` từ JWT. `ForwardAsync` giữ nguyên ngữ cảnh ownership này cho upstream/metadata.
6. Mọi lỗi validate — session không tồn tại, hash NULL (session cũ), token sai, hết TTL, status
   FINALIZED/terminal — trả cùng một `NotFoundException` → 404. Không phân biệt lý do, không cho
   phép dò session tồn tại.
7. Header `Authorization`/`Token-id`/`Token-key` của client không được forward; backend luôn inject
   credential VNPT thật. Authorization rác từ SDK chỉ bị bỏ qua, không gây 401 và không lọt upstream.

## Tại sao không cookie/query

- **Cookie:** SDK gọi cross-origin tới backend với `credentials` mặc định không bật; cookie còn phụ
  thuộc SameSite/CORS và dễ bị gửi kèm các request khác — không cần thiết cho một credential
  dùng-một-phiên.
- **Query:** token nằm trong URL query dễ lọt access log/referrer/proxy trung gian; path cũng là URL
  nhưng SDK đã dùng `proxyBasePath` nguyên văn và mọi call đều đi qua path đó — không thêm bề mặt
  cấu hình.
- **Header:** bất khả thi vì SDK sở hữu `Authorization` và không cho override.

## Thuộc tính bảo mật

- 256-bit CSPRNG: không đoán được; so sánh constant-time tránh timing oracle.
- Hash-only at rest: lộ DB không lộ token dùng được; token không xuất hiện trong log/bảng call logs.
- Binding TTL + status: token chỉ dùng được trong thời gian sống ngắn của session và trước finalize.
- 404 chung: không lộ session tồn tại hay lý do thất bại.
- Ownership từ session: `[AllowAnonymous]` không làm mất kiểm soát vì token chính là capability
  gắn với đúng một session.
- Finalize vẫn `[Authorize]` JWT — trust anchor không đổi; token proxy không thể finalize.

## Hệ quả

- Session tạo trước migration 044 có `proxy_token_hash` NULL → proxy trả 404; chúng hết hạn theo TTL,
  không backfill.
- Response session-create là nơi duy nhất chứa plaintext token; client phải giữ và dùng nguyên văn.
- Không cần sửa FE (`proxyBasePath` vẫn là chuỗi FE ghép vào `BACKEND_URL`).
