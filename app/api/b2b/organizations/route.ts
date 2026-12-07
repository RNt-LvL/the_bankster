import { NextRequest, NextResponse } from "next/server";
import { getDatabaseConnectionString } from "../../../../lib/database-url";
import { getB2BRepository } from "../../../../lib/b2b-db";
import { inspectTelegramSession } from "../../../../lib/server-auth-session.ts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const revalidate = 0;

function response(body: unknown, status = 200) {
  return NextResponse.json(body, { status, headers: { "Cache-Control": "no-store, max-age=0", Pragma: "no-cache", Vary: "Cookie" } });
}

export async function GET(request: NextRequest) {
  const inspection = await inspectTelegramSession(request);
  if (inspection.state === "unavailable") return response({ error: "service_unavailable" }, 503);
  const session = inspection.session;
  if (!session) return response({ error: "unauthenticated" }, 401);
  if (!getDatabaseConnectionString()) return response({ error: "storage_not_configured" }, 503);
  try {
    const organizations = await getB2BRepository().listUserOrganizations(session.telegramUserId);
    return response({ data: organizations });
  } catch {
    return response({ error: "service_unavailable" }, 503);
  }
}
