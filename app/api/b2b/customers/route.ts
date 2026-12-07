import { NextRequest, NextResponse } from "next/server";
import { getDatabaseConnectionString } from "../../../../lib/database-url";
import { createB2BRouteHandlers } from "../../../../lib/b2b-api";
import { getB2BRepository } from "../../../../lib/b2b-db";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const revalidate = 0;

function handlers() {
  const secret = process.env.AUTH_SESSION_SECRET;
  if (!secret || !getDatabaseConnectionString()) return null;
  return createB2BRouteHandlers({ repository: getB2BRepository(), sessionSecret: secret });
}
function unavailable() {
  return NextResponse.json({ error: "storage_not_configured" }, {
    status: 503, headers: { "Cache-Control": "no-store, max-age=0", Pragma: "no-cache" }
  });
}
export async function GET(request: NextRequest) {
  try { const api = handlers(); return api ? api.customers(request) : unavailable(); }
  catch { return unavailable(); }
}
export async function POST(request: NextRequest) {
  try { const api = handlers(); return api ? api.customers(request) : unavailable(); }
  catch { return unavailable(); }
}

export async function PATCH(request: NextRequest) {
  try { const api = handlers(); return api ? api.customers(request) : unavailable(); }
  catch { return unavailable(); }
}

export async function DELETE(request: NextRequest) {
  try { const api = handlers(); return api ? api.customers(request) : unavailable(); }
  catch { return unavailable(); }
}
