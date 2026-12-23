import test from "node:test";
import assert from "node:assert/strict";
import { toTelegramProfile } from "../tgcloud/lib/telegram-profile.js";

test("maps verified Telegram identity to a minimal profile", () => {
  assert.deepEqual(toTelegramProfile({
    id: 123456,
    first_name: "Alex",
    last_name: "Example",
    username: "alex_example",
    language_code: "en",
    is_premium: true,
    photo_url: "https://example.invalid/photo",
    allows_write_to_pm: true
  }), {
    telegramUserId: 123456,
    firstName: "Alex",
    lastName: "Example",
    username: "alex_example",
    languageCode: "en",
    isPremium: true
  });
});

test("rejects missing, malformed, or unsafe identity values", () => {
  assert.equal(toTelegramProfile(null), null);
  assert.equal(toTelegramProfile({ id: "123", first_name: "Alex" }), null);
  assert.equal(toTelegramProfile({ id: 0, first_name: "Alex" }), null);
  assert.equal(toTelegramProfile({ id: 123, first_name: "" }), null);
  assert.equal(toTelegramProfile({ id: 123, first_name: "A".repeat(129) }), null);
});

test("does not copy arbitrary fields from Telegram user data", () => {
  const profile = toTelegramProfile({
    id: 7,
    first_name: "Sam",
    phone_number: "+10000000000",
    auth_date: 123,
    hash: "not-a-profile-field"
  });
  assert.deepEqual(profile, { telegramUserId: 7, firstName: "Sam" });
});
