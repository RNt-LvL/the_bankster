import pg from "pg";
import { createHmac, timingSafeEqual } from "node:crypto";

const { Pool } = pg;
const MAX_AGE_SECONDS = 86400;
const MAX_FUTURE_SKEW_SECONDS = 30;
const pool = process.env.DATABASE_URL
  ? new Pool({ connectionString: process.env.DATABASE_URL, max: 5, idleTimeoutMillis: 10000 })
  : null;

function json(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store, max-age=0",
      "pragma": "no-cache",
      "x-content-type-options": "nosniff"
    }
  });
}

function safeEqualHex(left, right) {
  if (!/^[a-f0-9]{64}$/i.test(left) || !/^[a-f0-9]{64}$/i.test(right)) return false;
  const a = Buffer.from(left, "hex");
  const b = Buffer.from(right, "hex");
  return a.length === b.length && timingSafeEqual(a, b);
}

/** Independently verify the raw Telegram.WebApp.initData string. */
export function verifyTelegramInitData(raw, botToken, nowSeconds = Math.floor(Date.now() / 1000)) {
  if (typeof raw !== "string" || raw.length < 1 || raw.length > 8192) return null;
  if (typeof botToken !== "string" || botToken.length < 20) return null;
  const params = new URLSearchParams(raw);
  const suppliedHash = params.get("hash");
  if (!suppliedHash || params.getAll("hash").length !== 1) return null;
  const pairs = [];
  for (const [key, value] of params.entries()) {
    if (key === "hash") continue;
    if (params.getAll(key).length !== 1) return null;
    pairs.push([key, value]);
  }
  pairs.sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0);
  const dataCheckString = pairs.map(([key, value]) => key + "=" + value).join("\n");
  const secretKey = createHmac("sha256", "WebAppData").update(botToken).digest();
  const expectedHash = createHmac("sha256", secretKey).update(dataCheckString).digest("hex");
  if (!safeEqualHex(suppliedHash, expectedHash)) return null;

  const authDateText = params.get("auth_date");
  if (!authDateText || !/^\d{1,12}$/.test(authDateText)) return null;
  const authDate = Number(authDateText);
  if (!Number.isSafeInteger(authDate) || authDate > nowSeconds + MAX_FUTURE_SKEW_SECONDS ||
      nowSeconds - authDate > MAX_AGE_SECONDS) return null;

  let user;
  try { user = JSON.parse(params.get("user") ?? "null"); } catch { return null; }
  if (!user || !Number.isSafeInteger(user.id) || user.id <= 0 ||
      typeof user.first_name !== "string" || user.first_name.length > 256) return null;

  return {
    id: user.id,
    firstName: user.first_name,
    lastName: typeof user.last_name === "string" ? user.last_name.slice(0, 256) : null,
    username: typeof user.username === "string" ? user.username.slice(0, 64) : null,
    languageCode: typeof user.language_code === "string" ? user.language_code.slice(0, 32) : null,
    authDate
  };
}

async function withRuntimeRole(work) {
  if (!pool) throw new Error("DATABASE_UNAVAILABLE");
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("SET LOCAL ROLE bankster_runtime");
    const result = await work(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    try { await client.query("ROLLBACK"); } catch {}
    throw error;
  } finally {
    client.release();
  }
}

export default {
  async fetch(request) {
    const url = new URL(request.url);
    if (request.method === "GET" && url.pathname === "/health") {
      return json({ ok: true, service: "bankster-api", version: 2, databaseConfigured: Boolean(pool) });
    }
    if (request.method !== "POST" || url.pathname !== "/v1/organizations") {
      return json({ error: "not_found" }, 404);
    }
    const botToken = process.env.TELEGRAM_BOT_TOKEN;
    if (!botToken) return json({ error: "identity_verifier_not_configured" }, 503);
    if (!pool) return json({ error: "database_unavailable" }, 503);
    if (!/^application\/json\s*(?:;|$)/i.test(request.headers.get("content-type") ?? "")) {
      return json({ error: "invalid_content_type" }, 415);
    }
    let body;
    try {
      const rawBody = await request.text();
      if (rawBody.length > 12288) return json({ error: "payload_too_large" }, 413);
      body = JSON.parse(rawBody);
    } catch {
      return json({ error: "invalid_json" }, 400);
    }
    const identity = verifyTelegramInitData(body?.initData, botToken);
    if (!identity) return json({ error: "unauthorized" }, 401);
    try {
      const organizations = await withRuntimeRole(async (client) => {
        const result = await client.query(
          "SELECT organization_id, name, role, joined_at FROM public.list_telegram_user_organizations($1)",
          [identity.id]
        );
        return result.rows.map((row) => ({
          organizationId: row.organization_id,
          name: row.name,
          role: row.role,
          joinedAt: row.joined_at === null ? null : new Date(row.joined_at).toISOString()
        }));
      });
      return json({ data: { identity, organizations } });
    } catch {
      return json({ error: "service_unavailable" }, 503);
    }
  }
};
