import test from "node:test";
import assert from "node:assert/strict";
import { createPostgresB2BRepository, type SqlExecutor } from "../lib/postgres-b2b-repository.ts";

test("identity and membership lookups are parameterized and tenant-scoped", async () => {
  const calls: Array<{ text: string; values: readonly unknown[] }> = [];
  const sql: SqlExecutor = {
    async query<Row extends Record<string, unknown> = Record<string, unknown>>(text: string, values: readonly unknown[] = []): Promise<{ rows: Row[] }> {
      calls.push({ text, values });
      if (text.includes("FROM app_users")) return { rows: [{ id: "u1" } as unknown as Row] };
      if (text.includes("FROM organization_memberships")) return { rows: [{ role: "accountant" } as unknown as Row] };
      return { rows: [] as Row[] };
    },
    async transaction<T>(callback: (transaction: SqlExecutor) => Promise<T>): Promise<T> { return callback(sql); }
  };
  const repo = createPostgresB2BRepository(sql);
  assert.equal(await repo.findAppUserIdByAuthSubject("telegram:42", "org_a"), "u1");
  assert.equal(await repo.findMembershipRole("org_a", "u1"), "accountant");
  assert.deepEqual(calls.find(call => call.text.includes("FROM app_users"))?.values, ["telegram:42"]);
  assert.deepEqual(calls.find(call => call.text.includes("set_config"))?.values, ["org_a"]);
  const membershipQuery = calls.find(call => call.text.includes("FROM organization_memberships"))!;
  assert.deepEqual(membershipQuery.values, ["org_a", "u1"]);
  assert.match(membershipQuery.text, /organization_id = \$1 AND user_id = \$2/);
});

test("customer and invoice writes are tenant-scoped and audit logged atomically", async () => {
  const calls: Array<{ text: string; values: readonly unknown[]; inTransaction: boolean }> = [];
  let transactionCount = 0;
  let inTransaction = false;
  const sql: SqlExecutor = {
    async query<Row extends Record<string, unknown> = Record<string, unknown>>(text: string, values: readonly unknown[] = []): Promise<{ rows: Row[] }> {
      calls.push({ text, values, inTransaction });
      if (text.includes("SELECT role FROM organization_memberships")) return { rows: [{ role: "owner" } as unknown as Row] };
      if (text.includes("INSERT INTO business_customers") || text.includes("SELECT id, name, email, created_at FROM business_customers")) {
        return { rows: [{ id: "c1", name: "Acme", email: "a@b.co", created_at: "2026-01-01T00:00:00Z" } as unknown as Row] };
      }
      if (text.includes("FROM business_customers")) return { rows: [{ id: "c1" } as unknown as Row] };
      if (text.includes("INSERT INTO business_invoices")) {
        return { rows: [{ id: "i1", customer_id: "c1", amount: "12.5", currency: "USDT", status: "draft", description: null, due_date: "2026-12-31", created_at: "2026-01-01T00:00:00Z" } as unknown as Row] };
      }
      return { rows: [] as Row[] };
    },
    async transaction<T>(callback: (transaction: SqlExecutor) => Promise<T>): Promise<T> {
      transactionCount += 1;
      inTransaction = true;
      try { return await callback(sql); } finally { inTransaction = false; }
    }
  };
  const repo = createPostgresB2BRepository(sql);
  await repo.listCustomers("org_a");
  await repo.listInvoices("org_a");
  const created = await repo.createCustomer("org_a", "u1", { name: "Acme", email: "a@b.co" });
  assert.equal(created.id, "c1");
  const createdInvoice = await repo.createInvoice("org_a", "u1", { customerId: "c1", amount: "12.5", currency: "USDT", dueDate: "2026-12-31" });
  assert.equal(createdInvoice.amount, "12.5");
  assert.equal(createdInvoice.status, "draft");
  assert.equal(createdInvoice.dueDate, "2026-12-31");
  const invoiceInsert = calls.find(call => call.text.includes("INSERT INTO business_invoices"));
  assert.ok(invoiceInsert?.text.includes("due_date"));
  assert.equal(invoiceInsert?.values[6], "2026-12-31");
  assert.equal(transactionCount, 4);
  const auditCalls = calls.filter(call => call.text.includes("INSERT INTO organization_audit_events"));
  assert.equal(auditCalls.length, 2);
  assert.ok(auditCalls.every(call => call.inTransaction));
  assert.deepEqual(auditCalls.map(call => call.values.slice(1, 6)), [
    ["org_a", "u1", "customer.created", "customer", "c1"],
    ["org_a", "u1", "invoice.created", "invoice", "i1"]
  ]);
  assert.ok(calls.every(call => call.values.length > 0));
  assert.ok(calls.filter(call => /FROM business_(customers|invoices)/.test(call.text)).every(call => /organization_id = \$[12]/.test(call.text)));
});

test("invoice creation rejects a customer outside the selected organization", async () => {
  const sql: SqlExecutor = {
    async query<Row extends Record<string, unknown> = Record<string, unknown>>(text: string): Promise<{ rows: Row[] }> {
      if (text.includes("SELECT role FROM organization_memberships")) return { rows: [{ role: "accountant" } as unknown as Row] };
      return { rows: [] as Row[] };
    },
    async transaction<T>(callback: (transaction: SqlExecutor) => Promise<T>): Promise<T> {
      return callback(sql);
    }
  };
  const repo = createPostgresB2BRepository(sql);
  await assert.rejects(
    repo.createInvoice("org_a", "u1", { customerId: "c_from_org_b", amount: "1", currency: "TON" }),
    /CUSTOMER_NOT_IN_ORGANIZATION/
  );
});

test("resolves an invited user's existing workspace through the restricted bootstrap function", async () => {
  const calls: Array<{ text: string; values: readonly unknown[] }> = [];
  let inTransaction = false;
  const sql: SqlExecutor = {
    async query<Row extends Record<string, unknown> = Record<string, unknown>>(text: string, values: readonly unknown[] = []): Promise<{ rows: Row[] }> {
      calls.push({ text, values });
      assert.equal(inTransaction, true);
      if (text.includes("public.ensure_telegram_workspace")) {
        return { rows: [{ user_id: "tg_42", organization_id: "org_invited" } as unknown as Row] };
      }
      return { rows: [] as Row[] };
    },
    async transaction<T>(callback: (transaction: SqlExecutor) => Promise<T>): Promise<T> {
      inTransaction = true;
      try { return await callback(sql); } finally { inTransaction = false; }
    }
  };
  const repo = createPostgresB2BRepository(sql);
  assert.deepEqual(await repo.ensureTelegramWorkspace(42), { userId: "tg_42", organizationId: "org_invited" });
  assert.equal(calls.length, 1);
  assert.match(calls[0].text, /SELECT user_id, organization_id FROM public\.ensure_telegram_workspace\(\$1\)/);
  assert.deepEqual(calls[0].values, [42]);
});

test("creates a default workspace through the restricted bootstrap function", async () => {
  const calls: Array<{ text: string; values: readonly unknown[] }> = [];
  const sql: SqlExecutor = {
    async query<Row extends Record<string, unknown> = Record<string, unknown>>(text: string, values: readonly unknown[] = []): Promise<{ rows: Row[] }> {
      calls.push({ text, values });
      return { rows: [{ user_id: "tg_43", organization_id: "org_tg_43" } as unknown as Row] };
    },
    async transaction<T>(callback: (transaction: SqlExecutor) => Promise<T>): Promise<T> {
      return callback(sql);
    }
  };
  const repo = createPostgresB2BRepository(sql);
  assert.deepEqual(await repo.ensureTelegramWorkspace(43), { userId: "tg_43", organizationId: "org_tg_43" });
  assert.equal(calls.length, 1);
  assert.match(calls[0].text, /public\.ensure_telegram_workspace/);
  assert.deepEqual(calls[0].values, [43]);
});

test("rejects invalid Telegram IDs before attempting database work", async () => {
  const sql: SqlExecutor = {
    async query<Row extends Record<string, unknown> = Record<string, unknown>>(): Promise<{ rows: Row[] }> {
      throw new Error("Database should not be called");
    },
    async transaction<T>(callback: (transaction: SqlExecutor) => Promise<T>): Promise<T> {
      return callback(sql);
    }
  };
  const repo = createPostgresB2BRepository(sql);
  await assert.rejects(repo.ensureTelegramWorkspace(0), /INVALID_TELEGRAM_USER_ID/);
});


test("audit log and team member queries are scoped to one organization", async () => {
  const calls: Array<{ text: string; values: readonly unknown[] }> = [];
  const sql: SqlExecutor = {
    async query<Row extends Record<string, unknown> = Record<string, unknown>>(text: string, values: readonly unknown[] = []): Promise<{ rows: Row[] }> {
      calls.push({ text, values });
      if (text.includes("FROM organization_audit_events")) {
        return { rows: [{
          id: "evt1", actor_user_id: "u1", event_type: "customer.created",
          subject_type: "customer", subject_id: "c1", created_at: "2026-01-02T03:04:05Z"
        } as unknown as Row] };
      }
      if (text.includes("FROM organization_memberships m")) {
        return { rows: [{
          user_id: "u1", display_name: "Test User", email: null,
          role: "owner", joined_at: "2026-01-01T00:00:00Z"
        } as unknown as Row] };
      }
      return { rows: [] as Row[] };
    },
    async transaction<T>(callback: (transaction: SqlExecutor) => Promise<T>): Promise<T> { return callback(sql); }
  };
  const repo = createPostgresB2BRepository(sql);
  const events = await repo.listAuditEvents("org_a", 100);
  const members = await repo.listMembers("org_a");
  assert.equal(events[0].eventType, "customer.created");
  assert.equal(events[0].actorUserId, "u1");
  assert.equal(members[0].role, "owner");
  assert.equal(members[0].userId, "u1");
  const auditQuery = calls.find((call) => call.text.includes("FROM organization_audit_events"))!;
  const membersQuery = calls.find((call) => call.text.includes("FROM organization_memberships m"))!;
  assert.deepEqual(auditQuery.values, ["org_a", 100]);
  assert.deepEqual(membersQuery.values, ["org_a"]);
  assert.ok(calls.filter((call) => !call.text.includes("set_config")).every((call) => call.text.includes("organization_id = $1")));
});


test("member role update locks the target, prevents owner changes, and writes audit atomically", async () => {
  const calls: Array<{ text: string; values: readonly unknown[]; inTransaction: boolean }> = [];
  let inTransaction = false;
  const sql: SqlExecutor = {
    async query<Row extends Record<string, unknown> = Record<string, unknown>>(text: string, values: readonly unknown[] = []): Promise<{ rows: Row[] }> {
      calls.push({ text, values, inTransaction });
      if (text.includes("SELECT role FROM organization_memberships")) {
        return { rows: [{ role: values[1] === "owner_1" ? "owner" : "accountant" } as unknown as Row] };
      }
      if (text.includes("UPDATE organization_memberships")) return { rows: [{ user_id: "member_2", role: "viewer", joined_at: "2026-01-01T00:00:00Z" } as unknown as Row] };
      if (text.includes("FROM app_users")) return { rows: [{ display_name: "Member", email: null } as unknown as Row] };
      return { rows: [] as Row[] };
    },
    async transaction<T>(callback: (transaction: SqlExecutor) => Promise<T>): Promise<T> {
      inTransaction = true;
      try { return await callback(sql); } finally { inTransaction = false; }
    }
  };
  const repo = createPostgresB2BRepository(sql);
  const updated = await repo.updateMemberRole("org_a", "member_2", "owner_1", "owner", "viewer");
  assert.equal(updated?.role, "viewer");
  const locks = calls.filter((call) => call.text.includes("FOR UPDATE"));
  assert.equal(locks.length, 2);
  assert.deepEqual(locks.map((call) => call.values), [["org_a", "owner_1"], ["org_a", "member_2"]]);
  const audit = calls.find((call) => call.text.includes("member.role_updated"));
  assert.ok(audit);
  assert.deepEqual(audit.values.slice(1), ["org_a", "owner_1", "member_2", "accountant", "viewer"]);
  assert.ok(audit.inTransaction);
});


test("voiding a draft invoice locks it and writes an audit event atomically", async () => {
  const calls: Array<{ text: string; values: readonly unknown[]; inTransaction: boolean }> = [];
  let inTransaction = false;
  const sql: SqlExecutor = {
    async query<Row extends Record<string, unknown> = Record<string, unknown>>(text: string, values: readonly unknown[] = []): Promise<{ rows: Row[] }> {
      calls.push({ text, values, inTransaction });
      if (text.includes("SELECT role FROM organization_memberships")) return { rows: [{ role: "accountant" } as unknown as Row] };
      if (text.includes("SELECT status FROM business_invoices")) return { rows: [{ status: "draft" } as unknown as Row] };
      if (text.includes("UPDATE business_invoices")) return { rows: [{
        id: "i1", customer_id: "c1", amount: "9.50", currency: "USDT", status: "void", description: null, created_at: "2026-01-01T00:00:00Z"
      } as unknown as Row] };
      return { rows: [] as Row[] };
    },
    async transaction<T>(callback: (transaction: SqlExecutor) => Promise<T>): Promise<T> {
      inTransaction = true;
      try { return await callback(sql); } finally { inTransaction = false; }
    }
  };
  const repo = createPostgresB2BRepository(sql);
  const result = await repo.voidInvoice("org_a", "u1", "i1");
  assert.equal(result?.status, "void");
  const lock = calls.find((call) => call.text.includes("SELECT status FROM business_invoices"));
  assert.ok(lock?.text.includes("FOR UPDATE"));
  assert.deepEqual(lock?.values, ["org_a", "i1"]);
  const update = calls.find((call) => call.text.includes("UPDATE business_invoices"));
  assert.ok(update?.text.includes("status = 'draft'"));
  assert.deepEqual(update?.values, ["org_a", "i1"]);
  const audit = calls.find((call) => call.text.includes("'invoice.voided'"));
  assert.ok(audit?.inTransaction);
  assert.deepEqual(audit?.values.slice(1), ["org_a", "u1", "i1"]);
});


test("voiding an already-void invoice is a no-op and does not add another audit event", async () => {
  const calls: string[] = [];
  const sql: SqlExecutor = {
    async query<Row extends Record<string, unknown> = Record<string, unknown>>(text: string): Promise<{ rows: Row[] }> {
      calls.push(text);
      if (text.includes("SELECT role FROM organization_memberships")) return { rows: [{ role: "owner" } as unknown as Row] };
      if (text.includes("SELECT status FROM business_invoices")) return { rows: [{ status: "void" } as unknown as Row] };
      return { rows: [] as Row[] };
    },
    async transaction<T>(callback: (transaction: SqlExecutor) => Promise<T>): Promise<T> {
      return callback(sql);
    }
  };
  const repo = createPostgresB2BRepository(sql);
  const result = await repo.voidInvoice("org_a", "u1", "i1");
  assert.equal(result, null);
  assert.equal(calls.filter((text) => text.includes("UPDATE business_invoices")).length, 0);
  assert.equal(calls.filter((text) => text.includes("INSERT INTO organization_audit_events")).length, 0);
});


test("member role update rejects an actor whose role changed before the transaction", async () => {
  const calls: string[] = [];
  const sql: SqlExecutor = {
    async query<Row extends Record<string, unknown> = Record<string, unknown>>(text: string): Promise<{ rows: Row[] }> {
      calls.push(text);
      if (text.includes("SELECT role FROM organization_memberships")) {
        return { rows: [{ role: "viewer" } as unknown as Row] };
      }
      return { rows: [] as Row[] };
    },
    async transaction<T>(callback: (transaction: SqlExecutor) => Promise<T>): Promise<T> {
      return callback(sql);
    }
  };
  const repo = createPostgresB2BRepository(sql);
  await assert.rejects(
    repo.updateMemberRole("org_a", "member_2", "owner_1", "owner", "viewer"),
    /INSUFFICIENT_MEMBER_ROLE/
  );
  assert.equal(calls.filter((text) => text.includes("UPDATE organization_memberships")).length, 0);
  assert.equal(calls.filter((text) => text.includes("INSERT INTO organization_audit_events")).length, 0);
});


test("customer and invoice mutations re-check the actor role under a row lock", async () => {
  const calls: string[] = [];
  const sql: SqlExecutor = {
    async query<Row extends Record<string, unknown> = Record<string, unknown>>(text: string): Promise<{ rows: Row[] }> {
      calls.push(text);
      if (text.includes("SELECT role FROM organization_memberships")) return { rows: [{ role: "viewer" } as unknown as Row] };
      return { rows: [] as Row[] };
    },
    async transaction<T>(callback: (transaction: SqlExecutor) => Promise<T>): Promise<T> {
      return callback(sql);
    }
  };
  const repo = createPostgresB2BRepository(sql);
  await assert.rejects(repo.createCustomer("org_a", "u1", { name: "Acme", email: "a@b.co" }), /INSUFFICIENT_CUSTOMER_ROLE/);
  await assert.rejects(repo.createInvoice("org_a", "u1", { customerId: "c1", amount: "1", currency: "USDT" }), /INSUFFICIENT_INVOICE_ROLE/);
  await assert.rejects(repo.voidInvoice("org_a", "u1", "i1"), /INSUFFICIENT_INVOICE_ROLE/);
  assert.equal(calls.some((text) => /INSERT INTO business_(customers|invoices)|UPDATE business_invoices|INSERT INTO organization_audit_events/.test(text)), false);
  assert.equal(calls.filter((text) => text.includes("FOR UPDATE")).length, 3);
});


test("serializes invitation creation with a tenant advisory lock before enforcing the active limit", async () => {
  const calls: Array<{ text: string; values: readonly unknown[] }> = [];
  let inTransaction = false;
  const sql: SqlExecutor = {
    async query<Row extends Record<string, unknown> = Record<string, unknown>>(text: string, values: readonly unknown[] = []): Promise<{ rows: Row[] }> {
      assert.equal(inTransaction, true);
      calls.push({ text, values });
      if (text.includes("SELECT role FROM organization_memberships")) return { rows: [{ role: "owner" } as unknown as Row] };
      if (text.includes("SELECT id FROM organizations")) return { rows: [{ id: "org_a" } as unknown as Row] };
      if (text.includes("SELECT count(*)::text AS count")) return { rows: [{ count: "19" } as unknown as Row] };
      if (text.includes("INSERT INTO organization_invitations")) {
        return { rows: [{ id: "invite_1", role: "viewer", expires_at: "2026-12-10T00:00:00Z" } as unknown as Row] };
      }
      return { rows: [] as Row[] };
    },
    async transaction<T>(callback: (transaction: SqlExecutor) => Promise<T>): Promise<T> {
      inTransaction = true;
      try { return await callback(sql); } finally { inTransaction = false; }
    }
  };
  const repo = createPostgresB2BRepository(sql);
  const created = await repo.createOrganizationInvitation(
    "org_a", "owner_1", "owner", "viewer", "A".repeat(64), new Date("2026-12-10T00:00:00Z")
  );
  assert.equal(created.id, "invite_1");
  const orgLockIndex = calls.findIndex(call => call.text.includes("pg_advisory_xact_lock"));
  const countIndex = calls.findIndex(call => call.text.includes("SELECT count(*)::text AS count"));
  const insertIndex = calls.findIndex(call => call.text.includes("INSERT INTO organization_invitations"));
  assert.ok(orgLockIndex >= 0);
  assert.deepEqual(calls[orgLockIndex].values, ["org_a"]);
  assert.ok(countIndex > orgLockIndex);
  assert.ok(insertIndex > countIndex);
  assert.deepEqual(calls[orgLockIndex].values, ["org_a"]);
  assert.match(String(calls[insertIndex].values[0]), /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i);
  assert.deepEqual(calls[insertIndex].values.slice(1), ["org_a", "a".repeat(64), "viewer", "owner_1", new Date("2026-12-10T00:00:00Z")]);
});


test("accepts an invitation through the restricted database bootstrap function", async () => {
  const calls: Array<{ text: string; values: readonly unknown[]; inTransaction: boolean }> = [];
  let inTransaction = false;
  const sql: SqlExecutor = {
    async query<Row extends Record<string, unknown> = Record<string, unknown>>(text: string, values: readonly unknown[] = []): Promise<{ rows: Row[] }> {
      calls.push({ text, values, inTransaction });
      return { rows: [{ organization_id: "org_a", role: "accountant" } as unknown as Row] };
    },
    async transaction<T>(callback: (transaction: SqlExecutor) => Promise<T>): Promise<T> {
      inTransaction = true;
      try { return await callback(sql); } finally { inTransaction = false; }
    }
  };
  const repo = createPostgresB2BRepository(sql);
  assert.deepEqual(await repo.acceptOrganizationInvitation(77, "B".repeat(64)), {
    organizationId: "org_a", role: "accountant"
  });
  assert.equal(calls.length, 1);
  assert.match(calls[0].text, /SELECT organization_id, role FROM public\.accept_organization_invitation\(\$1, \$2\)/);
  assert.deepEqual(calls[0].values, [77, "b".repeat(64)]);
  assert.equal(calls[0].inTransaction, true);
});

test("returns no invitation data when the restricted bootstrap function finds no active token", async () => {
  let calls = 0;
  const sql: SqlExecutor = {
    async query<Row extends Record<string, unknown> = Record<string, unknown>>(): Promise<{ rows: Row[] }> {
      calls += 1;
      return { rows: [] as Row[] };
    },
    async transaction<T>(callback: (transaction: SqlExecutor) => Promise<T>): Promise<T> {
      return callback(sql);
    }
  };
  const repo = createPostgresB2BRepository(sql);
  assert.equal(await repo.acceptOrganizationInvitation(77, "c".repeat(64)), null);
  assert.equal(calls, 1);
});

test("lists only organizations returned by the restricted Telegram identity function", async () => {
  const calls: Array<{ text: string; values: readonly unknown[] }> = [];
  const sql: SqlExecutor = {
    async query<Row extends Record<string, unknown> = Record<string, unknown>>(text: string, values: readonly unknown[] = []): Promise<{ rows: Row[] }> {
      calls.push({ text, values });
      return { rows: [{ organization_id: "org_a", name: "Acme", role: "viewer", joined_at: "2026-02-01T00:00:00Z" } as unknown as Row] };
    },
    async transaction<T>(callback: (transaction: SqlExecutor) => Promise<T>): Promise<T> { return callback(sql); }
  };
  const repo = createPostgresB2BRepository(sql);
  assert.deepEqual(await repo.listUserOrganizations(77), [{ organizationId: "org_a", name: "Acme", role: "viewer", joinedAt: "2026-02-01T00:00:00.000Z" }]);
  assert.deepEqual(calls[0].values, [77]);
  assert.match(calls[0].text, /FROM public\.list_telegram_user_organizations\(\$1\)/);
  await assert.rejects(repo.listUserOrganizations(0), /INVALID_TELEGRAM_USER_ID/);
});

test("admins cannot promote members to admin or change an existing admin role", async () => {
  for (const targetRole of ["viewer", "admin"] as const) {
    const calls: string[] = [];
    const sql: SqlExecutor = {
      async query<Row extends Record<string, unknown> = Record<string, unknown>>(text: string): Promise<{ rows: Row[] }> {
        calls.push(text);
        if (text.includes("SELECT role FROM organization_memberships")) {
          return { rows: [{ role: calls.length === 1 ? "admin" : targetRole } as unknown as Row] };
        }
        return { rows: [] as Row[] };
      },
      async transaction<T>(callback: (transaction: SqlExecutor) => Promise<T>): Promise<T> {
        return callback(sql);
      }
    };
    const repo = createPostgresB2BRepository(sql);
    await assert.rejects(
      repo.updateMemberRole("org_a", "member_2", "admin_1", "admin", targetRole === "viewer" ? "admin" : "viewer"),
      /INSUFFICIENT_MEMBER_ROLE/
    );
    assert.equal(calls.some((text) => text.includes("UPDATE organization_memberships")), false);
    assert.equal(calls.some((text) => text.includes("INSERT INTO organization_audit_events")), false);
  }
});


test("lists organization invitations without exposing token hashes and derives lifecycle status", async () => {
  const calls: Array<{ text: string; values: readonly unknown[] }> = [];
  const sql: SqlExecutor = {
    async query<Row extends Record<string, unknown> = Record<string, unknown>>(text: string, values: readonly unknown[] = []): Promise<{ rows: Row[] }> {
      calls.push({ text, values });
      return { rows: [{
        id: "invite-1", role: "viewer", created_at: "2026-01-01T00:00:00Z",
        expires_at: "2099-01-01T00:00:00Z", accepted_at: null, revoked_at: null
      } as unknown as Row] };
    },
    async transaction<T>(callback: (transaction: SqlExecutor) => Promise<T>): Promise<T> { return callback(sql); }
  };
  const repo = createPostgresB2BRepository(sql);
  const invitations = await repo.listOrganizationInvitations("org_a");
  assert.equal(invitations[0].status, "active");
  const invitationQuery = calls.find((call) => call.text.includes("FROM organization_invitations"))!;
  assert.deepEqual(invitationQuery.values, ["org_a"]);
  assert.match(invitationQuery.text, /WHERE organization_id = \$1/);
  assert.doesNotMatch(invitationQuery.text, /token_hash/);
  assert.equal("tokenHash" in invitations[0], false);
});

test("revokes an active invitation under locks and writes audit in the same transaction", async () => {
  const calls: Array<{ text: string; values: readonly unknown[]; inTransaction: boolean }> = [];
  let inTransaction = false;
  const sql: SqlExecutor = {
    async query<Row extends Record<string, unknown> = Record<string, unknown>>(text: string, values: readonly unknown[] = []): Promise<{ rows: Row[] }> {
      calls.push({ text, values, inTransaction });
      if (text.includes("SELECT role FROM organization_memberships")) return { rows: [{ role: "owner" } as unknown as Row] };
      if (text.includes("SELECT accepted_at, revoked_at")) return { rows: [{ accepted_at: null, revoked_at: null, expires_at: "2099-01-01T00:00:00Z" } as unknown as Row] };
      if (text.includes("UPDATE organization_invitations")) return { rows: [{ id: "invite-1" } as unknown as Row] };
      return { rows: [] as Row[] };
    },
    async transaction<T>(callback: (transaction: SqlExecutor) => Promise<T>): Promise<T> {
      inTransaction = true;
      try { return await callback(sql); } finally { inTransaction = false; }
    }
  };
  const repo = createPostgresB2BRepository(sql);
  assert.equal(await repo.revokeOrganizationInvitation("org_a", "invite-1", "owner-1", "owner"), true);
  assert.ok(calls.some((call) => call.text.includes("FOR UPDATE") && call.values[1] === "owner-1"));
  assert.ok(calls.some((call) => call.text.includes("FOR UPDATE") && call.values[1] === "invite-1"));
  const audit = calls.find((call) => call.text.includes("member.invitation_revoked"));
  assert.ok(audit?.inTransaction);
  assert.deepEqual(audit?.values.slice(1), ["org_a", "owner-1", "invite-1"]);
});

test("refuses invitation revocation when the actor role changed before the transaction", async () => {
  const sql: SqlExecutor = {
    async query<Row extends Record<string, unknown> = Record<string, unknown>>(): Promise<{ rows: Row[] }> {
      return { rows: [{ role: "viewer" } as unknown as Row] };
    },
    async transaction<T>(callback: (transaction: SqlExecutor) => Promise<T>): Promise<T> {
      return callback(sql);
    }
  };
  const repo = createPostgresB2BRepository(sql);
  await assert.rejects(
    repo.revokeOrganizationInvitation("org_a", "invite-1", "actor-1", "owner"),
    /INVITATION_PERMISSION_CHANGED/
  );
});


test("persists, checks, and revokes Telegram sessions in PostgreSQL", async () => {
  const calls: Array<{ text: string; values: readonly unknown[] }> = [];
  let active = true;
  const sql: SqlExecutor = {
    async query<Row extends Record<string, unknown> = Record<string, unknown>>(text: string, values: readonly unknown[] = []): Promise<{ rows: Row[] }> {
      calls.push({ text, values });
      if (text.includes("SELECT EXISTS")) return { rows: [{ active } as unknown as Row] };
      if (text.includes("UPDATE telegram_auth_sessions")) active = false;
      return { rows: [] as Row[] };
    }
  };
  const repo = createPostgresB2BRepository(sql);
  const expiry = new Date("2026-12-06T00:00:00Z");
  await repo.createAuthSession("00000000-0000-4000-8000-000000000001", 42, expiry);
  assert.equal(await repo.isAuthSessionActive("00000000-0000-4000-8000-000000000001", 42), true);
  await repo.revokeAuthSession("00000000-0000-4000-8000-000000000001");
  assert.equal(await repo.isAuthSessionActive("00000000-0000-4000-8000-000000000001", 42), false);
  assert.match(calls[0].text, /INSERT INTO telegram_auth_sessions/);
  assert.deepEqual(calls[0].values, ["00000000-0000-4000-8000-000000000001", 42, expiry]);
  assert.match(calls[1].text, /revoked_at IS NULL AND expires_at > now\(\)/);
  assert.deepEqual(calls[1].values, ["00000000-0000-4000-8000-000000000001", 42]);
  assert.match(calls[2].text, /SET revoked_at = now\(\)/);
});


test("creates a Telegram session and consumes initData atomically", async () => {
  const calls: Array<{ text: string; values: readonly unknown[]; inTransaction: boolean }> = [];
  let inTransaction = false;
  let replayUsed = false;
  const sql: SqlExecutor = {
    async query<Row extends Record<string, unknown> = Record<string, unknown>>(text: string, values: readonly unknown[] = []): Promise<{ rows: Row[] }> {
      calls.push({ text, values, inTransaction });
      if (text.includes("INSERT INTO telegram_initdata_replays")) {
        if (replayUsed) return { rows: [] as Row[] };
        replayUsed = true;
        return { rows: [{ signature_hash: values[0] } as unknown as Row] };
      }
      return { rows: [] as Row[] };
    },
    async transaction<T>(callback: (transaction: SqlExecutor) => Promise<T>): Promise<T> {
      inTransaction = true;
      try { return await callback(sql); } finally { inTransaction = false; }
    }
  };
  const repo = createPostgresB2BRepository(sql);
  const hash = "b".repeat(64);
  const sessionId = "00000000-0000-4000-8000-000000000001";
  const expiry = new Date("2026-12-06T01:00:00Z");
  const replayExpiry = new Date("2026-12-05T00:05:00Z");
  assert.equal(await repo.createAuthSessionFromInitData(hash, sessionId, 42, expiry, replayExpiry), true);
  assert.equal(await repo.createAuthSessionFromInitData(hash, "00000000-0000-4000-8000-000000000002", 42, expiry, replayExpiry), false);
  assert.equal(calls.filter((call) => call.text.includes("DELETE FROM telegram_initdata_replays")).length, 2);
  assert.equal(calls.filter((call) => call.text.includes("DELETE FROM telegram_auth_sessions")).length, 2);
  assert.equal(calls.filter((call) => call.text.includes("INSERT INTO telegram_auth_sessions")).length, 1);
  assert.ok(calls.every((call) => call.inTransaction));
  assert.deepEqual(calls.find((call) => call.text.includes("INSERT INTO telegram_auth_sessions"))?.values, [sessionId, 42, expiry]);
});


test("rejects malformed invitation token digests before opening a transaction", async () => {
  let databaseCalls = 0;
  let transactionCalls = 0;
  const sql: SqlExecutor = {
    async query<Row extends Record<string, unknown> = Record<string, unknown>>(): Promise<{ rows: Row[] }> {
      databaseCalls += 1;
      return { rows: [] as Row[] };
    },
    async transaction<T>(callback: (transaction: SqlExecutor) => Promise<T>): Promise<T> {
      transactionCalls += 1;
      return callback(sql);
    }
  };
  const repo = createPostgresB2BRepository(sql);
  assert.equal(await repo.acceptOrganizationInvitation(77, "not-a-sha256-digest"), null);
  assert.equal(databaseCalls, 0);
  assert.equal(transactionCalls, 0);
});


test("rejects malformed invitation digests before starting a transaction", async () => {
  let transactionCalls = 0;
  let databaseCalls = 0;
  const sql: SqlExecutor = {
    async query<Row extends Record<string, unknown> = Record<string, unknown>>(): Promise<{ rows: Row[] }> {
      databaseCalls += 1;
      return { rows: [] as Row[] };
    },
    async transaction<T>(callback: (transaction: SqlExecutor) => Promise<T>): Promise<T> {
      transactionCalls += 1;
      return callback(sql);
    }
  };
  const repo = createPostgresB2BRepository(sql);
  await assert.rejects(
    repo.createOrganizationInvitation("org_a", "owner_1", "owner", "viewer", "invalid", new Date("2026-12-10T00:00:00Z")),
    /INVALID_INVITATION_TOKEN_HASH/
  );
  assert.equal(transactionCalls, 0);
  assert.equal(databaseCalls, 0);
});


test("member removal locks actor and target, blocks admins removing admins, and preserves audit atomically", async () => {
  const calls: Array<{ text: string; values: readonly unknown[]; inTransaction: boolean }> = [];
  let inTransaction = false;
  const sql: SqlExecutor = {
    async query<Row extends Record<string, unknown> = Record<string, unknown>>(text: string, values: readonly unknown[] = []): Promise<{ rows: Row[] }> {
      calls.push({ text, values, inTransaction });
      if (text.includes("SELECT role FROM organization_memberships")) {
        const role = values[1] === "owner_1" ? "owner" : "viewer";
        return { rows: [{ role } as unknown as Row] };
      }
      if (text.includes("DELETE FROM organization_memberships")) return { rows: [{ user_id: "member_2" } as unknown as Row] };
      return { rows: [] as Row[] };
    },
    async transaction<T>(callback: (transaction: SqlExecutor) => Promise<T>): Promise<T> {
      inTransaction = true;
      try { return await callback(sql); } finally { inTransaction = false; }
    }
  };
  const repo = createPostgresB2BRepository(sql);
  assert.equal(await repo.removeMember("org_a", "member_2", "owner_1", "owner"), true);
  const locks = calls.filter((call) => call.text.includes("FOR UPDATE"));
  assert.deepEqual(locks.map((call) => call.values), [["org_a", "owner_1"], ["org_a", "member_2"]]);
  const deletion = calls.find((call) => call.text.includes("DELETE FROM organization_memberships"));
  assert.ok(deletion);
  assert.match(deletion.text, /organization_id = \$1 AND user_id = \$2 AND role <> 'owner'/);
  assert.deepEqual(deletion.values, ["org_a", "member_2"]);
  const audit = calls.find((call) => call.text.includes("INSERT INTO organization_audit_events") && call.values[3] === "member.removed");
  assert.ok(audit?.inTransaction);
  assert.deepEqual(audit.values.slice(1), ["org_a", "owner_1", "member.removed", "membership", "member_2"]);

  const adminSql: SqlExecutor = {
    async query<Row extends Record<string, unknown> = Record<string, unknown>>(text: string, values: readonly unknown[] = []): Promise<{ rows: Row[] }> {
      if (text.includes("SELECT role FROM organization_memberships")) return { rows: [{ role: "admin" } as unknown as Row] };
      return { rows: [] as Row[] };
    },
    async transaction<T>(callback: (transaction: SqlExecutor) => Promise<T>): Promise<T> { return callback(adminSql); }
  };
  await assert.rejects(createPostgresB2BRepository(adminSql).removeMember("org_a", "admin_2", "admin_1", "admin"), /INSUFFICIENT_MEMBER_ROLE/);
});

test("customer deletion locks the customer, refuses linked invoices, and writes an audit event atomically", async () => {
  const calls: Array<{ text: string; values: readonly unknown[]; inTransaction: boolean }> = [];
  let inTransaction = false;
  const sql: SqlExecutor = {
    async query<Row extends Record<string, unknown> = Record<string, unknown>>(text: string, values: readonly unknown[] = []): Promise<{ rows: Row[] }> {
      calls.push({ text, values, inTransaction });
      if (text.includes("SELECT role FROM organization_memberships")) return { rows: [{ role: "owner" } as unknown as Row] };
      if (text.includes("SELECT id FROM business_customers")) return { rows: [{ id: "c1" } as unknown as Row] };
      if (text.includes("SELECT id FROM business_invoices")) return { rows: [] as Row[] };
      if (text.includes("DELETE FROM business_customers")) return { rows: [{ id: "c1" } as unknown as Row] };
      return { rows: [] as Row[] };
    },
    async transaction<T>(callback: (transaction: SqlExecutor) => Promise<T>): Promise<T> {
      inTransaction = true;
      try { return await callback(sql); } finally { inTransaction = false; }
    }
  };
  const repo = createPostgresB2BRepository(sql);
  assert.equal(await repo.deleteCustomer("org_a", "owner_1", "c1"), true);
  assert.deepEqual(calls.find((call) => call.text.includes("FROM business_customers") && call.text.includes("FOR UPDATE"))?.values, ["org_a", "c1"]);
  assert.deepEqual(calls.find((call) => call.text.includes("FROM business_invoices"))?.values, ["org_a", "c1"]);
  const deletion = calls.find((call) => call.text.includes("DELETE FROM business_customers"));
  assert.ok(deletion);
  assert.deepEqual(deletion.values, ["org_a", "c1"]);
  const audit = calls.find((call) => call.text.includes("INSERT INTO organization_audit_events") && call.values[3] === "customer.deleted");
  assert.ok(audit?.inTransaction);
  assert.deepEqual(audit.values.slice(1), ["org_a", "owner_1", "customer.deleted", "customer", "c1"]);

  const linkedSql: SqlExecutor = {
    async query<Row extends Record<string, unknown> = Record<string, unknown>>(text: string): Promise<{ rows: Row[] }> {
      if (text.includes("SELECT role FROM organization_memberships")) return { rows: [{ role: "owner" } as unknown as Row] };
      if (text.includes("SELECT id FROM business_customers")) return { rows: [{ id: "c1" } as unknown as Row] };
      if (text.includes("SELECT id FROM business_invoices")) return { rows: [{ id: "i1" } as unknown as Row] };
      return { rows: [] as Row[] };
    },
    async transaction<T>(callback: (transaction: SqlExecutor) => Promise<T>): Promise<T> { return callback(linkedSql); }
  };
  await assert.rejects(createPostgresB2BRepository(linkedSql).deleteCustomer("org_a", "owner_1", "c1"), /CUSTOMER_HAS_INVOICES/);
});


test("persists TON testnet observations through the tenant-scoped database function", async () => {
  const calls: Array<{ text: string; values: readonly unknown[] }> = [];
  let inTransaction = false;
  const sql: SqlExecutor = {
    async query<Row extends Record<string, unknown> = Record<string, unknown>>(text: string, values: readonly unknown[] = []): Promise<{ rows: Row[] }> {
      calls.push({ text, values });
      assert.equal(inTransaction, true);
      if (text.includes("record_ton_testnet_observations")) {
        return { rows: [{ inserted_count: 1 } as unknown as Row] };
      }
      return { rows: [] as Row[] };
    },
    async transaction<T>(callback: (transaction: SqlExecutor) => Promise<T>): Promise<T> {
      inTransaction = true;
      try { return await callback(sql); } finally { inTransaction = false; }
    }
  };
  const repo = createPostgresB2BRepository(sql);
  const transfers = [{
    transactionHash: "A".repeat(64), logicalTime: "123", timestamp: 1796800000,
    source: null, destination: "0:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
    amountNano: "1000000000"
  }];
  assert.equal(await repo.recordTonTestnetObservations("org_a", transfers[0].destination, transfers), 1);
  const call = calls.find((entry) => entry.text.includes("record_ton_testnet_observations"));
  assert.ok(call);
  assert.match(call.text, /public\.record_ton_testnet_observations\(\$1, \$2, \$3::jsonb\)/);
  assert.deepEqual(call.values.slice(0, 2), ["org_a", transfers[0].destination]);
  assert.deepEqual(JSON.parse(String(call.values[2])), transfers);
  assert.deepEqual(calls.find((entry) => entry.text.includes("set_config"))?.values, ["org_a"]);
});

test("looks up the exact tenant-scoped TON observation target for reconciliation", async () => {
  const calls: Array<{ text: string; values: readonly unknown[] }> = [];
  let inTransaction = false;
  const sql: SqlExecutor = {
    async query<Row extends Record<string, unknown> = Record<string, unknown>>(text: string, values: readonly unknown[] = []): Promise<{ rows: Row[] }> {
      calls.push({ text, values });
      assert.equal(inTransaction, true);
      if (text.includes("asset_chain_observations AS o")) {
        return { rows: [{ address: "0:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa", logical_time: "12345" } as unknown as Row] };
      }
      return { rows: [] as Row[] };
    },
    async transaction<T>(callback: (transaction: SqlExecutor) => Promise<T>): Promise<T> {
      inTransaction = true;
      try { return await callback(sql); } finally { inTransaction = false; }
    }
  };
  const repo = createPostgresB2BRepository(sql);
  assert.deepEqual(await repo.getTonTestnetObservationTarget("org_a", "A".repeat(64)), {
    address: "0:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
    logicalTime: "12345"
  });
  const call = calls.find((entry) => entry.text.includes("asset_chain_observations AS o"));
  assert.ok(call);
  assert.match(call.text, /o\.transaction_hash = \$2/);
  assert.deepEqual(call.values, ["org_a", "A".repeat(64)]);
  assert.deepEqual(calls.find((entry) => entry.text.includes("set_config"))?.values, ["org_a"]);
});

test("records append-only TON provider checks through the tenant-scoped database function", async () => {
  const calls: Array<{ text: string; values: readonly unknown[] }> = [];
  let inTransaction = false;
  const sql: SqlExecutor = {
    async query<Row extends Record<string, unknown> = Record<string, unknown>>(text: string, values: readonly unknown[] = []): Promise<{ rows: Row[] }> {
      calls.push({ text, values });
      assert.equal(inTransaction, true);
      return { rows: [] as Row[] };
    },
    async transaction<T>(callback: (transaction: SqlExecutor) => Promise<T>): Promise<T> {
      inTransaction = true;
      try { return await callback(sql); } finally { inTransaction = false; }
    }
  };
  const repo = createPostgresB2BRepository(sql);
  await repo.recordTonTestnetObservationCheck("org_a", "A".repeat(64), "provider_seen");
  const call = calls.find((entry) => entry.text.includes("record_ton_testnet_observation_check"));
  assert.ok(call);
  assert.match(call.text, /public\.record_ton_testnet_observation_check\(\$1, \$2, \$3\)/);
  assert.deepEqual(call.values, ["org_a", "A".repeat(64), "provider_seen"]);
  assert.deepEqual(calls.find((entry) => entry.text.includes("set_config"))?.values, ["org_a"]);
  await assert.rejects(repo.recordTonTestnetObservationCheck("org_a", "bad hash", "provider_seen"), /INVALID_TESTNET_OBSERVATION_HASH/);
 });

test("reads and advances the TON testnet cursor in the same tenant-scoped transaction as a page", async () => {
  const calls: Array<{ text: string; values: readonly unknown[] }> = [];
  let inTransaction = false;
  const sql: SqlExecutor = {
    async query<Row extends Record<string, unknown> = Record<string, unknown>>(text: string, values: readonly unknown[] = []): Promise<{ rows: Row[] }> {
      calls.push({ text, values });
      assert.equal(inTransaction, true);
      if (text.includes("SELECT history_cursor_lt")) {
        return { rows: [{ history_cursor_lt: "456", history_cursor_hash: "B".repeat(64), history_backfill_complete: false } as unknown as Row] };
      }
      if (text.includes("record_ton_testnet_observations")) {
        return { rows: [{ inserted_count: 1 } as unknown as Row] };
      }
      return { rows: [] as Row[] };
    },
    async transaction<T>(callback: (transaction: SqlExecutor) => Promise<T>): Promise<T> {
      inTransaction = true;
      try { return await callback(sql); } finally { inTransaction = false; }
    }
  };
  const repo = createPostgresB2BRepository(sql);
  const address = "0:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
  assert.deepEqual(await repo.getTonTestnetObservationCursor("org_a", address), {
    lt: "456", hash: "B".repeat(64), backfillComplete: false
  });
  const transfers = [{
    transactionHash: "A".repeat(64), logicalTime: "123", timestamp: 1796800000,
    source: null, destination: address, amountNano: "1000000000"
  }];
  assert.equal(await repo.recordTonTestnetObservationPage(
    "org_a", address, transfers, { lt: "123", hash: "A".repeat(64) }, false
  ), 1);
  const cursorUpdate = calls.find((entry) => entry.text.includes("update_ton_testnet_observation_cursor"));
  assert.deepEqual(cursorUpdate?.values, ["org_a", address, "123", "A".repeat(64), false]);
  assert.ok(calls.findIndex((entry) => entry.text.includes("record_ton_testnet_observations")) <
    calls.findIndex((entry) => entry.text.includes("update_ton_testnet_observation_cursor")));
  assert.equal(calls.filter((entry) => entry.text.includes("set_config")).length, 2);
});

test("keeps a completed TON history backfill in latest-page polling mode", async () => {
  const calls: Array<{ text: string; values: readonly unknown[] }> = [];
  const sql: SqlExecutor = {
    async query<Row extends Record<string, unknown> = Record<string, unknown>>(text: string, values: readonly unknown[] = []): Promise<{ rows: Row[] }> {
      calls.push({ text, values });
      if (text.includes("SELECT history_cursor_lt")) {
        return { rows: [{
          history_cursor_lt: null,
          history_cursor_hash: null,
          history_backfill_complete: true
        } as unknown as Row] };
      }
      if (text.includes("record_ton_testnet_observations")) {
        return { rows: [{ inserted_count: 0 } as unknown as Row] };
      }
      return { rows: [] as Row[] };
    },
    async transaction<T>(callback: (transaction: SqlExecutor) => Promise<T>): Promise<T> {
      return callback(sql);
    }
  };
  const repo = createPostgresB2BRepository(sql);
  const address = "0:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
  const state = await repo.getTonTestnetObservationCursor("org_a", address);
  assert.deepEqual(state, { lt: null, hash: null, backfillComplete: true });
  assert.equal(await repo.recordTonTestnetObservationPage("org_a", address, [], null, true), 0);
  const update = calls.find((entry) => entry.text.includes("update_ton_testnet_observation_cursor"));
  assert.deepEqual(update?.values, ["org_a", address, null, null, true]);
});

test("rejects TON testnet observation batches above one hundred before database work", async () => {
  const sql: SqlExecutor = {
    async query<Row extends Record<string, unknown> = Record<string, unknown>>(): Promise<{ rows: Row[] }> {
      throw new Error("Database should not be called");
    },
    async transaction<T>(callback: (transaction: SqlExecutor) => Promise<T>): Promise<T> {
      return callback(sql);
    }
  };
  const repo = createPostgresB2BRepository(sql);
  await assert.rejects(
    repo.recordTonTestnetObservations("org_a", "0:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
      Array.from({ length: 101 }, () => ({
        transactionHash: "A".repeat(64), logicalTime: null, timestamp: null,
        source: null, destination: "0:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
        amountNano: "1"
      }))),
    /INVALID_TESTNET_OBSERVATIONS/
  );
});


test("lists persisted TON testnet observations under the selected tenant context", async () => {
  const calls: Array<{ text: string; values: readonly unknown[] }> = [];
  let inTransaction = false;
  const sql: SqlExecutor = {
    async query<Row extends Record<string, unknown> = Record<string, unknown>>(text: string, values: readonly unknown[] = []): Promise<{ rows: Row[] }> {
      calls.push({ text, values });
      assert.equal(inTransaction, true);
      if (text.includes("FROM public.asset_chain_observations")) {
        return { rows: [{
          transaction_hash: "A".repeat(64), logical_time: "123", source_address: null,
          destination_address: "0:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
          amount_atomic: "1000000000", block_utime: "1796800000", observed_at: "2026-12-09T12:00:00Z", finality_status: "unverified"
        } as unknown as Row] };
      }
      return { rows: [] as Row[] };
    },
    async transaction<T>(callback: (transaction: SqlExecutor) => Promise<T>): Promise<T> {
      inTransaction = true;
      try { return await callback(sql); } finally { inTransaction = false; }
    }
  };
  const repo = createPostgresB2BRepository(sql);
  const observations = await repo.listTonTestnetObservations(
    "org_a", "0:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa", 25
  );
  assert.equal(observations.length, 1);
  assert.equal(observations[0].amountNano, "1000000000");
  assert.equal(observations[0].timestamp, 1796800000);
  assert.equal(observations[0].finalityStatus, "unverified");
  const query = calls.find((entry) => entry.text.includes("FROM public.asset_chain_observations"))!;
  assert.deepEqual(query.values, [
    "org_a", "0:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa", 25
  ]);
  assert.match(query.text, /o\.organization_id = \$1/);
  assert.deepEqual(calls.find((entry) => entry.text.includes("set_config"))?.values, ["org_a"]);
});
