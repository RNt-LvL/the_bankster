import { createHmac, timingSafeEqual } from "node:crypto";

export type TelegramWebAppUser = {
  id: number;
  first_name: string;
  last_name?: string;
  username?: string;
  language_code?: string;
  is_premium?: boolean;
  allows_write_to_pm?: boolean;
};

const DEFAULT_MAX_AGE_SECONDS = 300;
const MAX_FUTURE_SKEW_SECONDS = 30;
const MAX_INIT_DATA_LENGTH = 16_384;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseTelegramUser(value: unknown): TelegramWebAppUser | null {
  if (!isRecord(value) || !Number.isSafeInteger(value.id) || (value.id as number) <= 0) return null;
  if (typeof value.first_name !== "string" || value.first_name.length < 1 || value.first_name.length > 256) return null;

  const optionalStrings = ["last_name", "username", "language_code"] as const;
  for (const key of optionalStrings) {
    if (value[key] !== undefined && (typeof value[key] !== "string" || value[key].length > 256)) return null;
  }
  for (const key of ["is_premium", "allows_write_to_pm"] as const) {
    if (value[key] !== undefined && typeof value[key] !== "boolean") return null;
  }

  return {
    id: value.id as number,
    first_name: value.first_name,
    ...(typeof value.last_name === "string" ? { last_name: value.last_name } : {}),
    ...(typeof value.username === "string" ? { username: value.username } : {}),
    ...(typeof value.language_code === "string" ? { language_code: value.language_code } : {}),
    ...(typeof value.is_premium === "boolean" ? { is_premium: value.is_premium } : {}),
    ...(typeof value.allows_write_to_pm === "boolean" ? { allows_write_to_pm: value.allows_write_to_pm } : {})
  };
}

/**
 * Validates Telegram Mini App initData using Telegram's documented HMAC scheme.
 * Returns a minimal, validated user object or null. Never trust a client-supplied
 * user ID without calling this function with the server-side bot token.
 */
export function verifyTelegramWebAppInitData(
  initData: string,
  botToken: string,
  nowSeconds = Math.floor(Date.now() / 1000),
  maxAgeSeconds = DEFAULT_MAX_AGE_SECONDS
): TelegramWebAppUser | null {
  if (
    typeof initData !== "string" ||
    initData.length === 0 ||
    initData.length > MAX_INIT_DATA_LENGTH ||
    typeof botToken !== "string" ||
    botToken.length === 0 ||
    !Number.isSafeInteger(nowSeconds) ||
    !Number.isSafeInteger(maxAgeSeconds) ||
    maxAgeSeconds < 1 ||
    maxAgeSeconds > 86_400
  ) return null;

  const params = new URLSearchParams(initData);
  const values = new Map<string, string>();
  for (const [key, value] of params) {
    if (!key || values.has(key)) return null;
    values.set(key, value);
  }

  const suppliedHash = values.get("hash");
  const authDateValue = values.get("auth_date");
  const userValue = values.get("user");
  if (
    !suppliedHash ||
    !/^[a-f0-9]{64}$/i.test(suppliedHash) ||
    !authDateValue ||
    !/^\d{1,12}$/.test(authDateValue) ||
    !userValue
  ) return null;

  const authDate = Number(authDateValue);
  if (
    !Number.isSafeInteger(authDate) ||
    authDate > nowSeconds + MAX_FUTURE_SKEW_SECONDS ||
    nowSeconds - authDate > maxAgeSeconds
  ) return null;

  const dataCheckString = [...values.entries()]
    .filter(([key]) => key !== "hash")
    .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0))
    .map(([key, value]) => `${key}=${value}`)
    .join("\n");

  const secretKey = createHmac("sha256", "WebAppData").update(botToken).digest();
  const expectedHash = createHmac("sha256", secretKey).update(dataCheckString).digest();
  const actualHash = Buffer.from(suppliedHash, "hex");
  if (actualHash.length !== expectedHash.length || !timingSafeEqual(actualHash, expectedHash)) return null;

  let parsedUser: unknown;
  try {
    parsedUser = JSON.parse(userValue);
  } catch {
    return null;
  }
  return parseTelegramUser(parsedUser);
}
