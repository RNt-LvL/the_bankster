import { NextRequest, NextResponse } from "next/server";
import { getB2BRepository } from "../../../../lib/b2b-db";
import { readTelegramSessionCookie, verifyTelegramSessionToken } from "../../../../lib/telegram-session";
import { isSameOriginRequest } from "../../../../lib/request-origin";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const revalidate = 0;

function response(body: unknown, status = 200) {
  return NextResponse.json(body, { status, headers: { "Cache-Control": "no-store, max-age=0", Pragma: "no-cache", Vary: "Cookie" } });
}

function authenticatedSession(request: NextRequest) {
  const secret = process.env.AUTH_SESSION_SECRET;
  const token = readTelegramSessionCookie(request.headers.get("cookie"));
  return secret && token ? verifyTelegramSessionToken(token, secret) : null;
}

export async function GET(request: NextRequest) {
  const session = authenticatedSession(request);
  if (!session) return response({ error: "unauthenticated" }, 401);
  if (!process.env.DATABASE_URL) return response({ error: "storage_not_configured" }, 503);
  try {
    const repository = getB2BRepository();
    const requestedOrganizationId = request.nextUrl.searchParams.get("organizationId");
    const memberships = await repository.listUserOrganizations(session.telegramUserId);
    const selected = requestedOrganizationId
      ? memberships.find((item) => item.organizationId === requestedOrganizationId)
      : memberships[0];
    if (!selected) return response({ error: "organization_not_found" }, 404);
    return response({ organizationId: selected.organizationId, organizationName: selected.name, role: selected.role });
  } catch {
    return response({ error: "service_unavailable" }, 503);
  }
}

/** Workspace bootstrap is a write and therefore requires a same-origin POST. */
export async function POST(request: NextRequest) {
  if (!isSameOriginRequest(request)) return response({ error: "invalid_origin" }, 403);
  const session = authenticatedSession(request);
  if (!session) return response({ error: "unauthenticated" }, 401);
  if (!process.env.DATABASE_URL) return response({ error: "storage_not_configured" }, 503);
  try {
    const repository = getB2BRepository();
    const workspace = await repository.ensureTelegramWorkspace(session.telegramUserId);
    const memberships = await repository.listUserOrganizations(session.telegramUserId);
    const selected = memberships.find((item) => item.organizationId === workspace.organizationId);
    if (!selected) return response({ error: "organization_not_found" }, 404);
    return response({ organizationId: selected.organizationId, organizationName: selected.name, role: selected.role });
  } catch {
    return response({ error: "service_unavailable" }, 503);
  }
}
