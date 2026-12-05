import { createHash } from "node:crypto";
import type { NextRequest } from "next/server";
import { getB2BRepository } from "./b2b-db.ts";
import { readTelegramSessionCookie, verifyTelegramSessionToken, type TelegramSession } from "./telegram-session.ts";

function tokenHash(token: string): string {
  return createHash("sha256").update(token, "utf8").digest("hex");
}

/** Verifies the signed cookie and checks its digest against the server-side revocation store. */
export async function readActiveTelegramSession(request: Request | NextRequest): Promise<TelegramSession | null> {
  const secret = process.env.AUTH_SESSION_SECRET;
  const token = readTelegramSessionCookie(request.headers.get("cookie"));
  if (!secret || !token) return null;
  const session = verifyTelegramSessionToken(token, secret);
  if (!session) return null;
  if (!process.env.DATABASE_URL) throw new Error("AUTH_SESSION_STORE_NOT_CONFIGURED");
  const active = await getB2BRepository().isAuthSessionActive(tokenHash(token), session.telegramUserId);
  return active ? session : null;
}

/** Persists only a digest of the signed bearer token. */
export async function persistTelegramSession(token: string, session: TelegramSession, telegramInitDataHash: string, authDate: number): Promise<boolean> {
  if (!process.env.DATABASE_URL) throw new Error("AUTH_SESSION_STORE_NOT_CONFIGURED");
  return getB2BRepository().createAuthSession(
    tokenHash(token),
    session.telegramUserId,
    new Date(session.expiresAt * 1000),
    telegramInitDataHash,
    authDate
  );
}

/** Revokes the current token server-side; cookie clearing remains the caller's responsibility. */
export async function revokeTelegramSession(request: Request | NextRequest): Promise<void> {
  const token = readTelegramSessionCookie(request.headers.get("cookie"));
  if (!token || !process.env.DATABASE_URL) return;
  await getB2BRepository().revokeAuthSession(tokenHash(token));
}
