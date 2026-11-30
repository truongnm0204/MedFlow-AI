-- Migration 044: eKYC proxy capability token (path-scoped credential, hash-at-rest).
--
-- Root cause (reproduced): the VNPT SDK injects its own placeholder
-- `Authorization: Bearer <placeholder>` on every call, so the transparent proxy endpoint can
-- never receive the MedFlow JWT through that header — the [Authorize] gate returned 401 before
-- the action ran. Fix (ADR 0067): a 256-bit capability token embedded in the proxy path
-- authenticates the session; the endpoint becomes anonymous and resolves ownership from the
-- session itself. No cookie, no query parameter.
--
-- Storage contract:
--   * only the SHA-256 hex digest (lowercase, 64 chars) is stored here;
--   * the plaintext token is returned exactly once in the session-create response and is never
--     logged or persisted (not in ekyc_proxy_call_logs, not in audit change_data);
--   * sessions created before this migration keep proxy_token_hash NULL and cannot use the proxy
--     path — they expire by their existing TTL, so no backfill is performed.
--
-- 100% idempotent. Never edits rows of other tables.

BEGIN;

SET LOCAL lock_timeout = '10s';

ALTER TABLE "ekyc_verification_sessions"
  ADD COLUMN IF NOT EXISTS "proxy_token_hash" varchar(64) NULL;

COMMIT;
