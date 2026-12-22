import pg from "pg";
import { createHash, randomBytes, randomUUID } from "node:crypto";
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
      return {
        organizationId: selected.organizationId,
        organizationName: selected.name,
        role: selected.role
      };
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

    if (route === "b2bInvitations") {
      if (!allowed(access.membership.role, "manage_members")) {
        return { status: 403, payload: { error: "forbidden" } };
      }
      const result = await client.query(
        "SELECT id, role, created_at, expires_at, accepted_at, revoked_at FROM public.organization_invitations ORDER BY created_at DESC LIMIT 100"
      );
      return { data: result.rows.map((row) => ({
        id: row.id, role: row.role,
        createdAt: new Date(row.created_at).toISOString(),
        expiresAt: new Date(row.expires_at).toISOString(),
        status: row.accepted_at !== null ? "accepted"
          : row.revoked_at !== null ? "revoked"
          : new Date(row.expires_at).getTime() <= Date.now() ? "expired"
          : "active"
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

function isPlainRecord(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function hasOnlyKeys(value, allowedKeys) {
  return isPlainRecord(value) && Object.keys(value).every((key) => allowedKeys.includes(key));
}

function normalizeCustomerInput(value) {
  if (!hasOnlyKeys(value, ["name", "email"]) || typeof value.name !== "string" || typeof value.email !== "string") return null;
  const name = value.name.trim();
  const email = value.email.trim().toLowerCase();
  if (name.length < 1 || name.length > 200 || /[\u0000-\u001f\u007f]/.test(name)) return null;
  if (email.length < 3 || email.length > 320 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return null;
  return { name, email };
}

function normalizeInvoiceInput(value) {
  if (!hasOnlyKeys(value, ["customerId", "amount", "currency", "description", "dueDate"])) return null;
  if (typeof value.customerId !== "string" || !ORG_ID.test(value.customerId)) return null;
  if (typeof value.amount !== "string" || !/^(?:0|[1-9]\d{0,12})(?:\.\d{1,9})?$/.test(value.amount)) return null;
  const [whole, fraction = ""] = value.amount.split(".");
  const nano = BigInt(whole) * 1000000000n + BigInt((fraction + "000000000").slice(0, 9));
  if (nano <= 0n || nano > 1000000000000n * 1000000000n) return null;
  if (value.currency !== "USDT" && value.currency !== "TON") return null;
  if (value.description !== undefined && value.description !== null && typeof value.description !== "string") return null;
  const description = typeof value.description === "string" ? value.description.trim() : null;
  if (description !== null && (description.length > 2000 || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(description))) return null;
  if (value.dueDate !== undefined && value.dueDate !== null && typeof value.dueDate !== "string") return null;
  const dueDate = typeof value.dueDate === "string" ? value.dueDate : null;
  if (dueDate !== null) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dueDate)) return null;
    const year = Number(dueDate.slice(0, 4)), month = Number(dueDate.slice(5, 7)), day = Number(dueDate.slice(8, 10));
    const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
    const days = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
    if (month < 1 || month > 12 || day < 1 || day > days[month - 1]) return null;
  }
  return { customerId: value.customerId, amount: value.amount, currency: value.currency, description, dueDate };
}

async function requireActorRole(client, organizationId, actorUserId, expectedRole, allowedRoles) {
  const result = await client.query(
    "SELECT role FROM public.organization_memberships WHERE organization_id = $1 AND user_id = $2 FOR UPDATE",
    [organizationId, actorUserId]
  );
  const actual = result.rows[0]?.role;
  if (!actual || actual !== expectedRole || !allowedRoles.includes(actual)) return false;
  return true;
}

async function insertAudit(client, organizationId, actorUserId, eventType, subjectType, subjectId, metadata = {}) {
  await client.query(
    "INSERT INTO public.organization_audit_events (id, organization_id, actor_user_id, event_type, subject_type, subject_id, metadata) VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb)",
    [randomUUID(), organizationId, actorUserId, eventType, subjectType, subjectId, JSON.stringify(metadata)]
  );
}

async function writeB2B(route, method, query, body, identity) {
  if (route === "b2bWorkspace" && method === "POST") {
    return withTransaction(async (client) => {
      const result = await client.query(
        "SELECT user_id, organization_id FROM public.ensure_telegram_workspace($1)",
        [identity.id]
      );
      const row = result.rows[0];
      if (!row) return { status: 503, payload: { error: "workspace_bootstrap_failed" } };
      const organizations = await listUserOrganizations(client, identity.id);
      const selected = organizations.find((item) => item.organizationId === row.organization_id);
      if (!selected) return { status: 503, payload: { error: "workspace_bootstrap_failed" } };
      return { organizationId: selected.organizationId, organizationName: selected.name, role: selected.role };
    });
  }

  if (route === "b2bAcceptInvitation" && method === "POST") {
    if (!hasOnlyKeys(body, ["token"]) || typeof body.token !== "string" || !/^[A-Za-z0-9_-]{43}$/.test(body.token)) {
      return { status: 404, payload: { error: "invalid_or_expired_invitation" } };
    }
    const tokenHash = createHash("sha256").update(body.token).digest("hex");
    return withTransaction(async (client) => {
      const result = await client.query(
        "SELECT organization_id, role FROM public.accept_organization_invitation($1, $2)",
        [identity.id, tokenHash]
      );
      const row = result.rows[0];
      return row
        ? { data: { organizationId: row.organization_id, role: row.role } }
        : { status: 404, payload: { error: "invalid_or_expired_invitation" } };
    });
  }

  const organizationId = typeof body?.organizationId === "string"
    ? body.organizationId
    : typeof query.organizationId === "string" ? query.organizationId : "";
  if (route === "b2bInvitations" && method === "POST" && !organizationId) {
    return { status: 400, payload: { error: "invalid_invitation" } };
  }
  if (route === "b2bTransferOwnership" && !organizationId) {
    return { status: 400, payload: { error: "invalid_organization" } };
  }

  return withTransaction(async (client) => {
    const access = await setTenantContext(client, identity.id, organizationId);
    if (access.error) return { status: access.status, payload: { error: access.error } };
    const role = access.membership.role;
    const actorUserId = access.actorUserId;

    if (route === "b2bCustomers" && method === "POST") {
      const customer = normalizeCustomerInput(body);
      if (!customer) return { status: 400, payload: { error: "invalid_customer" } };
      if (!await requireActorRole(client, organizationId, actorUserId, role, ["owner", "admin"])) {
        return { status: 403, payload: { error: "insufficient_role" } };
      }
      const result = await client.query(
        "INSERT INTO public.business_customers (id, organization_id, name, email, created_by_user_id) VALUES ($1, $2, $3, $4, $5) ON CONFLICT DO NOTHING RETURNING id, name, email, created_at",
        [randomUUID(), organizationId, customer.name, customer.email, actorUserId]
      );
      const row = result.rows[0];
      if (!row) return { status: 400, payload: { error: "customer_email_conflict" } };
      await insertAudit(client, organizationId, actorUserId, "customer.created", "customer", row.id);
      return { status: 201, data: { id: row.id, name: row.name, email: row.email, createdAt: new Date(row.created_at).toISOString() } };
    }

    if (route === "b2bCustomers" && method === "PATCH") {
      if (!hasOnlyKeys(body, ["customerId", "name", "email"]) || typeof body.customerId !== "string" || !ORG_ID.test(body.customerId)) {
        return { status: 400, payload: { error: "invalid_customer" } };
      }
      const customer = normalizeCustomerInput({ name: body.name, email: body.email });
      if (!customer) return { status: 400, payload: { error: "invalid_customer" } };
      if (!await requireActorRole(client, organizationId, actorUserId, role, ["owner", "admin"])) {
        return { status: 403, payload: { error: "insufficient_role" } };
      }
      await client.query("SAVEPOINT customer_update");
      let result;
      try {
        result = await client.query(
          "UPDATE public.business_customers SET name = $3, email = $4, updated_at = now() WHERE organization_id = $1 AND id = $2 AND NOT EXISTS (SELECT 1 FROM public.business_customers other WHERE other.organization_id = $1 AND lower(other.email) = lower($4) AND other.id <> $2) RETURNING id, name, email, created_at",
          [organizationId, body.customerId, customer.name, customer.email]
        );
        await client.query("RELEASE SAVEPOINT customer_update");
      } catch (error) {
        await client.query("ROLLBACK TO SAVEPOINT customer_update");
        await client.query("RELEASE SAVEPOINT customer_update");
        if (error?.code === "23505") return { status: 400, payload: { error: "customer_email_conflict" } };
        throw error;
      }
      const row = result.rows[0];
      if (!row) {
        const existing = await client.query("SELECT id FROM public.business_customers WHERE organization_id = $1 AND id = $2 LIMIT 1", [organizationId, body.customerId]);
        return existing.rows[0]
          ? { status: 400, payload: { error: "customer_email_conflict" } }
          : { status: 404, payload: { error: "customer_not_found" } };
      }
      await insertAudit(client, organizationId, actorUserId, "customer.updated", "customer", row.id);
      return { data: { id: row.id, name: row.name, email: row.email, createdAt: new Date(row.created_at).toISOString() } };
    }

    if (route === "b2bCustomers" && method === "DELETE") {
      if (!hasOnlyKeys(body, ["customerId"]) || typeof body.customerId !== "string" || !ORG_ID.test(body.customerId)) {
        return { status: 400, payload: { error: "invalid_customer" } };
      }
      if (!await requireActorRole(client, organizationId, actorUserId, role, ["owner", "admin"])) {
        return { status: 403, payload: { error: "insufficient_role" } };
      }
      const current = await client.query(
        "SELECT id FROM public.business_customers WHERE organization_id = $1 AND id = $2 FOR UPDATE",
        [organizationId, body.customerId]
      );
      if (!current.rows[0]) return { status: 404, payload: { error: "customer_not_found" } };
      const linked = await client.query(
        "SELECT id FROM public.business_invoices WHERE organization_id = $1 AND customer_id = $2 LIMIT 1",
        [organizationId, body.customerId]
      );
      if (linked.rows[0]) return { status: 409, payload: { error: "customer_has_invoices" } };
      await client.query("DELETE FROM public.business_customers WHERE organization_id = $1 AND id = $2", [organizationId, body.customerId]);
      await insertAudit(client, organizationId, actorUserId, "customer.deleted", "customer", body.customerId);
      return { data: { deleted: true } };
    }

    if (route === "b2bInvoices" && method === "POST") {
      const invoice = normalizeInvoiceInput(body);
      if (!invoice) return { status: 400, payload: { error: "invalid_invoice" } };
      if (!await requireActorRole(client, organizationId, actorUserId, role, ["owner", "admin", "accountant"])) {
        return { status: 403, payload: { error: "insufficient_role" } };
      }
      const customer = await client.query(
        "SELECT id FROM public.business_customers WHERE id = $1 AND organization_id = $2 FOR KEY SHARE",
        [invoice.customerId, organizationId]
      );
      if (!customer.rows[0]) return { status: 404, payload: { error: "customer_not_found" } };
      const result = await client.query(
        "INSERT INTO public.business_invoices (id, organization_id, customer_id, amount, currency, status, description, due_date, created_by_user_id) VALUES ($1, $2, $3, $4::numeric, $5, 'draft', $6, $7::date, $8) RETURNING id, customer_id, amount::text AS amount, currency, status, description, due_date::text AS due_date, created_at",
        [randomUUID(), organizationId, invoice.customerId, invoice.amount, invoice.currency, invoice.description, invoice.dueDate, actorUserId]
      );
      const row = result.rows[0];
      await insertAudit(client, organizationId, actorUserId, "invoice.created", "invoice", row.id);
      return { status: 201, data: {
        id: row.id, customerId: row.customer_id, amount: row.amount, currency: row.currency,
        status: row.status, description: row.description, dueDate: row.due_date,
        createdAt: new Date(row.created_at).toISOString()
      }};
    }

    if (route === "b2bInvoices" && method === "PATCH") {
      if (!hasOnlyKeys(body, ["invoiceId"]) || typeof body.invoiceId !== "string" || !ORG_ID.test(body.invoiceId)) {
        return { status: 400, payload: { error: "invalid_invoice_id" } };
      }
      if (!await requireActorRole(client, organizationId, actorUserId, role, ["owner", "admin", "accountant"])) {
        return { status: 403, payload: { error: "insufficient_role" } };
      }
      const current = await client.query(
        "SELECT status FROM public.business_invoices WHERE organization_id = $1 AND id = $2 FOR UPDATE",
        [organizationId, body.invoiceId]
      );
      if (current.rows[0]?.status !== "draft") return { status: 404, payload: { error: "invoice_not_found_or_not_draft" } };
      const updated = await client.query(
        "UPDATE public.business_invoices SET status = 'void', updated_at = now() WHERE organization_id = $1 AND id = $2 AND status = 'draft' RETURNING id, customer_id, amount::text AS amount, currency, status, description, due_date::text AS due_date, created_at",
        [organizationId, body.invoiceId]
      );
      const row = updated.rows[0];
      if (!row) return { status: 404, payload: { error: "invoice_not_found_or_not_draft" } };
      await insertAudit(client, organizationId, actorUserId, "invoice.voided", "invoice", row.id);
      return { data: {
        id: row.id, customerId: row.customer_id, amount: row.amount, currency: row.currency,
        status: row.status, description: row.description, dueDate: row.due_date,
        createdAt: new Date(row.created_at).toISOString()
      }};
    }

    if (route === "b2bMembers" && method === "PATCH") {
      if (!hasOnlyKeys(body, ["userId", "role"]) || typeof body.userId !== "string" || !ORG_ID.test(body.userId) ||
          !["admin", "accountant", "viewer"].includes(body.role)) {
        return { status: 400, payload: { error: "invalid_member_role" } };
      }
      if (body.userId === actorUserId) return { status: 400, payload: { error: "cannot_change_own_role" } };
      if (!await requireActorRole(client, organizationId, actorUserId, role, ["owner", "admin"])) {
        return { status: 403, payload: { error: "insufficient_role" } };
      }
      const current = await client.query(
        "SELECT role FROM public.organization_memberships WHERE organization_id = $1 AND user_id = $2 FOR UPDATE",
        [organizationId, body.userId]
      );
      const previousRole = current.rows[0]?.role;
      if (!previousRole || previousRole === "owner") return { status: 404, payload: { error: "member_not_found_or_not_editable" } };
      if (role === "admin" && (previousRole === "admin" || body.role === "admin")) {
        return { status: 403, payload: { error: "insufficient_role" } };
      }
      const updated = await client.query(
        "UPDATE public.organization_memberships SET role = $3 WHERE organization_id = $1 AND user_id = $2 RETURNING user_id, role, joined_at",
        [organizationId, body.userId, body.role]
      );
      const member = updated.rows[0];
      const user = await client.query("SELECT display_name, email FROM public.app_users WHERE id = $1 LIMIT 1", [body.userId]);
      await insertAudit(client, organizationId, actorUserId, "member.role_updated", "membership", body.userId, { previous_role: previousRole, new_role: body.role });
      return { data: {
        userId: member.user_id, displayName: user.rows[0]?.display_name ?? null,
        email: user.rows[0]?.email ?? null, role: member.role,
        joinedAt: member.joined_at === null ? null : new Date(member.joined_at).toISOString()
      }};
    }

    if (route === "b2bMembers" && method === "DELETE") {
      if (!hasOnlyKeys(body, ["userId"]) || typeof body.userId !== "string" || !ORG_ID.test(body.userId)) {
        return { status: 400, payload: { error: "invalid_member" } };
      }
      if (body.userId === actorUserId) return { status: 400, payload: { error: "cannot_remove_self" } };
      if (!await requireActorRole(client, organizationId, actorUserId, role, ["owner", "admin"])) {
        return { status: 403, payload: { error: "insufficient_role" } };
      }
      const target = await client.query(
        "SELECT role FROM public.organization_memberships WHERE organization_id = $1 AND user_id = $2 FOR UPDATE",
        [organizationId, body.userId]
      );
      const previousRole = target.rows[0]?.role;
      if (!previousRole || previousRole === "owner") return { status: 404, payload: { error: "member_not_found_or_not_removable" } };
      if (role === "admin" && previousRole === "admin") return { status: 403, payload: { error: "insufficient_role" } };
      await client.query("DELETE FROM public.organization_memberships WHERE organization_id = $1 AND user_id = $2 AND role <> 'owner'", [organizationId, body.userId]);
      await insertAudit(client, organizationId, actorUserId, "member.removed", "membership", body.userId);
      return { data: { removed: true } };
    }

    if (route === "b2bInvitations" && method === "POST") {
      if (!hasOnlyKeys(body, ["organizationId", "role"]) || !["admin", "accountant", "viewer"].includes(body.role)) {
        return { status: 400, payload: { error: "invalid_invitation" } };
      }
      if (!await requireActorRole(client, organizationId, actorUserId, role, ["owner", "admin"])) {
        return { status: 403, payload: { error: "forbidden" } };
      }
      if (role === "admin" && body.role === "admin") return { status: 403, payload: { error: "insufficient_role" } };
      await client.query("SELECT pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended($1, 0))", [organizationId]);
      const active = await client.query(
        "SELECT count(*)::int AS count FROM public.organization_invitations WHERE organization_id = $1 AND accepted_at IS NULL AND revoked_at IS NULL AND expires_at > now()",
        [organizationId]
      );
      if (active.rows[0].count >= 20) return { status: 429, payload: { error: "invitation_limit_reached" } };
      const token = randomBytes(32).toString("base64url");
      const tokenHash = createHash("sha256").update(token).digest("hex");
      const expiresAt = new Date(Date.now() + 7 * 86400 * 1000);
      const id = randomUUID();
      await client.query(
        "INSERT INTO public.organization_invitations (id, organization_id, token_hash, role, created_by_user_id, expires_at) VALUES ($1, $2, $3, $4, $5, $6)",
        [id, organizationId, tokenHash, body.role, actorUserId, expiresAt]
      );
      await insertAudit(client, organizationId, actorUserId, "member.invitation_created", "invitation", id, { role: body.role, expires_at: expiresAt.toISOString() });
      return { status: 201, data: { id, role: body.role, expiresAt: expiresAt.toISOString(), token } };
    }

    if (route === "b2bInvitations" && method === "DELETE") {
      if (!hasOnlyKeys(body, ["organizationId", "invitationId"]) || typeof body.invitationId !== "string" ||
          !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(body.invitationId)) {
        return { status: 400, payload: { error: "invalid_invitation" } };
      }
      if (!await requireActorRole(client, organizationId, actorUserId, role, ["owner", "admin"])) {
        return { status: 403, payload: { error: "forbidden" } };
      }
      const current = await client.query(
        "SELECT accepted_at, revoked_at, expires_at FROM public.organization_invitations WHERE organization_id = $1 AND id = $2 FOR UPDATE",
        [organizationId, body.invitationId]
      );
      const invite = current.rows[0];
      if (!invite || invite.accepted_at !== null || invite.revoked_at !== null || new Date(invite.expires_at).getTime() <= Date.now()) {
        return { status: 409, payload: { error: "invitation_not_active" } };
      }
      await client.query(
        "UPDATE public.organization_invitations SET revoked_at = now() WHERE organization_id = $1 AND id = $2 AND accepted_at IS NULL AND revoked_at IS NULL AND expires_at > now()",
        [organizationId, body.invitationId]
      );
      await insertAudit(client, organizationId, actorUserId, "member.invitation_revoked", "invitation", body.invitationId);
      return { data: { revoked: true } };
    }

    if (route === "b2bTransferOwnership" && method === "POST") {
      if (!hasOnlyKeys(body, ["targetUserId"]) || typeof body.targetUserId !== "string" || !ORG_ID.test(body.targetUserId) || body.targetUserId === actorUserId) {
        return { status: 400, payload: { error: "invalid_ownership_transfer" } };
      }
      if (role !== "owner") return { status: 403, payload: { error: "insufficient_role" } };
      const result = await client.query(
        "SELECT public.transfer_organization_ownership($1, $2, $3) AS transferred",
        [organizationId, actorUserId, body.targetUserId]
      );
      if (result.rows[0]?.transferred !== true) return { status: 404, payload: { error: "target_member_not_found" } };
      return { data: { transferred: true, newOwnerUserId: body.targetUserId } };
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
  const method = body?.method ?? "GET";
  const allowedMethods = ["GET", "POST", "PATCH", "DELETE"];
  if (!allowedMethods.includes(method)) return json({ error: "method_not_allowed" }, 405);
  if (!["b2bOrganizations", "b2bWorkspace", "b2bCustomers", "b2bInvoices", "b2bMembers", "b2bAudit", "b2bInvitations", "b2bAcceptInvitation", "b2bTransferOwnership"].includes(route)) {
    return json({ error: "route_not_supported" }, 404);
  }
  try {
    const result = method === "GET"
      ? await readB2B(route, query, identity)
      : await writeB2B(route, method, query, body?.body, identity);
    const status = Number.isInteger(result.status) ? result.status : 200;
    const payload = result.payload ?? (Object.prototype.hasOwnProperty.call(result, "status")
      ? Object.fromEntries(Object.entries(result).filter(([key]) => key !== "status"))
      : result);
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
    if (request.method === "POST" && url.pathname === "/v1/b2b/dispatch") {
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
