import { NextResponse } from "next/server";
import postgres from "postgres";
import { getDatabaseConnectionString } from "../../../../lib/database-url.ts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const revalidate = 0;

/** Checks database connectivity without exposing credentials or application data. */
export async function GET() {
  const connectionString = getDatabaseConnectionString();
  const headers = { "Cache-Control": "no-store, max-age=0" };

  if (!connectionString) {
    return NextResponse.json({ configured: false, connected: false, reason: "missing_connection_string" }, {
      status: 503,
      headers
    });
  }

  let sql: ReturnType<typeof postgres> | null = null;
  try {
    const parsed = new URL(connectionString);
    if (parsed.protocol !== "postgres:" && parsed.protocol !== "postgresql:") {
      return NextResponse.json({ configured: true, connected: false, reason: "invalid_connection_string" }, {
        status: 503,
        headers
      });
    }

    sql = postgres(connectionString, {
      max: 1,
      connect_timeout: 8,
      idle_timeout: 1,
      prepare: false,
      ssl: "require"
    });

    await sql`SELECT 1`;
    return NextResponse.json({ configured: true, connected: true }, { headers });
  } catch (error) {
    const invalidUrl = error instanceof TypeError && error.message === "Invalid URL";
    return NextResponse.json({
      configured: true,
      connected: false,
      reason: invalidUrl ? "invalid_connection_string" : "connection_failed"
    }, {
      status: 503,
      headers
    });
  } finally {
    if (sql) await sql.end({ timeout: 2 }).catch(() => undefined);
  }
}
