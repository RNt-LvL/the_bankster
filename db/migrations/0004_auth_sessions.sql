-- Server-side revocation for signed Telegram sessions.
-- Store only a SHA-256 digest of the cookie token; never persist the bearer token.
BEGIN;
CREATE TABLE IF NOT EXISTS auth_sessions (
  token_hash CHAR(64) PRIMARY KEY CHECK (token_hash ~ '^[a-f0-9]{64}$'),
  telegram_user_id BIGINT NOT NULL CHECK (telegram_user_id > 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at TIMESTAMPTZ NOT NULL,
  revoked_at TIMESTAMPTZ,
  CONSTRAINT auth_sessions_expiry_check CHECK (expires_at > created_at),
  CONSTRAINT auth_sessions_revocation_check CHECK (revoked_at IS NULL OR revoked_at >= created_at)
);
CREATE INDEX IF NOT EXISTS auth_sessions_user_active_idx
  ON auth_sessions (telegram_user_id, expires_at DESC)
  WHERE revoked_at IS NULL;
CREATE INDEX IF NOT EXISTS auth_sessions_expiry_idx
  ON auth_sessions (expires_at);

-- Keep only the authenticated Telegram initData digest, never the raw payload.
-- The hash is unique so a valid initData payload cannot mint multiple sessions.
CREATE TABLE IF NOT EXISTS telegram_init_data_uses (
  telegram_hash CHAR(64) PRIMARY KEY CHECK (telegram_hash ~ '^[a-f0-9]{64}$'),
  telegram_user_id BIGINT NOT NULL CHECK (telegram_user_id > 0),
  auth_date BIGINT NOT NULL CHECK (auth_date > 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS telegram_init_data_uses_auth_date_idx
  ON telegram_init_data_uses (auth_date);
COMMIT;
