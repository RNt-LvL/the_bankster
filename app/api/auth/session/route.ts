import { NextRequest, NextResponse } from "next/server";
import { clearTelegramSessionCookie } from "../../../../lib/telegram-session";
import { readActiveTelegramSession } from "../../../../lib/active-telegram-session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const revalidate = 0;

export async function GET(request: NextRequest) {
  let session = null;
  try {
    session = await readActiveTelegramSession(request);
  } catch {
    return NextResponse.json({ error: "authentication_unavailable" }, { status: 503, headers: { "Cache-Control": "no-store, max-age=0", Pragma: "no-cache" } });
  }

  const response = NextResponse.json(
    session
      ? { authenticated: true, telegramUserId: session.telegramUserId, expiresAt: session.expiresAt }
      : { authenticated: false },
    { headers: { "Cache-Control": "no-store, max-age=0", Pragma: "no-cache", Vary: "Cookie" } }
  );
  if (!session && request.headers.get("cookie")?.includes("__Host-bankster_session=")) {
    response.headers.append("Set-Cookie", clearTelegramSessionCookie());
  }
  return response;
}
