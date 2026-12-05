import { NextResponse } from "next/server";
import { createTtlSingleFlight } from "../../../../lib/ttl-single-flight";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const revalidate = 0;

type TelegramHealth = {
  configured: boolean;
  reachable: boolean;
  matchesExpectedBot: boolean;
  botUsername: string | null;
};

const healthCache = createTtlSingleFlight<TelegramHealth>(
  30_000,
  (value) => value.reachable
);

// Safe operational check: never return or log the bot token.
// Successful upstream checks are cached briefly and concurrent checks coalesce.
export async function GET() {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  if (!token) {
    return NextResponse.json(
      { configured: false, reachable: false, matchesExpectedBot: false },
      { status: 503, headers: { "Cache-Control": "no-store, max-age=0" } }
    );
  }

  const health = await healthCache.get(async (): Promise<TelegramHealth> => {
    try {
      const response = await fetch(`https://api.telegram.org/bot${token}/getMe`, {
        cache: "no-store",
        signal: AbortSignal.timeout(5000)
      });
      const payload: unknown = await response.json();
      const result = typeof payload === "object" && payload !== null && "result" in payload
        ? (payload as { result?: unknown }).result
        : null;
      const username = typeof result === "object" && result !== null && "username" in result &&
        typeof (result as { username?: unknown }).username === "string"
        ? (result as { username: string }).username
        : null;
      const ok = typeof payload === "object" && payload !== null && "ok" in payload &&
        (payload as { ok?: unknown }).ok === true;
      return {
        configured: true,
        reachable: response.ok && ok,
        matchesExpectedBot: response.ok && ok && username?.toLowerCase() === "bankster_cardbot",
        botUsername: response.ok && ok ? username : null
      };
    } catch {
      return { configured: true, reachable: false, matchesExpectedBot: false, botUsername: null };
    }
  });

  return NextResponse.json(health, {
    status: health.reachable ? 200 : 502,
    headers: { "Cache-Control": "no-store, max-age=0" }
  });
}
