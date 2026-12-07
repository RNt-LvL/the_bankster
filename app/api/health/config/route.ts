import { NextResponse } from "next/server";
import { getDatabaseConnectionString } from "../../../../lib/database-url.ts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const revalidate = 0;

// Deliberately expose presence flags only. Never return environment values.
export async function GET() {
  return NextResponse.json(
    {
      telegramBotTokenConfigured: Boolean(process.env.TELEGRAM_BOT_TOKEN),
      authSessionSecretConfigured: Boolean(process.env.AUTH_SESSION_SECRET),
      databaseUrlConfigured: Boolean(getDatabaseConnectionString()),
      banksterRuntimeDatabaseUrlConfigured: Boolean(process.env.BANKSTER_DATABASE_URL)
    },
    {
      headers: {
        "Cache-Control": "no-store, max-age=0",
        Pragma: "no-cache"
      }
    }
  );
}
