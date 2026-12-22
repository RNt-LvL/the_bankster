import pg from "pg";
import { verifyTelegramInitData } from "./telegram-initdata.mjs";

const { Pool } = pg;
const pool = process.env.BANKSTER_DATABASE_URL
  ? new Pool({ connectionString: process.env.BANKSTER_DATABASE_URL, max: 5, idleTimeoutMillis: 10000 })
  : null;
const ROLE_ACTIONS = Object.freeze({
  owner: new Set(["read", "manage_customers", "manage_invoices", "manage_members", "transfer_ownership"]),
  admin: new Set(["read", "manage_customers", "manage_invoices", "manage_members"]),
  accountant: new Set(["read", "manage_invoices"]),
  viewer: new Set(["read"])
});
const ORG_ID = /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/;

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

async function withTransaction(work) {
  if (!pool) throw new Error("DATABASE_UNAVAILABLE");
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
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

async function listUserOrganizations(client, telegramUserId) {
  const result = await client.query(
    "SELECT organization_id, name, role, joined_at FROM public.list_telegram_user_organizations($1)",
    [telegramUserId]
  );
  return result.rows.map((row) => ({
    organizationId: row.organization_id,
    name: row.name,
    role: row.role,
    joinedAt: row.joined_at === null ? null : new Date(row.joined_at).toISOString()
  }));
}

async function setTenantContext(client, telegramUserId, organizationId) {
  if (typeof organizationId !== "string" || !ORG_ID.test(organizationId)) {
    return { error: "invalid_organization", status: 400 };
  }
  const organizations = await listUserOrganizations(client, telegramUserId);
  const membership = organizations.find((item) => item.organizationId === organizationId);
  if (!membership) return { error: "organization_not_found", status: 404 };
  await client.query("SELECT set_config('app.current_organization_id', $1, true)", [organizationId]);
  const actor = await client.query(
    "SELECT id FROM public.app_users WHERE auth_subject = $1 LIMIT 1",
    ["telegram:" + telegramUserId]
  );
  if (!actor.rows[0]) return { error: "organization_not_found", status: 404 };
  return { membership, actorUserId: actor.rows[0].id };
}

function allowed(role, action) {
  return Boolean(ROLE_ACTIONS[role]?.has(action));
}

async function readB2B(route, query, identity) {
  if (route === "b2bOrganizations") {
    return withTransaction(async (client) => ({
      data: await listUserOrganizations(client, identity.id)
    }));
  }

  if (route === "b2bWorkspace") {
    return withTransaction(async (client) => {
      const organizations = await listUserOrganizations(client, identity.id);
      const requested = typeof query.organizationId === "string" ? query.organizationId : "";
      const selected = requested
        ? organizations.find((item) => item.organizationId === requested)
        : organizations[0];
      if (!selected) return { status: 404, payload: { error: "organization_not_found" } };
      return { data: {
        organizationId: selected.organizationId,
        organizationName: selected.name,
        role: selected.role
      }};
    });
  }

  const organizationId = typeof query.organizationId === "string" ? query.organizationId : "";
  return withTransaction(async (client) => {
    const access = await setTenantContext(client, identity.id, organizationId);
    if (access.error) return { status: access.status, payload: { error: access.error } };
    if (!allowed(access.membership.role, "read")) {
      return { status: 403, payload: { error: "forbidden" } };
    }

    if (route === "b2bCustomers") {
      const result = await client.query(
        "SELECT id, name, email, created_at FROM public.business_customers ORDER BY created_at DESC, id LIMIT 500"
      );
      return { data: result.rows.map((row) => ({
        id: row.id, name: row.name, email: row.email,
        createdAt: new Date(row.created_at).toISOString()
      })) };
    }

    if (route === "b2bInvoices") {
      const result = await client.query(
        "SELECT id, customer_id, amount::text AS amount, currency, status, description, due_date, created_at FROM public.business_invoices ORDER BY created_at DESC, id LIMIT 500"
      );
      return { data: result.rows.map((row) => ({
        id: row.id, customerId: row.customer_id, amount: row.amount,
        currency: row.currency, status: row.status, description: row.description,
        dueDate: row.due_date === null ? null : String(row.due_date).slice(0, 10),
        createdAt: new Date(row.created_at).toISOString()
      })) };
    }

    if (route === "b2bMembers") {
      const result = await client.query(
        "SELECT m.user_id, u.display_name, u.email, m.role, m.joined_at FROM public.organization_memberships m INNER JOIN public.app_users u ON u.id = m.user_id ORDER BY CASE m.role WHEN 'owner' THEN 0 WHEN 'admin' THEN 1 WHEN 'accountant' THEN 2 ELSE 3 END, m.joined_at ASC"
      );
      return { data: result.rows.map((row) => ({
        userId: row.user_id, displayName: row.display_name, email: row.email,
        role: row.role, joinedAt: row.joined_at === null ? null : new Date(row.joined_at).toISOString()
      })) };
    }

    if (route === "b2bAudit") {
      const rawLimit = query.limit === undefined ? "100" : String(query.limit);
      const limit = Number(rawLimit);
      if (!Number.isSafeInteger(limit) || limit < 1 || limit > 1000) {
        return { status: 400, payload: { error: "invalid_limit" } };
      }
      const result = await client.query(
        "SELECT id, actor_user_id, event_type, subject_type, subject_id, created_at FROM public.organization_audit_events ORDER BY created_at DESC, id DESC LIMIT $1",
        [limit]
      );
      return { data: result.rows.map((row) => ({
        id: row.id, actorUserId: row.actor_user_id, eventType: row.event_type,
        subjectType: row.subject_type, subjectId: row.subject_id,
        createdAt: new Date(row.created_at).toISOString()
      })) };
    }

    return { status: 501, payload: { error: "endpoint_not_migrated" } };
  });
}

async function handleRead(request, body, botToken) {
  if (!/^application\/json\s*(?:;|$)/i.test(request.headers.get("content-type") ?? "")) {
    return json({ error: "invalid_content_type" }, 415);
  }
  if (typeof botToken !== "string" || botToken.length < 20) {
    return json({ error: "identity_verifier_not_configured" }, 503);
  }
  const identity = verifyTelegramInitData(body?.initData, botToken);
  if (!identity) return json({ error: "unauthorized" }, 401);
  const route = body?.route;
  const query = body?.query && typeof body.query === "object" && !Array.isArray(body.query) ? body.query : {};
  if (!["b2bOrganizations", "b2bWorkspace", "b2bCustomers", "b2bInvoices", "b2bMembers", "b2bAudit"].includes(route)) {
    return json({ error: "route_not_supported" }, 404);
  }
  try {
    const result = await readB2B(route, query, identity);
    const status = Number.isInteger(result.status) ? result.status : 200;
    const payload = result.payload ?? result;
    if (status >= 200 && status < 300 && payload && typeof payload === "object" && !Array.isArray(payload)) {
      payload.identity = { telegramUserId: identity.id };
    }
    return json(payload, status);
  } catch {
    return json({ error: "service_unavailable" }, 503);
  }
}

export default {
  async fetch(request) {
    const url = new URL(request.url);
    if (request.method === "GET" && url.pathname === "/health") {
      return json({ ok: true, service: "bankster-api", version: 3, databaseConfigured: Boolean(pool) });
    }
    if (request.method === "POST" && url.pathname === "/v1/b2b/read") {
      let body;
      try {
        const rawBody = await request.text();
        if (rawBody.length > 12288) return json({ error: "payload_too_large" }, 413);
        body = JSON.parse(rawBody);
      } catch {
        return json({ error: "invalid_json" }, 400);
      }
      return handleRead(request, body, process.env.TELEGRAM_BOT_TOKEN);
    }
    return json({ error: "not_found" }, 404);
  }
};
