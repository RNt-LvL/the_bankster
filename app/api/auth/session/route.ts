import { NextRequest, NextResponse } from "next/server";
import { readTelegramSessionCookie, verifyTelegramSessionToken } from "../../../../lib/telegram-session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const revalidate = 0;

export async function GET(request: NextRequest) {
  const secret = process.env.AUTH_SESSION_SECRET;
  const token = readTelegramSessionCookie(request.headers.get("cookie"));
  const session = secret && token ? verifyTelegramSessionToken(token, secret) : null;

  const response = NextResponse.json(
    session
      ? { authenticated: true, telegramUserId: session.telegramUserId, expiresAt: session.expiresAt }
      : { authenticated: false },
    { headers: { "Cache-Control": "no-store, max-age=0", Pragma: "no-cache", Vary: "Cookie" } }
  );
  if (!session && token) {
    response.headers.append("Set-Cookie", " __Host-bankster_session=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0".trim());
  }
  return response;
}
