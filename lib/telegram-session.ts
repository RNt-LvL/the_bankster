import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";

const COOKIE_NAME = "__Host-bankster_session";
const DEFAULT_TTL_SECONDS = 60 * 60;
const MAX_TTL_SECONDS = 24 * 60 * 60;

export type TelegramSession = {
  telegramUserId: number;
  issuedAt: number;
  expiresAt: number;
  sessionId: string;
};

type SessionPayload = {
  v: 1;
  sub: number;
  iat: number;
  exp: number;
  jti: string;
};

function isValidSecret(secret: string): boolean {
  return typeof secret === "string" && Buffer.byteLength(secret, "utf8") >= 32;
}

function sign(value: string, secret: string): Buffer {
  return createHmac("sha256", secret).update(value).digest();
}

function encode(value: unknown): string {
  return Buffer.from(JSON.stringify(value), "utf8").toString("base64url");
}

function parsePayload(value: unknown): SessionPayload | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  const payload = value as Record<string, unknown>;
  if (
    payload.v !== 1 ||
    !Number.isSafeInteger(payload.sub) ||
    (payload.sub as number) <= 0 ||
    !Number.isSafeInteger(payload.iat) ||
    !Number.isSafeInteger(payload.exp) ||
    typeof payload.jti !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(payload.jti) ||
    (payload.exp as number) <= (payload.iat as number) ||
    (payload.exp as number) - (payload.iat as number) > MAX_TTL_SECONDS
  ) return null;
  return { v: 1, sub: payload.sub as number, iat: payload.iat as number, exp: payload.exp as number, jti: payload.jti };
}

/** Creates a short-lived, signed session token. Secret must be server-only and at least 32 UTF-8 bytes. */
export function createTelegramSessionToken(
  telegramUserId: number,
  secret: string,
  nowSeconds = Math.floor(Date.now() / 1000),
  ttlSeconds = DEFAULT_TTL_SECONDS
): string | null {
  if (
    !isValidSecret(secret) ||
    !Number.isSafeInteger(telegramUserId) ||
    telegramUserId <= 0 ||
    !Number.isSafeInteger(nowSeconds) ||
    !Number.isSafeInteger(ttlSeconds) ||
    ttlSeconds < 60 ||
    ttlSeconds > MAX_TTL_SECONDS
  ) return null;

  const payload: SessionPayload = { v: 1, sub: telegramUserId, iat: nowSeconds, exp: nowSeconds + ttlSeconds, jti: randomUUID() };
  const encoded = encode(payload);
  return `${encoded}.${sign(encoded, secret).toString("base64url")}`;
}

/** Verifies signature, schema, expiry, and reasonable clock skew. */
export function verifyTelegramSessionToken(
  token: string,
  secret: string,
  nowSeconds = Math.floor(Date.now() / 1000)
): TelegramSession | null {
  if (!isValidSecret(secret) || typeof token !== "string" || token.length > 2048 || !Number.isSafeInteger(nowSeconds)) return null;
  const parts = token.split(".");
  if (parts.length !== 2 || !parts[0] || !/^[A-Za-z0-9_-]{43}$/.test(parts[1])) return null;

  const expected = sign(parts[0], secret);
  let actual: Buffer;
  try {
    actual = Buffer.from(parts[1], "base64url");
  } catch {
    return null;
  }
  if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) return null;

  let decoded: unknown;
  try {
    decoded = JSON.parse(Buffer.from(parts[0], "base64url").toString("utf8"));
  } catch {
    return null;
  }
  const payload = parsePayload(decoded);
  if (!payload || payload.iat > nowSeconds + 30 || payload.exp <= nowSeconds) return null;
  return { telegramUserId: payload.sub, issuedAt: payload.iat, expiresAt: payload.exp, sessionId: payload.jti };
}

/** Secure host-only cookie attributes; intended for HTTPS responses only. */
export function createTelegramSessionCookie(token: string, maxAgeSeconds = DEFAULT_TTL_SECONDS): string | null {
  if (
    typeof token !== "string" ||
    token.length === 0 ||
    token.length > 2048 ||
    !Number.isSafeInteger(maxAgeSeconds) ||
    maxAgeSeconds < 1 ||
    maxAgeSeconds > MAX_TTL_SECONDS
  ) return null;
  return `${COOKIE_NAME}=${token}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${maxAgeSeconds}`;
}

/** Clears the browser cookie. The matching server-side session must also be revoked. */
export function clearTelegramSessionCookie(): string {
  return `${COOKIE_NAME}=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0`;
}

export function readTelegramSessionCookie(cookieHeader: string | null | undefined): string | null {
  if (typeof cookieHeader !== "string" || cookieHeader.length > 8192) return null;
  for (const part of cookieHeader.split(";")) {
    const separator = part.indexOf("=");
    if (separator < 0 || part.slice(0, separator).trim() !== COOKIE_NAME) continue;
    const value = part.slice(separator + 1).trim();
    return value.length > 0 && value.length <= 2048 ? value : null;
  }
  return null;
}
