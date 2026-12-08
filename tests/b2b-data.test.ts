import test from "node:test";
import assert from "node:assert/strict";
import {
  createOrganizationCustomer,
  createOrganizationInvoice,
  voidOrganizationInvoice,
  updateOrganizationMemberRole,
  removeOrganizationMember,
  transferOrganizationOwnership,
  deleteOrganizationCustomer,
  listOrganizationCustomers,
  listOrganizationInvoices,
  type BusinessCustomer,
  type BusinessInvoice,
  type OrganizationDataRepository
} from "../lib/b2b-data.ts";
import type { TelegramSession } from "../lib/telegram-session.ts";

const NOW = Math.floor(Date.now() / 1000);
const session: TelegramSession = { telegramUserId: 42, issuedAt: NOW - 10, expiresAt: NOW + 3600, sessionId: "00000000-0000-4000-8000-000000000001" };

function fixture(role: "owner" | "admin" | "accountant" | "viewer" | null = "owner") {
  const calls: string[] = [];
  const customers: BusinessCustomer[] = [];
  const invoices: BusinessInvoice[] = [];
  const repository: OrganizationDataRepository = {
    async findAppUserIdByAuthSubject(subject) { calls.push("identity:" + subject); return "internal-user"; },
    async findMembershipRole(org, user) { calls.push("membership:" + org + ":" + user); return role; },
    async listAuditEvents(org) { calls.push("list-audit:" + org); return []; },
    async listMembers(org) { calls.push("list-members:" + org); return []; },
    async updateMemberRole(org, targetUserId, actorUserId, actorRole, nextRole) {
      calls.push("update-member:" + org + ":" + targetUserId + ":" + actorUserId + ":" + actorRole + ":" + nextRole);
      return { userId: targetUserId, displayName: null, email: null, role: nextRole, joinedAt: null };
    },
    async removeMember(org, targetUserId, actorUserId, actorRole) {
      calls.push("remove-member:" + org + ":" + targetUserId + ":" + actorUserId + ":" + actorRole);
      return targetUserId !== "missing" && targetUserId !== "owner";
    },
    async listCustomers(org) { calls.push("list-customers:" + org); return customers; },
    async createCustomer(org, user, input) {
      calls.push("create-customer:" + org + ":" + user);
      const record = { id: "customer_1", ...input, createdAt: new Date().toISOString() };
      customers.push(record);
      return record;
    },
    async updateCustomer(org, user, customerId, input) {
      calls.push("update-customer:" + org + ":" + user + ":" + customerId);
      const record = customers.find((item) => item.id === customerId);
      if (!record) return null;
      Object.assign(record, input);
      return record;
    },
    async deleteCustomer(org, user, customerId) {
      calls.push("delete-customer:" + org + ":" + user + ":" + customerId);
      if (invoices.some((invoice) => invoice.customerId === customerId)) throw new Error("CUSTOMER_HAS_INVOICES");
      const index = customers.findIndex((item) => item.id === customerId);
      if (index < 0) return false;
      customers.splice(index, 1);
      return true;
    },
    async listInvoices(org) { calls.push("list-invoices:" + org); return invoices; },
    async createInvoice(org, user, input) {
      calls.push("create-invoice:" + org + ":" + user);
      const record = { id: "invoice_1", ...input, status: "draft" as const, description: input.description ?? null, dueDate: input.dueDate ?? null, createdAt: new Date().toISOString() };
      invoices.push(record);
      return record;
    },
    async voidInvoice(org, user, invoiceId) {
      calls.push("void-invoice:" + org + ":" + user + ":" + invoiceId);
      const record = invoices.find((item) => item.id === invoiceId && item.status === "draft");
      if (!record) return null;
      record.status = "void";
      return record;
    }
  };
  return { repository, calls, customers, invoices };
}

test("customer reads require a real membership and pass only the authorized tenant", async () => {
  const { repository, calls } = fixture("viewer");
  const result = await listOrganizationCustomers(session, "org_a", repository);
  assert.deepEqual(result, { ok: true, value: [] });
  assert.equal(calls.at(-1), "list-customers:org_a");
  const denied = await listOrganizationCustomers(session, "org_b", {
    ...repository,
    async findMembershipRole() { return null; }
  });
  assert.deepEqual(denied, { ok: false, status: 404, reason: "organization_not_found" });
});

test("customer writes allow owner/admin only and use the session-derived user id", async () => {
  const admin = fixture("admin");
  const result = await createOrganizationCustomer(session, "org_a", { name: " Acme ", email: "BILLING@ACME.COM" }, admin.repository);
  assert.equal(result.ok, true);
  assert.deepEqual(admin.customers[0] && { name: admin.customers[0].name, email: admin.customers[0].email }, {
    name: "Acme", email: "billing@acme.com"
  });
  assert.ok(admin.calls.includes("create-customer:org_a:internal-user"));

  const accountant = fixture("accountant");
  assert.deepEqual(await createOrganizationCustomer(session, "org_a", { name: "Acme", email: "a@b.co" }, accountant.repository), {
    ok: false, status: 403, reason: "insufficient_role"
  });
});

test("invoice writes are available to accountant/admin/owner but not viewer", async () => {
  for (const role of ["owner", "admin", "accountant"] as const) {
    const f = fixture(role);
    const result = await createOrganizationInvoice(session, "org_a", {
      customerId: "customer_1", amount: "12.340000001", currency: "USDT", description: "Consulting", dueDate: "2026-12-31"
    }, f.repository);
    assert.equal(result.ok, true, role);
    assert.ok(f.calls.includes("create-invoice:org_a:internal-user"));
  }
  const viewer = fixture("viewer");
  assert.deepEqual(await createOrganizationInvoice(session, "org_a", {
    customerId: "customer_1", amount: "1", currency: "TON"
  }, viewer.repository), { ok: false, status: 403, reason: "insufficient_role" });
});

test("only invoice managers can void an existing draft", async () => {
  const owner = fixture("owner");
  owner.invoices.push({ id: "invoice_1", customerId: "customer_1", amount: "5", currency: "USDT", status: "draft", description: null, dueDate: null, createdAt: new Date().toISOString() });
  const result = await voidOrganizationInvoice(session, "org_a", "invoice_1", owner.repository);
  assert.equal(result.ok, true);
  assert.equal(owner.invoices[0].status, "void");
  assert.ok(owner.calls.includes("void-invoice:org_a:internal-user:invoice_1"));

  const viewer = fixture("viewer");
  assert.deepEqual(await voidOrganizationInvoice(session, "org_a", "invoice_1", viewer.repository), {
    ok: false, status: 403, reason: "insufficient_role"
  });

  assert.deepEqual(await voidOrganizationInvoice(session, "org_a", "../invoice", owner.repository), {
    ok: false, status: 400, reason: "invalid_invoice_id"
  });
});

test("invoice reads are tenant-scoped and permitted to every member", async () => {
  const f = fixture("viewer");
  const result = await listOrganizationInvoices(session, "org_a", f.repository);
  assert.deepEqual(result, { ok: true, value: [] });
  assert.ok(f.calls.includes("list-invoices:org_a"));
});

test("rejects malformed customers and invoices before any write", async () => {
  const f = fixture();
  for (const input of [
    null, {}, { name: " ", email: "a@b.co" }, { name: "A", email: "invalid" },
    { name: "A", email: "a@b.co", organizationId: "org_b" }
  ]) {
    const result = await createOrganizationCustomer(session, "org_a", input, f.repository);
    assert.deepEqual(result, { ok: false, status: 400, reason: "invalid_customer" });
  }
  for (const input of [
    null, {}, { customerId: "../other", amount: "1", currency: "USDT" },
    { customerId: "c1", amount: "1e3", currency: "USDT" },
    { customerId: "c1", amount: "0", currency: "USDT" },
    { customerId: "c1", amount: "1000000000001", currency: "USDT" },
    { customerId: "c1", amount: "1.1234567890", currency: "USDT" },
    { customerId: "c1", amount: "1", currency: "BTC" },
    { customerId: "c1", amount: "1", currency: "TON", organizationId: "org_b" },
    { customerId: "c1", amount: "1", currency: "TON", dueDate: "2026-02-30" },
    { customerId: "c1", amount: "1", currency: "TON", dueDate: "2026-13-01" },
    { customerId: "c1", amount: "1", currency: "TON", dueDate: "2026-04-31" },
    { customerId: "c1", amount: "1", currency: "TON", dueDate: "12/31/2026" },
    { customerId: "c1", amount: "1", currency: "TON", dueDate: 20261231 }
  ]) {
    const result = await createOrganizationInvoice(session, "org_a", input, f.repository);
    assert.deepEqual(result, { ok: false, status: 400, reason: "invalid_invoice" });
  }
  assert.equal(f.calls.filter((call) => call.startsWith("create-")).length, 0);
});

test("maps missing customer and duplicate email repository conflicts to safe errors", async () => {
  const missing = fixture();
  missing.repository.createInvoice = async () => { throw new Error("CUSTOMER_NOT_IN_ORGANIZATION"); };
  assert.deepEqual(await createOrganizationInvoice(session, "org_a", {
    customerId: "customer_1", amount: "2", currency: "TON"
  }, missing.repository), { ok: false, status: 404, reason: "customer_not_found" });

  const conflict = fixture();
  conflict.repository.createCustomer = async () => { throw new Error("CUSTOMER_EMAIL_CONFLICT"); };
  assert.deepEqual(await createOrganizationCustomer(session, "org_a", {
    name: "Acme", email: "a@b.co"
  }, conflict.repository), { ok: false, status: 400, reason: "customer_email_conflict" });
});

test("only owner/admin can update another member role; self and owner role changes are rejected", async () => {
  const owner = fixture("owner");
  const changed = await updateOrganizationMemberRole(session, "org_a", { userId: "member_2", role: "accountant" }, owner.repository);
  assert.equal(changed.ok, true);
  assert.ok(owner.calls.includes("update-member:org_a:member_2:internal-user:owner:accountant"));

  const admin = fixture("admin");
  assert.equal((await updateOrganizationMemberRole(session, "org_a", { userId: "member_2", role: "viewer" }, admin.repository)).ok, true);

  const viewer = fixture("viewer");
  assert.deepEqual(await updateOrganizationMemberRole(session, "org_a", { userId: "member_2", role: "viewer" }, viewer.repository), {
    ok: false, status: 403, reason: "insufficient_role"
  });
  assert.deepEqual(await updateOrganizationMemberRole(session, "org_a", { userId: "internal-user", role: "viewer" }, owner.repository), {
    ok: false, status: 400, reason: "cannot_change_own_role"
  });
  assert.deepEqual(await updateOrganizationMemberRole(session, "org_a", { userId: "member_2", role: "owner" }, owner.repository), {
    ok: false, status: 400, reason: "invalid_member_role"
  });
});


test("member removal is restricted to owners/admins, blocks self-removal, and protects owners/admin peers", async () => {
  const owner = fixture("owner");
  assert.deepEqual(await removeOrganizationMember(session, "org_a", { userId: "member_2" }, owner.repository), {
    ok: true, value: { removed: true }
  });
  assert.ok(owner.calls.includes("remove-member:org_a:member_2:internal-user:owner"));
  assert.deepEqual(await removeOrganizationMember(session, "org_a", { userId: "internal-user" }, owner.repository), {
    ok: false, status: 400, reason: "cannot_remove_self"
  });
  assert.deepEqual(await removeOrganizationMember(session, "org_a", { userId: "owner" }, owner.repository), {
    ok: false, status: 404, reason: "member_not_found_or_not_removable"
  });

  const admin = fixture("admin");
  admin.repository.removeMember = async () => { throw new Error("INSUFFICIENT_MEMBER_ROLE"); };
  assert.deepEqual(await removeOrganizationMember(session, "org_a", { userId: "member_2" }, admin.repository), {
    ok: false, status: 403, reason: "insufficient_role"
  });
  assert.deepEqual(await removeOrganizationMember(session, "org_a", { userId: "member_2" }, fixture("viewer").repository), {
    ok: false, status: 403, reason: "insufficient_role"
  });
  assert.deepEqual(await removeOrganizationMember(session, "org_a", { userId: "../other" }, owner.repository), {
    ok: false, status: 400, reason: "invalid_member"
  });
});

test("customer deletion is tenant-authorized and blocked when invoices exist", async () => {
  const owner = fixture("owner");
  owner.customers.push({ id: "customer_1", name: "Acme", email: "a@b.co", createdAt: new Date().toISOString() });
  assert.deepEqual(await deleteOrganizationCustomer(session, "org_a", { customerId: "customer_1" }, owner.repository), {
    ok: true, value: { deleted: true }
  });
  assert.ok(owner.calls.includes("delete-customer:org_a:internal-user:customer_1"));

  const linked = fixture("admin");
  linked.invoices.push({ id: "invoice_1", customerId: "customer_1", amount: "1", currency: "TON", status: "draft", description: null, dueDate: null, createdAt: new Date().toISOString() });
  assert.deepEqual(await deleteOrganizationCustomer(session, "org_a", { customerId: "customer_1" }, linked.repository), {
    ok: false, status: 409, reason: "customer_has_invoices"
  });
  assert.deepEqual(await deleteOrganizationCustomer(session, "org_a", { customerId: "../other" }, owner.repository), {
    ok: false, status: 400, reason: "invalid_customer"
  });
  assert.deepEqual(await deleteOrganizationCustomer(session, "org_a", { customerId: "customer_1" }, fixture("viewer").repository), {
    ok: false, status: 403, reason: "insufficient_role"
  });
});


test("ownership transfer is owner-only, validates the target, and derives the actor from the verified session", async () => {
  const owner = fixture("owner");
  const calls: string[] = [];
  owner.repository.transferOwnership = async (org, actor, target) => {
    calls.push(`${org}:${actor}:${target}`);
    return target !== "missing";
  };
  assert.deepEqual(await transferOrganizationOwnership(session, "org_a", { targetUserId: "member_2" }, owner.repository), {
    ok: true, value: { transferred: true, newOwnerUserId: "member_2" }
  });
  assert.deepEqual(calls, ["org_a:internal-user:member_2"]);
  assert.deepEqual(await transferOrganizationOwnership(session, "org_a", { targetUserId: "missing" }, owner.repository), {
    ok: false, status: 404, reason: "target_member_not_found"
  });
  assert.deepEqual(await transferOrganizationOwnership(session, "org_a", { targetUserId: "internal-user" }, owner.repository), {
    ok: false, status: 400, reason: "cannot_transfer_ownership_to_self"
  });
  assert.deepEqual(await transferOrganizationOwnership(session, "org_a", { targetUserId: "../other" }, owner.repository), {
    ok: false, status: 400, reason: "invalid_ownership_transfer"
  });
  assert.deepEqual(await transferOrganizationOwnership(session, "org_a", { targetUserId: "member_2", role: "owner" }, owner.repository), {
    ok: false, status: 400, reason: "invalid_ownership_transfer"
  });

  for (const role of ["admin", "accountant", "viewer"] as const) {
    assert.deepEqual(await transferOrganizationOwnership(session, "org_a", { targetUserId: "member_2" }, fixture(role).repository), {
      ok: false, status: 403, reason: "insufficient_role"
    });
  }
  assert.deepEqual(await transferOrganizationOwnership(null, "org_a", { targetUserId: "member_2" }, owner.repository), {
    ok: false, status: 401, reason: "unauthenticated"
  });
});
