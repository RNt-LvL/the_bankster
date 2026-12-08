import test from "node:test";
import assert from "node:assert/strict";
import { createB2BRouteHandlers } from "../lib/b2b-api.ts";
import { createTelegramSessionToken } from "../lib/telegram-session.ts";
import type { OrganizationDataRepository } from "../lib/b2b-data.ts";

const secret = "test-session-secret-with-at-least-32-bytes";
function repository(): OrganizationDataRepository & { isAuthSessionActive?: (sessionId: string, telegramUserId: number) => Promise<boolean> } {
  return {
    async isAuthSessionActive() { return true; },
    async findAppUserIdByAuthSubject(subject) { return subject === "telegram:77" ? "user_77" : null; },
    async findMembershipRole(org, user) { return org === "org_a" && user === "user_77" ? "owner" : null; },
    async listAuditEvents() { return []; },
    async listMembers() { return [{ userId: "user_77", displayName: null, email: null, role: "owner", joinedAt: null }]; },
    async updateMemberRole(_org, targetUserId, _actorUserId, _actorRole, role) { return { userId: targetUserId, displayName: null, email: null, role, joinedAt: null }; },
    async removeMember() { return true; },
    async listCustomers(org) { return [{ id: org + "_c", name: "Acme", email: "a@b.co", createdAt: "2026-01-01T00:00:00.000Z" }]; },
    async createCustomer(org, user, input) { return { id: org + "_new", ...input, createdAt: "2026-01-01T00:00:00.000Z" }; },
    async updateCustomer(org, user, customerId, input) { return customerId === "org_a_c" ? { id: customerId, ...input, createdAt: "2026-01-01T00:00:00.000Z" } : null; },
    async deleteCustomer(_org, _user, customerId) { if (customerId === "linked") throw new Error("CUSTOMER_HAS_INVOICES"); return customerId === "org_a_c"; },
    async listInvoices(org) { return [{ id: org + "_i", customerId: "c1", amount: "1.25", currency: "USDT", status: "draft", description: null, dueDate: null, createdAt: "2026-01-01T00:00:00.000Z" }]; },
    async createInvoice(org, user, input) { return { id: org + "_new_i", ...input, status: "draft", description: input.description ?? null, dueDate: input.dueDate ?? null, createdAt: "2026-01-01T00:00:00.000Z" }; },
    async voidInvoice(org, user, invoiceId) { return { id: invoiceId, customerId: "c1", amount: "1.25", currency: "USDT", status: "void", description: null, dueDate: null, createdAt: "2026-01-01T00:00:00.000Z" }; }
  };
}
async function authCookie() {
  const token = createTelegramSessionToken(77, secret);
  return "__Host-bankster_session=" + token;
}

test("B2B GET requires a verified session and organization membership", async () => {
  const handlers = createB2BRouteHandlers({ repository: repository(), sessionSecret: secret });
  const denied = await handlers.customers(new Request("https://bankster.test/api/b2b/customers?organizationId=org_a"));
  assert.equal(denied.status, 401);
  const allowed = await handlers.customers(new Request("https://bankster.test/api/b2b/customers?organizationId=org_a", { headers: { cookie: await authCookie() } }));
  assert.equal(allowed.status, 200);
  assert.deepEqual(await allowed.json(), { data: [{ id: "org_a_c", name: "Acme", email: "a@b.co", createdAt: "2026-01-01T00:00:00.000Z" }] });
});

test("B2B POST enforces same-origin, JSON and payload limit", async () => {
  const handlers = createB2BRouteHandlers({ repository: repository(), sessionSecret: secret });
  const cookie = await authCookie();
  const crossOrigin = await handlers.customers(new Request("https://bankster.test/api/b2b/customers?organizationId=org_a", { method: "POST", headers: { cookie, origin: "https://evil.test", "content-type": "application/json" }, body: JSON.stringify({ name: "Acme", email: "a@b.co" }) }));
  assert.equal(crossOrigin.status, 403);
  const wrongType = await handlers.customers(new Request("https://bankster.test/api/b2b/customers?organizationId=org_a", { method: "POST", headers: { cookie, origin: "https://bankster.test", "content-type": "text/plain" }, body: "{}" }));
  assert.equal(wrongType.status, 400);
  const tooLarge = await handlers.customers(new Request("https://bankster.test/api/b2b/customers?organizationId=org_a", { method: "POST", headers: { cookie, origin: "https://bankster.test", "content-type": "application/json" }, body: JSON.stringify({ name: "x".repeat(17000), email: "a@b.co" }) }));
  assert.equal(tooLarge.status, 413);
});

test("B2B POST persists through the scoped service only after role authorization", async () => {
  const handlers = createB2BRouteHandlers({ repository: repository(), sessionSecret: secret });
  const response = await handlers.customers(new Request("https://bankster.test/api/b2b/customers?organizationId=org_a", { method: "POST", headers: { cookie: await authCookie(), origin: "https://bankster.test", "content-type": "application/json" }, body: JSON.stringify({ name: "Acme", email: "a@b.co" }) }));
  assert.equal(response.status, 201);
  assert.equal((await response.json() as { data: { id: string } }).data.id, "org_a_new");
});

test("customer PATCH validates and updates a customer in the authorized organization", async () => {
  const handlers = createB2BRouteHandlers({ repository: repository(), sessionSecret: secret });
  const response = await handlers.customers(new Request("https://bankster.test/api/b2b/customers?organizationId=org_a", {
    method: "PATCH",
    headers: { cookie: await authCookie(), origin: "https://bankster.test", "content-type": "application/json" },
    body: JSON.stringify({ customerId: "org_a_c", name: "  Updated Acme  ", email: "  NEW@EXAMPLE.COM " })
  }));
  assert.equal(response.status, 200);
  assert.deepEqual((await response.json() as { data: { id: string; name: string; email: string } }).data,
    { id: "org_a_c", name: "Updated Acme", email: "new@example.com", createdAt: "2026-01-01T00:00:00.000Z" });

  const invalid = await handlers.customers(new Request("https://bankster.test/api/b2b/customers?organizationId=org_a", {
    method: "PATCH",
    headers: { cookie: await authCookie(), origin: "https://bankster.test", "content-type": "application/json" },
    body: JSON.stringify({ customerId: "../other", name: "Nope", email: "bad" })
  }));
  assert.equal(invalid.status, 400);
});

test("B2B handlers return a generic 503 when the repository is unavailable", async () => {
  const broken = repository();
  broken.listCustomers = async () => { throw new Error("database credentials must not leak"); };
  const handlers = createB2BRouteHandlers({ repository: broken, sessionSecret: secret });
  const response = await handlers.customers(new Request("https://bankster.test/api/b2b/customers?organizationId=org_a", {
    headers: { cookie: await authCookie() }
  }));
  assert.equal(response.status, 503);
  assert.deepEqual(await response.json(), { error: "service_unavailable" });
});

test("B2B POST contains request stream failures as a client error", async () => {
  const handlers = createB2BRouteHandlers({ repository: repository(), sessionSecret: secret });
  const body = new ReadableStream<Uint8Array>({
    pull(controller) { controller.error(new Error("stream failed")); }
  });
  const response = await handlers.customers(new Request("https://bankster.test/api/b2b/customers?organizationId=org_a", {
    method: "POST",
    headers: { cookie: await authCookie(), origin: "https://bankster.test", "content-type": "application/json" },
    body,
    // Required by Node's Request implementation for streaming request bodies.
    duplex: "half"
  } as RequestInit));
  assert.equal(response.status, 400);
  assert.deepEqual(await response.json(), { error: "invalid_request_body" });
});


test("member role PATCH requires a verified session and same-origin request", async () => {
  const handlers = createB2BRouteHandlers({ repository: repository(), sessionSecret: secret });
  const denied = await handlers.members(new Request("https://bankster.test/api/b2b/members?organizationId=org_a", {
    method: "PATCH",
    headers: { origin: "https://bankster.test", "content-type": "application/json" },
    body: JSON.stringify({ userId: "member_2", role: "accountant" })
  }));
  assert.equal(denied.status, 401);

  const crossOrigin = await handlers.members(new Request("https://bankster.test/api/b2b/members?organizationId=org_a", {
    method: "PATCH",
    headers: { cookie: await authCookie(), origin: "https://evil.test", "content-type": "application/json" },
    body: JSON.stringify({ userId: "member_2", role: "accountant" })
  }));
  assert.equal(crossOrigin.status, 403);

  const allowed = await handlers.members(new Request("https://bankster.test/api/b2b/members?organizationId=org_a", {
    method: "PATCH",
    headers: { cookie: await authCookie(), origin: "https://bankster.test", "content-type": "application/json" },
    body: JSON.stringify({ userId: "member_2", role: "accountant" })
  }));
  assert.equal(allowed.status, 200);
  assert.equal((await allowed.json() as { data: { role: string } }).data.role, "accountant");
});


test("viewer can read B2B data but cannot create customers, invoices, or manage members", async () => {
  const viewerRepository = repository();
  viewerRepository.findMembershipRole = async (organizationId, userId) =>
    organizationId === "org_a" && userId === "user_77" ? "viewer" : null;
  const handlers = createB2BRouteHandlers({ repository: viewerRepository, sessionSecret: secret });
  const cookie = await authCookie();

  const customersRead = await handlers.customers(new Request("https://bankster.test/api/b2b/customers?organizationId=org_a", {
    headers: { cookie }
  }));
  assert.equal(customersRead.status, 200);

  const customerCreate = await handlers.customers(new Request("https://bankster.test/api/b2b/customers?organizationId=org_a", {
    method: "POST",
    headers: { cookie, origin: "https://bankster.test", "content-type": "application/json" },
    body: JSON.stringify({ name: "Blocked Co", email: "blocked@example.com" })
  }));
  assert.equal(customerCreate.status, 403);
  assert.deepEqual(await customerCreate.json(), { error: "insufficient_role" });

  const invoiceCreate = await handlers.invoices(new Request("https://bankster.test/api/b2b/invoices?organizationId=org_a", {
    method: "POST",
    headers: { cookie, origin: "https://bankster.test", "content-type": "application/json" },
    body: JSON.stringify({ customerId: "c1", amount: "12.50", currency: "USDT" })
  }));
  assert.equal(invoiceCreate.status, 403);
  assert.deepEqual(await invoiceCreate.json(), { error: "insufficient_role" });

  const memberChange = await handlers.members(new Request("https://bankster.test/api/b2b/members?organizationId=org_a", {
    method: "PATCH",
    headers: { cookie, origin: "https://bankster.test", "content-type": "application/json" },
    body: JSON.stringify({ userId: "member_2", role: "accountant" })
  }));
  assert.equal(memberChange.status, 403);
  assert.deepEqual(await memberChange.json(), { error: "insufficient_role" });
});

test("a member cannot read or write another organization by changing organizationId", async () => {
  const scopedRepository = repository();
  scopedRepository.findMembershipRole = async (organizationId, userId) =>
    organizationId === "org_a" && userId === "user_77" ? "owner" : null;
  const handlers = createB2BRouteHandlers({ repository: scopedRepository, sessionSecret: secret });
  const cookie = await authCookie();

  const readOtherOrg = await handlers.customers(new Request("https://bankster.test/api/b2b/customers?organizationId=org_b", {
    headers: { cookie }
  }));
  assert.equal(readOtherOrg.status, 404);
  assert.deepEqual(await readOtherOrg.json(), { error: "organization_not_found" });

  const writeOtherOrg = await handlers.customers(new Request("https://bankster.test/api/b2b/customers?organizationId=org_b", {
    method: "POST",
    headers: { cookie, origin: "https://bankster.test", "content-type": "application/json" },
    body: JSON.stringify({ name: "Cross Tenant", email: "cross@example.com" })
  }));
  assert.equal(writeOtherOrg.status, 404);
  assert.deepEqual(await writeOtherOrg.json(), { error: "organization_not_found" });
});


test("only invoice managers can void a draft invoice", async () => {
  const ownerHandlers = createB2BRouteHandlers({ repository: repository(), sessionSecret: secret });
  const ownerResponse = await ownerHandlers.invoices(new Request("https://bankster.test/api/b2b/invoices?organizationId=org_a", {
    method: "PATCH", headers: { cookie: await authCookie(), origin: "https://bankster.test", "content-type": "application/json" },
    body: JSON.stringify({ invoiceId: "invoice_1" })
  }));
  assert.equal(ownerResponse.status, 200);
  assert.equal((await ownerResponse.json() as { data: { status: string } }).data.status, "void");

  const viewerRepository = repository();
  viewerRepository.findMembershipRole = async () => "viewer";
  const viewerHandlers = createB2BRouteHandlers({ repository: viewerRepository, sessionSecret: secret });
  const viewerResponse = await viewerHandlers.invoices(new Request("https://bankster.test/api/b2b/invoices?organizationId=org_a", {
    method: "PATCH", headers: { cookie: await authCookie(), origin: "https://bankster.test", "content-type": "application/json" },
    body: JSON.stringify({ invoiceId: "invoice_1" })
  }));
  assert.equal(viewerResponse.status, 403);
  assert.deepEqual(await viewerResponse.json(), { error: "insufficient_role" });
});


test("B2B handlers return 503 instead of 401 when session storage is unavailable", async () => {
  const broken = repository();
  broken.isAuthSessionActive = async () => { throw new Error("database unavailable"); };
  const handlers = createB2BRouteHandlers({ repository: broken, sessionSecret: secret });
  const response = await handlers.customers(new Request("https://bankster.test/api/b2b/customers?organizationId=org_a", {
    headers: { cookie: await authCookie() }
  }));
  assert.equal(response.status, 503);
  assert.deepEqual(await response.json(), { error: "service_unavailable" });
});

test("B2B handlers fail closed with 503 when session revocation checks are not configured", async () => {
  const incomplete = repository();
  delete incomplete.isAuthSessionActive;
  const handlers = createB2BRouteHandlers({ repository: incomplete, sessionSecret: secret });
  const response = await handlers.customers(new Request("https://bankster.test/api/b2b/customers?organizationId=org_a", {
    headers: { cookie: await authCookie() }
  }));
  assert.equal(response.status, 503);
  assert.deepEqual(await response.json(), { error: "service_unavailable" });
});

test("invoice creation preserves TON currency and optional description", async () => {
  const handlers = createB2BRouteHandlers({ repository: repository(), sessionSecret: secret });
  const response = await handlers.invoices(new Request("https://bankster.test/api/b2b/invoices?organizationId=org_a", {
    method: "POST",
    headers: { cookie: await authCookie(), origin: "https://bankster.test", "content-type": "application/json" },
    body: JSON.stringify({ customerId: "c1", amount: "1.250000001", currency: "TON", description: "  Consulting milestone 1  " })
  }));
  assert.equal(response.status, 201);
  const payload = await response.json() as { data: { currency: string; amount: string; description: string; status: string } };
  assert.equal(payload.data.currency, "TON");
  assert.equal(payload.data.amount, "1.250000001");
  assert.equal(payload.data.description, "Consulting milestone 1");
  assert.equal(payload.data.status, "draft");
});

test("audit CSV export is authenticated, tenant-scoped, bounded and formula-safe", async () => {
  const scoped = repository();
  scoped.listAuditEvents = async (organizationId, limit = 100) => {
    assert.equal(organizationId, "org_a");
    assert.equal(limit, 1000);
    return [{
      id: "event_1", actorUserId: "private-internal-user-id", eventType: "customer.created",
      subjectType: "customer", subjectId: "=HYPERLINK(\"https://evil.test\")", createdAt: "2026-12-07T12:00:00.000Z"
    }];
  };
  const handlers = createB2BRouteHandlers({ repository: scoped, sessionSecret: secret });
  const denied = await handlers.audit(new Request("https://bankster.test/api/b2b/audit?organizationId=org_a&format=csv"));
  assert.equal(denied.status, 401);
  const response = await handlers.audit(new Request("https://bankster.test/api/b2b/audit?organizationId=org_a&format=csv", {
    headers: { cookie: await authCookie() }
  }));
  assert.equal(response.status, 200);
  assert.ok((response.headers.get("content-type") ?? "").includes("text/csv"));
  assert.match(response.headers.get("content-disposition") ?? "", /attachment; filename="the-bankster-audit-/);
  assert.match(response.headers.get("cache-control") ?? "", /no-store/);
  const bytes = new Uint8Array(await response.arrayBuffer());
  assert.deepEqual(Array.from(bytes.slice(0, 3)), [0xef, 0xbb, 0xbf]);
  const csv = new TextDecoder().decode(bytes);
  assert.match(csv, /Event ID/);
  assert.ok(csv.includes("'" + "=HYPERLINK"));
  assert.match(csv, /Telegram member/);
  assert.doesNotMatch(csv, /private-internal-user-id/);
});


test("customer DELETE is authenticated, same-origin and refuses customers with invoices", async () => {
  const handlers = createB2BRouteHandlers({ repository: repository(), sessionSecret: secret });
  const denied = await handlers.customers(new Request("https://bankster.test/api/b2b/customers?organizationId=org_a", {
    method: "DELETE", headers: { origin: "https://bankster.test", "content-type": "application/json" }, body: JSON.stringify({ customerId: "org_a_c" })
  }));
  assert.equal(denied.status, 401);

  const crossOrigin = await handlers.customers(new Request("https://bankster.test/api/b2b/customers?organizationId=org_a", {
    method: "DELETE", headers: { cookie: await authCookie(), origin: "https://evil.test", "content-type": "application/json" }, body: JSON.stringify({ customerId: "org_a_c" })
  }));
  assert.equal(crossOrigin.status, 403);

  const deleted = await handlers.customers(new Request("https://bankster.test/api/b2b/customers?organizationId=org_a", {
    method: "DELETE", headers: { cookie: await authCookie(), origin: "https://bankster.test", "content-type": "application/json" }, body: JSON.stringify({ customerId: "org_a_c" })
  }));
  assert.equal(deleted.status, 200);
  assert.deepEqual(await deleted.json(), { data: { deleted: true } });

  const linked = await handlers.customers(new Request("https://bankster.test/api/b2b/customers?organizationId=org_a", {
    method: "DELETE", headers: { cookie: await authCookie(), origin: "https://bankster.test", "content-type": "application/json" }, body: JSON.stringify({ customerId: "linked" })
  }));
  assert.equal(linked.status, 409);
  assert.deepEqual(await linked.json(), { error: "customer_has_invoices" });
});

test("member DELETE requires same-origin owner/admin access", async () => {
  const handlers = createB2BRouteHandlers({ repository: repository(), sessionSecret: secret });
  const denied = await handlers.members(new Request("https://bankster.test/api/b2b/members?organizationId=org_a", {
    method: "DELETE", headers: { origin: "https://bankster.test", "content-type": "application/json" }, body: JSON.stringify({ userId: "member_2" })
  }));
  assert.equal(denied.status, 401);
  const removed = await handlers.members(new Request("https://bankster.test/api/b2b/members?organizationId=org_a", {
    method: "DELETE", headers: { cookie: await authCookie(), origin: "https://bankster.test", "content-type": "application/json" }, body: JSON.stringify({ userId: "member_2" })
  }));
  assert.equal(removed.status, 200);
  assert.deepEqual(await removed.json(), { data: { removed: true } });
});
