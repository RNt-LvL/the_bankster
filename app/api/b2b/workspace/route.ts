import { NextRequest, NextResponse } from "next/server";
import { getB2BRepository } from "../../../../lib/b2b-db";
import { readTelegramSessionCookie, verifyTelegramSessionToken } from "../../../../lib/telegram-session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const revalidate = 0;

function response(body: unknown, status = 200) {
  return NextResponse.json(body, { status, headers: { "Cache-Control": "no-store, max-age=0", Pragma: "no-cache", Vary: "Cookie" } });
}

export async function GET(request: NextRequest) {
  const secret = process.env.AUTH_SESSION_SECRET;
  const token = readTelegramSessionCookie(request.headers.get("cookie"));
  const session = secret && token ? verifyTelegramSessionToken(token, secret) : null;
  if (!session) return response({ error: "unauthenticated" }, 401);
  if (!process.env.DATABASE_URL) return response({ error: "storage_not_configured" }, 503);
  try {
    const repository = getB2BRepository();
    const workspace = await repository.ensureTelegramWorkspace(session.telegramUserId);
    const requestedOrganizationId = request.nextUrl.searchParams.get("organizationId");
    if (requestedOrganizationId) {
      const memberships = await repository.listUserOrganizations(session.telegramUserId);
      const selected = memberships.find((item) => item.organizationId === requestedOrganizationId);
      if (!selected) return response({ error: "organization_not_found" }, 404);
      return response({ organizationId: selected.organizationId, organizationName: selected.name, role: selected.role });
    }
    const memberships = await repository.listUserOrganizations(session.telegramUserId);
    const selected = memberships.find((item) => item.organizationId === workspace.organizationId);
    return response({ organizationId: workspace.organizationId, organizationName: selected?.name ?? "My organization", role: selected?.role ?? "owner" });
  } catch {
    return response({ error: "service_unavailable" }, 503);
  }
}
