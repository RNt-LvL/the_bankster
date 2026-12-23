import pg from "pg";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { verifyTelegramInitDataWithTestFallback } from "./telegram-initdata.mjs";
import { ORG_ID_PATTERN as ORG_ID, hasOnlyKeys, normalizeCustomerInput, normalizeInvoiceInput } from "./b2b-validation.mjs";
import { canPerformOrganizationAction } from "./authorization.mjs";
import { normalizeTonAddress } from "./ton-address.mjs";
import { getTestnetTransactionPageCursor, matchesTestnetTransaction, parseTestnetIncomingTransfers } from "./ton-testnet.mjs";
import { lookupTestnetObservation } from "./ton-testnet-reconcile.mjs";

const { Pool } = pg;
const pool = process.env.BANKSTER_DATABASE_URL
  ? new Pool({ connectionString: process.env.BANKSTER_DATABASE_URL, max: 5, idleTimeoutMillis: 10000 })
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
  return canPerformOrganizationAction(role, action);
}

// Owner-scoped migration export is read-only and excludes auth sessions and replay secrets.
async function readB2B(route, query, identity) {
  if (route === "b2bMigrationExport") {
    const organizationId = typeof query.organizationId === "string" ? query.organizationId : "";
    if (!ORG_ID.test(organizationId)) return { status: 400, payload: { error: "invalid_organization" } };
    let stage = "transaction_start";
    try {
      return await withTransaction(async (client) => {
      stage = "tenant_access";
      const access = await setTenantContext(client, identity.id, organizationId);
      if (access.error) return { status: access.status, payload: { error: access.error } };
      stage = "organization";
      const organizationResult = await client.query(
        "SELECT id, name, owner_user_id, updated_by_user_id, created_at, updated_at FROM public.organizations WHERE id = $1 LIMIT 2",
        [organizationId]
      );
      if (organizationResult.rows.length !== 1) return { status: 404, payload: { error: "organization_not_found" } };
      if (organizationResult.rows[0].owner_user_id !== access.actorUserId) {
        return { status: 403, payload: { error: "owner_required" } };
      }

      const tables = [
        ["organization_memberships", "SELECT organization_id, user_id, role, invited_by_user_id, joined_at, updated_by_user_id, deleted_at, deleted_by_user_id, created_at FROM public.organization_memberships WHERE organization_id = $1 ORDER BY user_id"],
        ["business_customers", "SELECT id, organization_id, name, email, created_by_user_id, updated_by_user_id, deleted_at, deleted_by_user_id, created_at, updated_at FROM public.business_customers WHERE organization_id = $1 ORDER BY id"],
        ["business_invoices", "SELECT id, organization_id, customer_id, amount::text AS amount, currency, status, description, created_by_user_id, created_at, updated_at, due_date, voided_by_user_id FROM public.business_invoices WHERE organization_id = $1 ORDER BY id"],
        ["organization_audit_events", "SELECT id, organization_id, actor_user_id, event_type, subject_type, subject_id, metadata, created_at FROM public.organization_audit_events WHERE organization_id = $1 ORDER BY id"],
        ["organization_invitations", "SELECT id, organization_id, token_hash, role, created_by_user_id, created_at, expires_at, accepted_at, accepted_by_user_id, revoked_at, revoked_by_user_id FROM public.organization_invitations WHERE organization_id = $1 ORDER BY id"],
        ["asset_accounts", "SELECT * FROM public.asset_accounts WHERE organization_id = $1 ORDER BY id"],
        ["asset_ledger_transactions", "SELECT * FROM public.asset_ledger_transactions WHERE organization_id = $1 ORDER BY id"],
        ["asset_ledger_entries", "SELECT * FROM public.asset_ledger_entries WHERE organization_id = $1 ORDER BY id"],
        ["asset_chain_watch_addresses", "SELECT * FROM public.asset_chain_watch_addresses WHERE organization_id = $1 ORDER BY id"],
        ["asset_chain_observations", "SELECT * FROM public.asset_chain_observations WHERE organization_id = $1 ORDER BY id"],
        ["asset_chain_observation_checks", "SELECT * FROM public.asset_chain_observation_checks WHERE organization_id = $1 ORDER BY id"],
        ["asset_chain_verified_proofs", "SELECT * FROM public.asset_chain_verified_proofs WHERE organization_id = $1 ORDER BY id"],
        ["asset_deposits", "SELECT * FROM public.asset_deposits WHERE organization_id = $1 ORDER BY id"],
        ["asset_receive_addresses", "SELECT * FROM public.asset_receive_addresses WHERE organization_id = $1 ORDER BY id"],
        ["asset_staking_positions", "SELECT * FROM public.asset_staking_positions WHERE organization_id = $1 ORDER BY id"]
      ];
      const exported = {};
      let totalRows = 1;
      for (const [name, statement] of tables) {
        stage = "table:" + name;
        let result;
        try { result = await client.query(statement + " LIMIT 5001", [organizationId]); }
        catch {
          return { status: 500, payload: { error: "migration_export_query_failed", table: name } };
        }
        if (result.rows.length > 5000) return { status: 413, payload: { error: "migration_export_too_large", table: name } };
        exported[name] = result.rows;
        totalRows += result.rows.length;
      }
      stage = "app_users";
      const userIds = [...new Set([
        organizationResult.rows[0].owner_user_id,
        organizationResult.rows[0].updated_by_user_id,
        ...exported.organization_memberships.flatMap((row) => [row.user_id, row.invited_by_user_id, row.updated_by_user_id, row.deleted_by_user_id].filter(Boolean)),
        ...exported.business_customers.flatMap((row) => [row.created_by_user_id, row.updated_by_user_id, row.deleted_by_user_id].filter(Boolean)),
        ...exported.business_invoices.flatMap((row) => [row.created_by_user_id, row.voided_by_user_id].filter(Boolean)),
        ...exported.asset_accounts.map((row) => row.owner_user_id).filter(Boolean),
        ...exported.organization_audit_events.map((row) => row.actor_user_id).filter(Boolean),
        ...exported.organization_invitations.flatMap((row) => [row.created_by_user_id, row.accepted_by_user_id, row.revoked_by_user_id].filter(Boolean))
      ])];
      const usersResult = await client.query(
        "SELECT id, auth_subject, email, display_name, created_at, updated_at FROM public.app_users WHERE id::text = ANY($1::text[]) ORDER BY id",
        [userIds]
      );
      exported.app_users = usersResult.rows;
      totalRows += usersResult.rows.length;
      return { data: {
        schemaVersion: 1,
        organization: organizationResult.rows[0],
        tables: exported,
        counts: Object.fromEntries(Object.entries(exported).map(([name, rows]) => [name, rows.length])),
        totalRows,
        exportedAt: new Date().toISOString()
      }};
      });
    } catch (error) {
      return { status: 500, payload: { error: "migration_export_failed", stage, code: typeof error?.code === "string" ? error.code.slice(0, 32) : "unknown" } };
    }
  }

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
      const isCsv = query.format === "csv";
      const result = await client.query(
        "SELECT id, actor_user_id, event_type, subject_type, subject_id, created_at FROM public.organization_audit_events ORDER BY created_at DESC, id DESC LIMIT $1",
        [isCsv ? 1000 : 100]
      );
      if (isCsv) {
        const csvCell = (value) => {
          const text = value === null || value === undefined ? "" : String(value);
          const first = text.trimStart()[0];
          const safe = first && "=+-@".includes(first) ? "'" + text : text;
          return '"' + safe.replace(/"/g, '""') + '"';
        };
        const rows = [
          ["Event ID", "Occurred at (UTC)", "Event type", "Actor", "Subject type", "Subject ID"],
          ...result.rows.map((row) => [
            row.id,
            new Date(row.created_at).toISOString(),
            row.event_type,
            row.actor_user_id ? "Telegram member" : "System",
            row.subject_type,
            row.subject_id ?? ""
          ])
        ];
        return {
          csv: "\uFEFF" + rows.map((row) => row.map(csvCell).join(",")).join(String.fromCharCode(13, 10)) + String.fromCharCode(13, 10),
          filename: "the-bankster-audit-" + new Date().toISOString().slice(0, 10) + ".csv"
        };
      }
      return { data: result.rows.map((row) => ({
        id: row.id, actorUserId: row.actor_user_id, eventType: row.event_type,
        subjectType: row.subject_type, subjectId: row.subject_id,
        createdAt: new Date(row.created_at).toISOString()
      })) };
    }
    return { status: 501, payload: { error: "endpoint_not_migrated" } };
  });
}

async function requireActorRole(client, organizationId, actorUserId, expectedRole, allowedRoles) {
  const result = await client.query(
    "SELECT role FROM public.organization_memberships WHERE organization_id = $1 AND user_id = $2",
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
    await client.query("SELECT pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended($1, 0))", [organizationId]);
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
        "SELECT role FROM public.organization_memberships WHERE organization_id = $1 AND user_id = $2",
        [organizationId, body.userId]
      );
      const previousRole = current.rows[0]?.role;
      if (!previousRole || previousRole === "owner") {
        return { status: 404, payload: { error: "member_not_found_or_not_editable" } };
      }
      if (role === "admin" && (previousRole === "admin" || body.role === "admin")) {
        return { status: 403, payload: { error: "insufficient_role" } };
      }
      let updated;
      try {
        updated = await client.query(
          "SELECT user_id, role, joined_at, display_name, email FROM public.update_organization_member_role($1, $2, $3, $4)",
          [organizationId, actorUserId, body.userId, body.role]
        );
      } catch (error) {
        if (error?.code === "42501") return { status: 403, payload: { error: "insufficient_role" } };
        throw error;
      }
      const member = updated.rows[0];
      if (!member) return { status: 404, payload: { error: "member_not_found_or_not_editable" } };
      return { data: {
        userId: member.user_id, displayName: member.display_name ?? null,
        email: member.email ?? null, role: member.role,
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

async function readBoundedJson(response, maximumBytes) {
  const reader = response.body?.getReader();
  if (!reader) return null;
  const chunks = [];
  let total = 0;
  try {
    while (true) {
      const part = await reader.read();
      if (part.done) break;
      total += part.value.byteLength;
      if (total > maximumBytes) {
        await reader.cancel();
        return null;
      }
      chunks.push(part.value);
    }
  } catch {
    return null;
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  try { return JSON.parse(new TextDecoder().decode(bytes)); }
  catch { return null; }
}

async function fetchTestnetIncomingTransfers(address, cursor = null) {
  const url = new URL("https://testnet.toncenter.com/api/v2/getTransactions");
  url.searchParams.set("address", address);
  url.searchParams.set("limit", "100");
  if (cursor) {
    url.searchParams.set("lt", cursor.lt);
    url.searchParams.set("hash", cursor.hash);
  }
  let response;
  try {
    response = await fetch(url, {
      headers: { accept: "application/json" },
      cache: "no-store",
      signal: AbortSignal.timeout(8000)
    });
  } catch { return null; }
  if (!response.ok) return null;
  const payload = await readBoundedJson(response, 2_097_152);
  const page = getTestnetTransactionPageCursor(payload);
  const transfers = parseTestnetIncomingTransfers(payload, address);
  if (!page || transfers === null) return null;
  const nextCursor = page.transactionCount === 100 ? page.cursor : null;
  if (page.transactionCount === 100 && !nextCursor) return null;
  return { transfers, transactionCount: page.transactionCount, nextCursor };
}

async function readTonTestnet(route, query, identity) {
  if (route === "tonTestnetDeposits") {
    const rawAddress = typeof query.address === "string" ? query.address.trim() : "";
    const address = normalizeTonAddress(rawAddress);
    if (!address) return { status: 400, payload: { error: "invalid_testnet_address" } };
    const page = await fetchTestnetIncomingTransfers(address);
    if (page === null) return { status: 502, payload: { error: "testnet_provider_invalid_response" } };
    return { data: {
      network: "ton-testnet", address, observationOnly: true, ledgerCredited: false,
      transfers: page.transfers
    }};
  }

  const organizationId = typeof query.organizationId === "string" ? query.organizationId : "";
  const rawAddress = typeof query.address === "string" ? query.address.trim() : "";
  const address = rawAddress ? normalizeTonAddress(rawAddress) : null;
  const limit = query.limit === undefined ? 100 : Number(query.limit);
  if (!ORG_ID.test(organizationId) || (rawAddress && !address) ||
      !Number.isSafeInteger(limit) || limit < 1 || limit > 100) {
    return { status: 400, payload: { error: "invalid_testnet_observation_query" } };
  }
  return withTransaction(async (client) => {
    const access = await setTenantContext(client, identity.id, organizationId);
    if (access.error) return { status: access.status, payload: { error: access.error } };
    const result = await client.query(
      `SELECT o.transaction_hash, o.logical_time, o.source_address, o.destination_address,
              o.amount_atomic::text AS amount_atomic, o.block_utime, o.observed_at, o.finality_status
         FROM public.asset_chain_observations AS o
         INNER JOIN public.asset_chain_watch_addresses AS w
           ON w.id = o.watch_address_id AND w.organization_id = o.organization_id
        WHERE o.organization_id = $1 AND ($2::text IS NULL OR w.address = $2)
        ORDER BY o.observed_at DESC, o.transaction_hash LIMIT $3`,
      [organizationId, address, limit]
    );
    return { data: {
      network: "ton-testnet", observationOnly: true, ledgerCredited: false,
      finalityStatus: "unverified",
      observations: result.rows.map((row) => ({
        transactionHash: row.transaction_hash,
        logicalTime: row.logical_time,
        source: row.source_address,
        destination: row.destination_address,
        amountNano: String(row.amount_atomic),
        timestamp: row.block_utime === null ? null : Number(row.block_utime),
        observedAt: new Date(row.observed_at).toISOString(),
        finalityStatus: row.finality_status
      }))
    }};
  });
}

async function writeTonTestnet(route, body, identity) {
  if (route === "tonTestnetDeposits") {
    const organizationId = typeof body?.organizationId === "string" ? body.organizationId.trim() : "";
    const address = normalizeTonAddress(body?.address);
    if (!ORG_ID.test(organizationId) || !address) {
      return { status: 400, payload: { error: "invalid_testnet_sync_request" } };
    }
    const syncState = await withTransaction(async (client) => {
      const access = await setTenantContext(client, identity.id, organizationId);
      if (access.error) return { error: access.error, status: access.status };
      if (!["owner", "admin", "accountant"].includes(access.membership.role)) {
        return { error: "forbidden", status: 403 };
      }
      const result = await client.query(
        "SELECT history_cursor_lt, history_cursor_hash, history_backfill_complete FROM public.asset_chain_watch_addresses WHERE organization_id = $1 AND network = 'ton-testnet' AND address = $2 LIMIT 1",
        [organizationId, address]
      );
      const row = result.rows[0];
      return {
        lt: row?.history_cursor_lt ?? null,
        hash: row?.history_cursor_hash ?? null,
        backfillComplete: row?.history_backfill_complete === true
      };
    });
    if (syncState.error) return { status: syncState.status, payload: { error: syncState.error } };
    const cursor = syncState.backfillComplete || !syncState.lt || !syncState.hash
      ? null : { lt: syncState.lt, hash: syncState.hash };
    const page = await fetchTestnetIncomingTransfers(address, cursor);
    if (page === null) return { status: 502, payload: { error: "testnet_provider_invalid_response" } };
    const backfillComplete = syncState.backfillComplete || page.transactionCount < 100;
    const nextCursor = backfillComplete ? null : page.nextCursor;
    const inserted = await withTransaction(async (client) => {
      const access = await setTenantContext(client, identity.id, organizationId);
      if (access.error) throw new Error("ORGANIZATION_ACCESS_CHANGED");
      if (!["owner", "admin", "accountant"].includes(access.membership.role)) throw new Error("INSUFFICIENT_ROLE");
      const result = await client.query(
        "SELECT public.record_ton_testnet_observations($1, $2, $3::jsonb) AS inserted_count",
        [organizationId, address, JSON.stringify(page.transfers)]
      );
      const count = Number(result.rows[0]?.inserted_count ?? 0);
      if (!Number.isSafeInteger(count) || count < 0 || count > page.transfers.length) throw new Error("INVALID_OBSERVATION_COUNT");
      await client.query(
        "SELECT public.update_ton_testnet_observation_cursor($1, $2, $3, $4, $5)",
        [organizationId, address, nextCursor?.lt ?? null, nextCursor?.hash ?? null, backfillComplete]
      );
      return count;
    });
    return { data: {
      network: "ton-testnet", address, observed: page.transfers.length,
      pageTransactions: page.transactionCount, newlyStored: inserted, nextCursor,
      historyPageComplete: backfillComplete, observationOnly: true,
      ledgerCredited: false, finalityStatus: "unverified"
    }};
  }

  if (route === "tonTestnetObservationCheck") {
    const organizationId = typeof body?.organizationId === "string" ? body.organizationId.trim() : "";
    const transactionHash = typeof body?.transactionHash === "string" ? body.transactionHash.trim() : "";
    if (!ORG_ID.test(organizationId) || !/^[A-Za-z0-9_+/=-]{16,128}$/.test(transactionHash)) {
      return { status: 400, payload: { error: "invalid_testnet_observation_check" } };
    }
    const target = await withTransaction(async (client) => {
      const access = await setTenantContext(client, identity.id, organizationId);
      if (access.error) return { error: access.error, status: access.status };
      if (!["owner", "admin", "accountant"].includes(access.membership.role)) return { error: "forbidden", status: 403 };
      const result = await client.query(
        `SELECT w.address, o.logical_time
           FROM public.asset_chain_observations o
           INNER JOIN public.asset_chain_watch_addresses w
             ON w.id = o.watch_address_id AND w.organization_id = o.organization_id
          WHERE o.organization_id = $1 AND o.network = 'ton-testnet' AND o.transaction_hash = $2
          LIMIT 1`,
        [organizationId, transactionHash]
      );
      const row = result.rows[0];
      return row?.logical_time ? { address: row.address, logicalTime: row.logical_time } : null;
    });
    if (target?.error) return { status: target.status, payload: { error: target.error } };
    if (!target) return { status: 404, payload: { error: "saved_observation_not_found" } };

    const found = await lookupTestnetObservation({
      target,
      transactionHash,
      fetchImpl: fetch,
      readJson: readBoundedJson,
      matches: matchesTestnetTransaction
    });
    if (found === null || found === false) {
      if (found === null) {
        await withTransaction(async (client) => {
          const access = await setTenantContext(client, identity.id, organizationId);
          if (access.error || !["owner", "admin", "accountant"].includes(access.membership.role)) throw new Error("ACCESS_CHANGED");
          await client.query("SELECT public.record_ton_testnet_observation_check($1, $2, $3)", [organizationId, transactionHash, "provider_unavailable"]);
        });
        return { status: 502, payload: { error: "testnet_provider_unavailable", finalityStatus: "unverified" } };
      }
      return { data: {
        network: "ton-testnet", transactionHash, checkResult: "inconclusive",
        finalityStatus: "unverified", observationOnly: true, ledgerCredited: false,
        message: "The provider did not return this transaction in the targeted lookup; this is not proof of non-inclusion."
      }};
    }
    await withTransaction(async (client) => {
      const access = await setTenantContext(client, identity.id, organizationId);
      if (access.error || !["owner", "admin", "accountant"].includes(access.membership.role)) throw new Error("ACCESS_CHANGED");
      await client.query("SELECT public.record_ton_testnet_observation_check($1, $2, $3)", [organizationId, transactionHash, "provider_seen"]);
    });
    return { data: {
      network: "ton-testnet", transactionHash, checkResult: "provider_seen",
      finalityStatus: "unverified", observationOnly: true, ledgerCredited: false
    }};
  }

  return { status: 501, payload: { error: "endpoint_not_migrated" } };
}

async function handleRead(request, body, environment) {
  if (!/^application\/json\s*(?:;|$)/i.test(request.headers.get("content-type") ?? "")) {
    return json({ error: "invalid_content_type" }, 415);
  }
  const primaryToken = environment?.TELEGRAM_BOT_TOKEN;
  const testFallbackEnabled = environment?.BANKSTER_ALLOW_TEST_INITDATA === "true" &&
    environment?.BANKSTER_TEST_BRANCH_ID === "br-gentle-salad-bgd000mg" &&
    typeof environment?.TELEGRAM_TEST_BOT_TOKEN === "string" &&
    environment.TELEGRAM_TEST_BOT_TOKEN.length >= 20;
  if ((typeof primaryToken !== "string" || primaryToken.length < 20) && !testFallbackEnabled) {
    return json({ error: "identity_verifier_not_configured" }, 503);
  }
  const identity = verifyTelegramInitDataWithTestFallback(body?.initData, environment);
  if (!identity) return json({ error: "unauthorized" }, 401);
  const route = body?.route;
  const query = body?.query && typeof body.query === "object" && !Array.isArray(body.query) ? body.query : {};
  const method = body?.method ?? "GET";
  const allowedMethods = ["GET", "POST", "PATCH", "DELETE"];
  if (!allowedMethods.includes(method)) return json({ error: "method_not_allowed" }, 405);
  if (!["b2bOrganizations", "b2bWorkspace", "b2bCustomers", "b2bInvoices", "b2bMembers", "b2bAudit", "b2bInvitations", "b2bAcceptInvitation", "b2bTransferOwnership", "b2bMigrationExport", "tonTestnetDeposits", "tonTestnetObservations", "tonTestnetObservationCheck"].includes(route)) {
    return json({ error: "route_not_supported" }, 404);
  }
  try {
    const result = route.startsWith("tonTestnet")
      ? (method === "GET" ? await readTonTestnet(route, query, identity) : await writeTonTestnet(route, body?.body, identity))
      : (method === "GET" ? await readB2B(route, query, identity) : await writeB2B(route, method, query, body?.body, identity));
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
      let databaseReady = false;
      if (pool) {
        try {
          await pool.query("SELECT 1");
          databaseReady = true;
        } catch {}
      }
      return json({
        ok: databaseReady,
        service: "bankster-api",
        version: 5,
        databaseConfigured: Boolean(pool),
        databaseReady
      }, databaseReady ? 200 : 503);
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
      return handleRead(request, body, process.env);
    }
    return json({ error: "not_found" }, 404);
  }
};
