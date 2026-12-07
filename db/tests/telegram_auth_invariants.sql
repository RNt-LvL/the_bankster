-- PostgreSQL integration checks for Telegram session revocation and initData replay protection.
-- Run after migrations 0004 and 0005 against a disposable PostgreSQL database.

\set ON_ERROR_STOP on

BEGIN;
INSERT INTO telegram_auth_sessions (session_id, telegram_user_id, expires_at)
VALUES ('00000000-0000-4000-8000-000000000001', 987654321, now() + interval '1 hour');

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM telegram_auth_sessions
    WHERE session_id = '00000000-0000-4000-8000-000000000001'
      AND telegram_user_id = 987654321
      AND revoked_at IS NULL
      AND expires_at > now()
  ) THEN
    RAISE EXCEPTION 'Expected newly-created Telegram session to be active';
  END IF;
END;
$$;

UPDATE telegram_auth_sessions
SET revoked_at = now()
WHERE session_id = '00000000-0000-4000-8000-000000000001';

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM telegram_auth_sessions
    WHERE session_id = '00000000-0000-4000-8000-000000000001'
      AND revoked_at IS NULL
  ) THEN
    RAISE EXCEPTION 'Expected revoked Telegram session to be inactive';
  END IF;
END;
$$;
ROLLBACK;

BEGIN;
INSERT INTO telegram_initdata_replays (signature_hash, expires_at)
VALUES (repeat('a', 64), now() + interval '5 minutes');

DO $$
BEGIN
  BEGIN
    INSERT INTO telegram_initdata_replays (signature_hash, expires_at)
    VALUES (repeat('a', 64), now() + interval '5 minutes');
    RAISE EXCEPTION 'Expected replay signature uniqueness to be enforced';
  EXCEPTION WHEN unique_violation THEN
    NULL;
  END;
END;
$$;
ROLLBACK;
