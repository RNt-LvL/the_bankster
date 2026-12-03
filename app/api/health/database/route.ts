import { NextResponse } from "next/server";
import postgres from "postgres";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const revalidate = 0;

/** Checks database connectivity without exposing credentials or application data. */
export async function GET() {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) {
    return NextResponse.json({ configured: false, connected: false }, {
      status: 503,
      headers: { "Cache-Control": "no-store, max-age=0" }
    });
  }

  const sql = postgres(connectionString, {
    max: 1,
    connect_timeout: 8,
    idle_timeout: 1,
    prepare: false,
    ssl: "require"
  });

  try {
    await sql`SELECT 1`;
    return NextResponse.json({ configured: true, connected: true }, {
      headers: { "Cache-Control": "no-store, max-age=0" }
    });
  } catch {
    return NextResponse.json({ configured: true, connected: false }, {
      status: 503,
      headers: { "Cache-Control": "no-store, max-age=0" }
    });
  } finally {
    await sql.end({ timeout: 2 }).catch(() => undefined);
  }
}
