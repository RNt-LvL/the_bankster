import { readTelegramSessionCookie, verifyTelegramSessionToken } from "./telegram-session.ts";
import { getB2BRepository } from "./b2b-db.ts";

export type SessionInspection =
  | { state: "active"; session: NonNullable<ReturnType<typeof verifyTelegramSessionToken>> }
  | { state: "invalid"; session: null }
  | { state: "unavailable"; session: null };

/** Verifies the signed cookie and checks its server-side revocation record. */
export async function inspectTelegramSession(request: Request): Promise<SessionInspection> {
  const secret = process.env.AUTH_SESSION_SECRET;
  const token = readTelegramSessionCookie(request.headers.get("cookie"));
  const session = secret && token ? verifyTelegramSessionToken(token, secret) : null;
  if (!session) return { state: "invalid", session: null };
  try {
    const active = await getB2BRepository().isAuthSessionActive(session.sessionId, session.telegramUserId);
    return active ? { state: "active", session } : { state: "invalid", session: null };
  } catch {
    // Distinguish an unavailable database from a revoked session so the client
    // does not discard a valid cookie during a temporary storage outage.
    return { state: "unavailable", session: null };
  }
}

export async function getVerifiedTelegramSession(request: Request) {
  const result = await inspectTelegramSession(request);
  return result.state === "active" ? result.session : null;
}
