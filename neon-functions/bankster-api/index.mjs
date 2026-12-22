import pg from "pg";
import { verifyTelegramInitData } from "./telegram-initdata.mjs";

const { Pool } = pg;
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
