import { NextRequest, NextResponse } from "next/server";
import { verifyTelegramWebAppInitData } from "../../../../lib/telegram-auth";
import { createTelegramSessionCookie, createTelegramSessionToken } from "../../../../lib/telegram-session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const revalidate = 0;

const SESSION_TTL_SECONDS = 60 * 60;
const MAX_BODY_BYTES = 20_000;

function errorResponse(message: string, status: number) {
  return NextResponse.json({ error: message }, {
    status,
    headers: { "Cache-Control": "no-store, max-age=0", Pragma: "no-cache" }
  });
}

function isSameOrigin(request: NextRequest): boolean {
  const origin = request.headers.get("origin");
  if (!origin || origin !== request.nextUrl.origin) return false;
  const fetchSite = request.headers.get("sec-fetch-site");
  return fetchSite === null || fetchSite === "same-origin" || fetchSite === "none";
}

export async function POST(request: NextRequest) {
  if (!isSameOrigin(request)) return errorResponse("Cross-origin request rejected.", 403);
  if (!request.headers.get("content-type")?.toLowerCase().startsWith("application/json")) {
    return errorResponse("Expected application/json.", 415);
  }

  const contentLength = Number(request.headers.get("content-length") ?? "0");
  if (Number.isFinite(contentLength) && contentLength > MAX_BODY_BYTES) {
    return errorResponse("Request body is too large.", 413);
  }

  let body: unknown;
  try {
    const raw = await request.text();
    if (Buffer.byteLength(raw, "utf8") > MAX_BODY_BYTES) return errorResponse("Request body is too large.", 413);
    body = JSON.parse(raw);
  } catch {
    return errorResponse("Invalid JSON body.", 400);
  }

  if (typeof body !== "object" || body === null || Array.isArray(body)) {
    return errorResponse("Invalid request body.", 400);
  }
  const initData = (body as Record<string, unknown>).initData;
  if (typeof initData !== "string" || initData.length === 0 || initData.length > 16_384) {
    return errorResponse("Valid Telegram initData is required.", 400);
  }

  const botToken = process.env.TELEGRAM_BOT_TOKEN;
  const sessionSecret = process.env.AUTH_SESSION_SECRET;
  if (!botToken || !sessionSecret) {
    return errorResponse("Telegram authentication is not configured on this server.", 503);
  }

  const user = verifyTelegramWebAppInitData(initData, botToken);
  if (!user) return errorResponse("Telegram authentication data is invalid or expired.", 401);

  const nowSeconds = Math.floor(Date.now() / 1000);
  const token = createTelegramSessionToken(user.id, sessionSecret, nowSeconds, SESSION_TTL_SECONDS);
  const cookie = token ? createTelegramSessionCookie(token, SESSION_TTL_SECONDS) : null;
  if (!cookie) return errorResponse("Could not create an authenticated session.", 500);

  const response = NextResponse.json({ authenticated: true }, {
    headers: { "Cache-Control": "no-store, max-age=0", Pragma: "no-cache" }
  });
  response.headers.append("Set-Cookie", cookie);
  return response;
}
