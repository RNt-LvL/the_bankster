import { NextRequest, NextResponse } from "next/server";
import { clearTelegramSessionCookie, readTelegramSessionCookie } from "../../../../lib/telegram-session";
import { inspectTelegramSession } from "../../../../lib/server-auth-session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const revalidate = 0;

export async function GET(request: NextRequest) {
  const token = readTelegramSessionCookie(request.headers.get("cookie"));
  const inspection = await inspectTelegramSession(request);
  if (inspection.state === "unavailable") {
    return NextResponse.json({ error: "session_store_unavailable" }, {
      status: 503,
      headers: { "Cache-Control": "no-store, max-age=0", Pragma: "no-cache", Vary: "Cookie" }
    });
  }
  const session = inspection.session;

  const response = NextResponse.json(
    session
      ? { authenticated: true, telegramUserId: session.telegramUserId, expiresAt: session.expiresAt }
      : { authenticated: false },
    { headers: { "Cache-Control": "no-store, max-age=0", Pragma: "no-cache", Vary: "Cookie" } }
  );
  if (!session && token) {
    response.headers.append("Set-Cookie", clearTelegramSessionCookie());
  }
  return response;
}
