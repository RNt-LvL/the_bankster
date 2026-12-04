import { NextRequest, NextResponse } from "next/server";
import { clearTelegramSessionCookie } from "../../../../lib/telegram-session";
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

  const response = NextResponse.json({ authenticated: false }, {
    headers: { "Cache-Control": "no-store, max-age=0", Pragma: "no-cache" }
  });
  response.headers.append("Set-Cookie", clearTelegramSessionCookie());
  return response;
}
