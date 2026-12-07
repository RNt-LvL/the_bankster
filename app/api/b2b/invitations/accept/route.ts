import { createHash } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { getDatabaseConnectionString } from "../../../../../lib/database-url";
import { inspectTelegramSession } from "../../../../../lib/server-auth-session.ts";
import { isSameOriginRequest } from "../../../../../lib/request-origin.ts";
import { readBoundedJson } from "../../../../../lib/bounded-json.ts";
import { getB2BRepository } from "../../../../../lib/b2b-db.ts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const revalidate = 0;

function json(body: unknown, status = 200) {
  return NextResponse.json(body, { status, headers: { "Cache-Control": "no-store, max-age=0", Pragma: "no-cache", Vary: "Cookie" } });
}

export async function POST(request: NextRequest) {
  if (!isSameOriginRequest(request)) return json({ error: "invalid_origin" }, 403);
  if (!getDatabaseConnectionString()) return json({ error: "storage_not_configured" }, 503);
  const inspection = await inspectTelegramSession(request);
  if (inspection.state === "unavailable") return json({ error: "service_unavailable" }, 503);
  const session = inspection.session;
  if (!session) return json({ error: "unauthenticated" }, 401);
  const parsedBody = await readBoundedJson(request, 2048);
  if (!parsedBody.ok) {
    return parsedBody.reason === "too_large"
      ? json({ error: "payload_too_large" }, 413)
      : json({ error: "invalid_json" }, 400);
  }
  const body = parsedBody.value;
  if (!body || typeof body !== "object" || Array.isArray(body) || Object.keys(body).some((key) => key !== "token")) {
    return json({ error: "invalid_invitation" }, 400);
  }
  const token = (body as Record<string, unknown>).token;
  if (typeof token !== "string" || !/^[A-Za-z0-9_-]{43}$/.test(token)) return json({ error: "invalid_or_expired_invitation" }, 404);
  try {
    const tokenHash = createHash("sha256").update(token).digest("hex");
    const accepted = await getB2BRepository().acceptOrganizationInvitation(session.telegramUserId, tokenHash);
    return accepted ? json({ data: accepted }) : json({ error: "invalid_or_expired_invitation" }, 404);
  } catch {
    return json({ error: "service_unavailable" }, 503);
  }
}
