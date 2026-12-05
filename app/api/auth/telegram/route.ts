import { NextRequest, NextResponse } from "next/server";
import { verifyTelegramWebAppInitData } from "../../../../lib/telegram-auth";
import { createTelegramSessionCookie, createTelegramSessionToken, verifyTelegramSessionToken } from "../../../../lib/telegram-session";
import { persistTelegramSession } from "../../../../lib/active-telegram-session";
import { readBoundedJson } from "../../../../lib/bounded-json";
import { isSameOriginRequest } from "../../../../lib/request-origin";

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

export async function POST(request: NextRequest) {
  if (!isSameOriginRequest(request)) return errorResponse("Cross-origin request rejected.", 403);
  const contentType = request.headers.get("content-type")?.split(";", 1)[0].trim().toLowerCase();
  if (contentType !== "application/json") {
    return errorResponse("Expected application/json.", 415);
  }

  const contentLength = Number(request.headers.get("content-length") ?? "0");
  if (Number.isFinite(contentLength) && contentLength > MAX_BODY_BYTES) {
    return errorResponse("Request body is too large.", 413);
  }

  const parsedBody = await readBoundedJson(request, MAX_BODY_BYTES);
  if (!parsedBody.ok) {
    if (parsedBody.reason === "too_large") return errorResponse("Request body is too large.", 413);
    return errorResponse("Invalid JSON body.", 400);
  }
  const body = parsedBody.value;

  if (typeof body !== "object" || body === null || Array.isArray(body)) {
    return errorResponse("Invalid request body.", 400);
  }
  const initData = (body as Record<string, unknown>).initData;
  if (typeof initData !== "string" || initData.length === 0 || initData.length > 16_384) {
    return errorResponse("Valid Telegram initData is required.", 400);
  }

  const botToken = process.env.TELEGRAM_BOT_TOKEN;
  const sessionSecret = process.env.AUTH_SESSION_SECRET;
  if (!botToken || !sessionSecret || !process.env.DATABASE_URL) {
    return errorResponse("Telegram authentication is not configured on this server.", 503);
  }

  const user = verifyTelegramWebAppInitData(initData, botToken);
  if (!user) return errorResponse("Telegram authentication data is invalid or expired.", 401);
  const initDataParams = new URLSearchParams(initData);
  const telegramInitDataHash = initDataParams.get("hash") ?? "";
  const authDate = Number(initDataParams.get("auth_date"));
  if (!/^[a-f0-9]{64}$/.test(telegramInitDataHash) || !Number.isSafeInteger(authDate) || authDate <= 0) {
    return errorResponse("Telegram authentication data is invalid.", 401);
  }

  const nowSeconds = Math.floor(Date.now() / 1000);
  const token = createTelegramSessionToken(user.id, sessionSecret, nowSeconds, SESSION_TTL_SECONDS);
  const cookie = token ? createTelegramSessionCookie(token, SESSION_TTL_SECONDS) : null;
  const session = token ? verifyTelegramSessionToken(token, sessionSecret, nowSeconds) : null;
  if (!cookie || !token || !session) return errorResponse("Could not create an authenticated session.", 500);
  try {
    const created = await persistTelegramSession(token, session, telegramInitDataHash, authDate);
    if (!created) return errorResponse("Telegram authentication data has already been used.", 401);
  } catch {
    return errorResponse("Authentication storage is temporarily unavailable.", 503);
  }

  const response = NextResponse.json({ authenticated: true }, {
    headers: { "Cache-Control": "no-store, max-age=0", Pragma: "no-cache" }
  });
  response.headers.append("Set-Cookie", cookie);
  return response;
}
