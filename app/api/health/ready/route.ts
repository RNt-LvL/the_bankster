import { NextResponse } from "next/server";
import postgres from "postgres";
import { getDatabaseConnectionString } from "../../../../lib/database-url.ts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const revalidate = 0;

/**
 * Dependency-aware readiness probe for the web process.
 * It exposes only boolean readiness signals, never secrets, database URLs,
 * upstream response bodies, or application data.
 */
export async function GET() {
  const headers = {
    "Cache-Control": "no-store, max-age=0",
    Pragma: "no-cache"
  };
  const connectionString = getDatabaseConnectionString();
  const configuration = {
    databaseUrl: Boolean(connectionString),
    authSessionSecret: Boolean(process.env.AUTH_SESSION_SECRET),
    telegramBotToken: Boolean(process.env.TELEGRAM_BOT_TOKEN)
  };

  if (!connectionString) {
    return NextResponse.json({ ready: false, configuration, database: false }, { status: 503, headers });
  }

  let sql: ReturnType<typeof postgres> | null = null;
  let database = false;
  try {
    const parsed = new URL(connectionString);
    if (parsed.protocol !== "postgres:" && parsed.protocol !== "postgresql:") {
      return NextResponse.json({ ready: false, configuration, database: false }, { status: 503, headers });
    }
    sql = postgres(connectionString, {
      max: 1,
      connect_timeout: 5,
      idle_timeout: 1,
      prepare: false,
      ssl: "require"
    });
    await sql`SELECT 1`;
    database = true;
  } catch {
    database = false;
  } finally {
    if (sql) await sql.end({ timeout: 2 }).catch(() => undefined);
  }

  const ready = database && configuration.authSessionSecret && configuration.telegramBotToken;
  return NextResponse.json({ ready, configuration, database }, {
    status: ready ? 200 : 503,
    headers
  });
}
