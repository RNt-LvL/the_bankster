import test from "node:test";
import assert from "node:assert/strict";
import {
  clearTelegramSessionCookie,
  createTelegramSessionCookie,
  createTelegramSessionToken,
  readTelegramSessionCookie,
  verifyTelegramSessionToken
} from "../lib/telegram-session.ts";

const SECRET = "test-session-secret-with-at-least-32-bytes";
const NOW = 1_800_000_000;

test("creates and verifies a short-lived Telegram session", () => {
  const token = createTelegramSessionToken(42, SECRET, NOW);
  assert.ok(token);
  const session = verifyTelegramSessionToken(token, SECRET, NOW + 10);
  assert.ok(session);
  assert.equal(session.telegramUserId, 42);
  assert.equal(session.issuedAt, NOW);
  assert.equal(session.expiresAt, NOW + 3600);
  assert.match(session.sessionId, /^[0-9a-f-]{36}$/i);
});

test("rejects tampering, wrong secrets, expiry, and future issue times", () => {
  const token = createTelegramSessionToken(42, SECRET, NOW);
  assert.ok(token);
  assert.equal(verifyTelegramSessionToken(`${token}x`, SECRET, NOW), null);
  assert.equal(verifyTelegramSessionToken(token, "another-secret-with-at-least-32-bytes", NOW), null);
  assert.equal(verifyTelegramSessionToken(token, SECRET, NOW + 3600), null);
  const future = createTelegramSessionToken(42, SECRET, NOW + 60);
  assert.ok(future);
  assert.equal(verifyTelegramSessionToken(future, SECRET, NOW), null);
});

test("rejects weak secrets, invalid identities, and unsafe TTLs", () => {
  assert.equal(createTelegramSessionToken(42, "short", NOW), null);
  assert.equal(createTelegramSessionToken(0, SECRET, NOW), null);
  assert.equal(createTelegramSessionToken(42, SECRET, NOW, 30), null);
  assert.equal(createTelegramSessionToken(42, SECRET, NOW, 86_401), null);
  assert.equal(verifyTelegramSessionToken("not-a-token", SECRET, NOW), null);
});

test("creates secure host-only cookie and reads only its named value", () => {
  const token = createTelegramSessionToken(42, SECRET, NOW);
  assert.ok(token);
  const cookie = createTelegramSessionCookie(token);
  assert.ok(cookie);
  assert.match(cookie, /^__Host-bankster_session=/);
  assert.match(cookie, /HttpOnly/);
  assert.match(cookie, /Secure/);
  assert.match(cookie, /SameSite=Lax/);
  assert.equal(readTelegramSessionCookie(`other=x; ${cookie.split(";")[0]}`), token);
  assert.equal(readTelegramSessionCookie("unrelated=value"), null);
  assert.match(clearTelegramSessionCookie(), /Max-Age=0/);
});
