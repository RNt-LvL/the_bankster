import test from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { verifyTelegramInitData, verifyTelegramInitDataWithTestFallback } from "../neon-functions/bankster-api/telegram-initdata.mjs";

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

test("synthetic initData fallback is disabled unless the explicit test-branch flag is true", () => {
  const raw = signedInitData();
  assert.equal(verifyTelegramInitDataWithTestFallback(raw, {
    TELEGRAM_BOT_TOKEN: "987654321:REAL_TOKEN_PLACEHOLDER",
    TELEGRAM_TEST_BOT_TOKEN: BOT_TOKEN
  }, NOW), null);
  const identity = verifyTelegramInitDataWithTestFallback(raw, {
    TELEGRAM_BOT_TOKEN: "987654321:REAL_TOKEN_PLACEHOLDER",
    TELEGRAM_TEST_BOT_TOKEN: BOT_TOKEN,
    BANKSTER_ALLOW_TEST_INITDATA: "true",
    BANKSTER_TEST_BRANCH_ID: "br-gentle-salad-bgd000mg"
  }, NOW);
  assert.equal(identity?.id, 123456789);
});

test("synthetic fallback is rejected outside the explicitly named isolated test branch", () => {
  const identity = verifyTelegramInitDataWithTestFallback(signedInitData(), {
    TELEGRAM_BOT_TOKEN: "987654321:REAL_TOKEN_PLACEHOLDER",
    TELEGRAM_TEST_BOT_TOKEN: BOT_TOKEN,
    BANKSTER_ALLOW_TEST_INITDATA: "true",
    BANKSTER_TEST_BRANCH_ID: "br-production-or-other-branch"
  }, NOW);
  assert.equal(identity, null);
});

test("primary bot token remains preferred and works without test fallback", () => {
  const identity = verifyTelegramInitDataWithTestFallback(signedInitData(), {
    TELEGRAM_BOT_TOKEN: BOT_TOKEN,
    TELEGRAM_TEST_BOT_TOKEN: "unused-test-token",
    BANKSTER_ALLOW_TEST_INITDATA: "false"
  }, NOW);
  assert.equal(identity?.id, 123456789);
});
