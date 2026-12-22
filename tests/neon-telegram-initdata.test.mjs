import test from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { verifyTelegramInitData } from "../neon-functions/bankster-api/telegram-initdata.mjs";

const BOT_TOKEN = "123456789:TEST_TOKEN_FOR_UNIT_TESTS_ONLY";
const NOW = 1_800_000_000;

function signedInitData(overrides = {}) {
  const values = {
    auth_date: String(NOW),
    query_id: "AAEAAAE",
    user: JSON.stringify({ id: 123456789, first_name: "Test", username: "test_user" }),
    ...overrides
  };
  const dataCheckString = Object.entries(values)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([key, value]) => key + "=" + value)
    .join("\n");
  const secretKey = createHmac("sha256", "WebAppData").update(BOT_TOKEN).digest();
  const hash = createHmac("sha256", secretKey).update(dataCheckString).digest("hex");
  return new URLSearchParams({ ...values, hash }).toString();
}

test("accepts valid signed Telegram initData and returns allow-listed identity", () => {
  const identity = verifyTelegramInitData(signedInitData(), BOT_TOKEN, NOW);
  assert.deepEqual(identity, {
    id: 123456789,
    firstName: "Test",
    lastName: null,
    username: "test_user",
    languageCode: null,
    authDate: NOW
  });
});

test("rejects tampered user payload", () => {
  const raw = signedInitData().replace("Test", "Evil");
  assert.equal(verifyTelegramInitData(raw, BOT_TOKEN, NOW), null);
});

test("rejects expired and future initData", () => {
  assert.equal(verifyTelegramInitData(signedInitData({ auth_date: String(NOW - 86401) }), BOT_TOKEN, NOW), null);
  assert.equal(verifyTelegramInitData(signedInitData({ auth_date: String(NOW + 31) }), BOT_TOKEN, NOW), null);
});

test("rejects duplicate security parameters", () => {
  assert.equal(verifyTelegramInitData(signedInitData() + "&auth_date=" + NOW, BOT_TOKEN, NOW), null);
  assert.equal(verifyTelegramInitData(signedInitData() + "&hash=" + "a".repeat(64), BOT_TOKEN, NOW), null);
});

test("rejects malformed or missing identity", () => {
  assert.equal(verifyTelegramInitData("", BOT_TOKEN, NOW), null);
  assert.equal(verifyTelegramInitData(signedInitData({ user: JSON.stringify({ id: "123", first_name: "Test" }) }), BOT_TOKEN, NOW), null);
  assert.equal(verifyTelegramInitData(signedInitData(), "", NOW), null);
});
