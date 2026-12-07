-- Server-side revocable Telegram sessions.
-- Session IDs are random UUIDs carried inside signed cookies; only the identity and
-- expiry are stored here. No bearer token or Telegram initData is persisted.
BEGIN;
CREATE TABLE IF NOT EXISTS telegram_auth_sessions (
  session_id UUID PRIMARY KEY,
  telegram_user_id BIGINT NOT NULL CHECK (telegram_user_id > 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at TIMESTAMPTZ NOT NULL,
  revoked_at TIMESTAMPTZ,
  CONSTRAINT telegram_auth_sessions_expiry_check CHECK (expires_at > created_at)
);
CREATE INDEX IF NOT EXISTS telegram_auth_sessions_user_active_idx
  ON telegram_auth_sessions (telegram_user_id, expires_at DESC)
  WHERE revoked_at IS NULL;
CREATE INDEX IF NOT EXISTS telegram_auth_sessions_expiry_idx
  ON telegram_auth_sessions (expires_at);
COMMIT;
