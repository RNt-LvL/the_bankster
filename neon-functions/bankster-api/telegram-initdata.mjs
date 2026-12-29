import { createHmac, timingSafeEqual } from "node:crypto";

const MAX_AGE_SECONDS = 86400;
const MAX_FUTURE_SKEW_SECONDS = 30;

function safeEqualHex(left, right) {
  if (!/^[a-f0-9]{64}$/i.test(left) || !/^[a-f0-9]{64}$/i.test(right)) return false;
  const a = Buffer.from(left, "hex");
  const b = Buffer.from(right, "hex");
  return a.length === b.length && timingSafeEqual(a, b);
}

/** Independently verify the raw Telegram.WebApp.initData string. */
export function verifyTelegramInitData(raw, botToken, nowSeconds = Math.floor(Date.now() / 1000)) {
  if (typeof raw !== "string" || raw.length < 1 || raw.length > 8192) return null;
  if (typeof botToken !== "string" || botToken.length < 20) return null;
  const params = new URLSearchParams(raw);
  const suppliedHash = params.get("hash");
  if (!suppliedHash || params.getAll("hash").length !== 1) return null;
  const pairs = [];
  for (const [key, value] of params.entries()) {
    if (key === "hash") continue;
    if (params.getAll(key).length !== 1) return null;
    pairs.push([key, value]);
  }
  pairs.sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0);
  const dataCheckString = pairs.map(([key, value]) => key + "=" + value).join("\n");
  const secretKey = createHmac("sha256", "WebAppData").update(botToken).digest();
  const expectedHash = createHmac("sha256", secretKey).update(dataCheckString).digest("hex");
  if (!safeEqualHex(suppliedHash, expectedHash)) return null;

  const authDateText = params.get("auth_date");
  if (!authDateText || !/^\d{1,12}$/.test(authDateText)) return null;
  const authDate = Number(authDateText);
  if (!Number.isSafeInteger(authDate) || authDate > nowSeconds + MAX_FUTURE_SKEW_SECONDS ||
      nowSeconds - authDate > MAX_AGE_SECONDS) return null;

  let user;
  try { user = JSON.parse(params.get("user") ?? "null"); } catch { return null; }
  if (!user || !Number.isSafeInteger(user.id) || user.id <= 0 ||
      typeof user.first_name !== "string" || user.first_name.length > 256) return null;

  return {
    id: user.id,
    firstName: user.first_name,
    lastName: typeof user.last_name === "string" ? user.last_name.slice(0, 256) : null,
    username: typeof user.username === "string" ? user.username.slice(0, 64) : null,
    languageCode: typeof user.language_code === "string" ? user.language_code.slice(0, 32) : null,
    authDate
  };
}

/**
 * Test-branch-only fallback. Production must leave BANKSTER_ALLOW_TEST_INITDATA unset.
 * The test token is a synthetic credential and must never be used by a live bot.
 */
export function verifyTelegramInitDataWithTestFallback(raw, config, nowSeconds = Math.floor(Date.now() / 1000)) {
  const primary = verifyTelegramInitData(raw, config?.TELEGRAM_BOT_TOKEN, nowSeconds);
  if (primary) return primary;
  if (config?.BANKSTER_ALLOW_TEST_INITDATA !== "true" ||
      config?.BANKSTER_TEST_BRANCH_ID !== "br-gentle-salad-bgd000mg") return null;
  return verifyTelegramInitData(raw, config?.TELEGRAM_TEST_BOT_TOKEN, nowSeconds);
}
