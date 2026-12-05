-- One-time use for Telegram Mini App initData signatures.
-- Only the Telegram HMAC is stored; raw initData and user payloads are never persisted.
BEGIN;
CREATE TABLE IF NOT EXISTS telegram_initdata_replays (
  signature_hash CHAR(64) PRIMARY KEY CHECK (signature_hash ~ '^[0-9a-f]{64}$'),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at TIMESTAMPTZ NOT NULL
);
CREATE INDEX IF NOT EXISTS telegram_initdata_replays_expiry_idx
  ON telegram_initdata_replays (expires_at);
COMMIT;
