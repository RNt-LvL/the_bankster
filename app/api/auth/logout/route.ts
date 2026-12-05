import { NextRequest, NextResponse } from "next/server";
import { clearTelegramSessionCookie, readTelegramSessionCookie, verifyTelegramSessionToken } from "../../../../lib/telegram-session";
import { getB2BRepository } from "../../../../lib/b2b-db";
import { isSameOriginRequest } from "../../../../lib/request-origin";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const revalidate = 0;

export async function POST(request: NextRequest) {
  if (!isSameOriginRequest(request)) {
    return NextResponse.json({ error: "Cross-origin request rejected." }, {
      status: 403,
      headers: { "Cache-Control": "no-store, max-age=0" }
    });
  }

  const secret = process.env.AUTH_SESSION_SECRET;
  const token = readTelegramSessionCookie(request.headers.get("cookie"));
  const session = secret && token ? verifyTelegramSessionToken(token, secret) : null;
  if (session) {
    try {
      await getB2BRepository().revokeAuthSession(session.sessionId);
    } catch {
      // Remove this browser's credential even when the server cannot reach
      // PostgreSQL. A copied token remains valid until expiry, so report 503.
      const response = NextResponse.json({ error: "session_revocation_unavailable" }, {
        status: 503,
        headers: { "Cache-Control": "no-store, max-age=0", Pragma: "no-cache" }
      });
      response.headers.append("Set-Cookie", clearTelegramSessionCookie());
      return response;
    }
  }
  const response = NextResponse.json({ authenticated: false }, {
    headers: { "Cache-Control": "no-store, max-age=0", Pragma: "no-cache" }
  });
  response.headers.append("Set-Cookie", clearTelegramSessionCookie());
  return response;
}
