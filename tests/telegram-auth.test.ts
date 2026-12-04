import test from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { verifyTelegramWebAppInitData } from "../lib/telegram-auth.ts";

const BOT_TOKEN = "123456:unit-test-token";
const NOW = 1_800_000_000;
const USER = { id: 42, first_name: "Test", username: "test_user", language_code: "en" };

function signedInitData(overrides: Record<string, string> = {}): string {
  const values = new Map<string, string>([
    ["auth_date", String(NOW - 30)],
    ["query_id", "AAEAAExample"],
    ["user", JSON.stringify(USER)],
    ...Object.entries(overrides)
  ]);
  const checkString = [...values.entries()]
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([key, value]) => `${key}=${value}`)
    .join("\n");
  const secretKey = createHmac("sha256", "WebAppData").update(BOT_TOKEN).digest();
  const hash = createHmac("sha256", secretKey).update(checkString).digest("hex");
  return new URLSearchParams([...values.entries(), ["hash", hash]]).toString();
}

test("accepts valid, recent Telegram Mini App initData and returns a minimal user", () => {
  assert.deepEqual(verifyTelegramWebAppInitData(signedInitData(), BOT_TOKEN, NOW), USER);
});

test("rejects a modified payload and a wrong bot token", () => {
  const valid = signedInitData();
  assert.equal(verifyTelegramWebAppInitData(valid.replace("Test", "Evil"), BOT_TOKEN, NOW), null);
  assert.equal(verifyTelegramWebAppInitData(valid, "different-token", NOW), null);
});

test("rejects expired, future-dated, and malformed auth dates", () => {
  assert.equal(verifyTelegramWebAppInitData(signedInitData({ auth_date: String(NOW - 301) }), BOT_TOKEN, NOW), null);
  assert.equal(verifyTelegramWebAppInitData(signedInitData({ auth_date: String(NOW + 31) }), BOT_TOKEN, NOW), null);
  assert.equal(verifyTelegramWebAppInitData(signedInitData({ auth_date: "yesterday" }), BOT_TOKEN, NOW), null);
});

test("rejects duplicate parameters, missing fields, invalid hashes, and oversized payloads", () => {
  const valid = signedInitData();
  assert.equal(verifyTelegramWebAppInitData(`${valid}&auth_date=${NOW}`, BOT_TOKEN, NOW), null);
  assert.equal(verifyTelegramWebAppInitData("auth_date=1&user=%7B%7D", BOT_TOKEN, NOW), null);
  assert.equal(verifyTelegramWebAppInitData(`${valid}&hash=bad`, BOT_TOKEN, NOW), null);
  assert.equal(verifyTelegramWebAppInitData("x".repeat(16_385), BOT_TOKEN, NOW), null);
});

test("rejects malformed or unsafe Telegram user objects", () => {
  assert.equal(verifyTelegramWebAppInitData(signedInitData({ user: "not-json" }), BOT_TOKEN, NOW), null);
  assert.equal(verifyTelegramWebAppInitData(signedInitData({ user: JSON.stringify({ id: -1, first_name: "Bad" }) }), BOT_TOKEN, NOW), null);
  assert.equal(verifyTelegramWebAppInitData(signedInitData({ user: JSON.stringify({ id: 42, first_name: "" }) }), BOT_TOKEN, NOW), null);
});
