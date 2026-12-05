import { readTelegramSessionCookie, verifyTelegramSessionToken } from "./telegram-session.ts";
import { getB2BRepository } from "./b2b-db.ts";

/** Verifies the signed cookie and checks its server-side revocation record. */
export async function getVerifiedTelegramSession(request: Request) {
  const secret = process.env.AUTH_SESSION_SECRET;
  const token = readTelegramSessionCookie(request.headers.get("cookie"));
  const session = secret && token ? verifyTelegramSessionToken(token, secret) : null;
  if (!session) return null;
  try {
    const active = await getB2BRepository().isAuthSessionActive(session.sessionId, session.telegramUserId);
    return active ? session : null;
  } catch {
    // Fail closed: a database outage must never turn a signed cookie into an
    // authenticated session when revocation state cannot be checked.
    return null;
  }
}
