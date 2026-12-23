import assert from "node:assert/strict";
import { createHmac } from "node:crypto";

const baseUrl = process.env.BANKSTER_API_URL ?? "https://br-gentle-salad-bgd000mg-banksterapi.compute.c-9.eu-central-1.aws.neon.tech";
const botToken = "123456789:TEST_TOKEN_FOR_UNIT_TESTS_ONLY";
const organizationId = "org_stage2_test_20261223";
const customerEmail = "stage2-e2e-" + Date.now().toString(36) + "@example.invalid";
const invitedTelegramId = 900000000000 + (Date.now() % 100000000);
const users = {
  owner: { telegramId: 987654321, userId: "11111111-1111-4111-8111-111111111111" },
  admin: { telegramId: 987654322, userId: "22222222-2222-4222-8222-222222222222" },
  invited: { telegramId: invitedTelegramId, userId: "tg_" + invitedTelegramId }
};

function signedInitData(telegramId) {
  const values = {
    auth_date: String(Math.floor(Date.now() / 1000)),
    query_id: "stage2-live-" + telegramId,
    user: JSON.stringify({ id: telegramId, first_name: "Stage2 Test User" })
  };
  const dataCheckString = Object.entries(values)
    .sort(([left], [right]) => left < right ? -1 : left > right ? 1 : 0)
    .map(([key, value]) => key + "=" + value)
    .join("\n");
  const secretKey = createHmac("sha256", "WebAppData").update(botToken).digest();
  const hash = createHmac("sha256", secretKey).update(dataCheckString).digest("hex");
  return new URLSearchParams({ ...values, hash }).toString();
}

async function call(user, route, method = "GET", query = {}, body = {}, expectedStatus = 200) {
  const response = await fetch(baseUrl + "/v1/b2b/dispatch", {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json" },
    body: JSON.stringify({
      initData: signedInitData(user.telegramId),
      route,
      method,
      query,
      body
    })
  });
  const payload = await response.json();
  assert.match(response.headers.get("cache-control") ?? "", /no-store/i, route + " must not be cached");
  assert.equal(response.status, expectedStatus, route + " " + method + ": " + JSON.stringify(payload));
  if (response.ok) assert.equal(payload.identity?.telegramUserId, user.telegramId, route + " returned a mismatched verified identity");
  return payload;
}

const organizations = await call(users.owner, "b2bOrganizations");
assert.ok(organizations.data.some((item) => item.organizationId === organizationId));
const migrationExport = await call(users.owner, "b2bMigrationExport", "GET", { organizationId });
assert.equal(migrationExport.data.schemaVersion, 1);
assert.equal(migrationExport.data.organization.id, organizationId);
assert.equal(migrationExport.data.organization.owner_user_id, users.owner.userId);
assert.ok(migrationExport.data.tables.app_users.length >= 1);
assert.ok(migrationExport.data.tables.organization_memberships.length >= 1);
for (const [tableName, rows] of Object.entries(migrationExport.data.tables)) {
  assert.equal(migrationExport.data.counts[tableName], rows.length, "export count mismatch: " + tableName);
}
assert.ok(!("telegram_auth_sessions" in migrationExport.data.tables));
assert.ok(!("telegram_initdata_replays" in migrationExport.data.tables));

let workspace = await call(users.owner, "b2bWorkspace", "GET", { organizationId });
if (workspace.role !== "owner") {
  const currentMembers = await call(users.owner, "b2bMembers", "GET", { organizationId });
  const adminMember = currentMembers.data.find((item) => item.userId === users.admin.userId);
  if (adminMember?.role === "owner") {
    await call(users.admin, "b2bTransferOwnership", "POST", { organizationId }, {
      targetUserId: users.owner.userId
    });
    workspace = await call(users.owner, "b2bWorkspace", "GET", { organizationId });
  }
}
assert.equal(workspace.organizationId, organizationId);
assert.equal(workspace.role, "owner");
const bootstrapped = await call(users.owner, "b2bWorkspace", "POST");
assert.equal(bootstrapped.organizationId, organizationId);

const customer = await call(users.owner, "b2bCustomers", "POST", { organizationId }, {
  name: "Stage 2 E2E Customer",
  email: customerEmail
}, 201);
const customerId = customer.data.id;
assert.ok(customerId);
const customerList = await call(users.owner, "b2bCustomers", "GET", { organizationId });
assert.ok(customerList.data.some((item) => item.id === customerId));
const customerUpdated = await call(users.owner, "b2bCustomers", "PATCH", { organizationId }, {
  customerId, name: "Stage 2 E2E Customer Updated", email: customerEmail
});
assert.equal(customerUpdated.data.name, "Stage 2 E2E Customer Updated");

const invoice = await call(users.owner, "b2bInvoices", "POST", { organizationId }, {
  customerId, amount: "12.5", currency: "TON", description: "Stage 2 E2E invoice", dueDate: null
}, 201);
const invoiceId = invoice.data.id;
assert.ok(invoiceId);
const invoiceVoided = await call(users.owner, "b2bInvoices", "PATCH", { organizationId }, { invoiceId });
assert.equal(invoiceVoided.data.status, "void");
await call(users.owner, "b2bCustomers", "DELETE", { organizationId }, { customerId }, 409);

const members = await call(users.owner, "b2bMembers", "GET", { organizationId });
assert.ok(members.data.some((item) => item.userId === users.admin.userId && item.role === "admin"));
const audit = await call(users.owner, "b2bAudit", "GET", { organizationId });
assert.ok(audit.data.some((item) => item.eventType === "customer.created"));
const auditCsv = await call(users.owner, "b2bAudit", "GET", { organizationId, format: "csv" });
assert.ok(typeof auditCsv.csv === "string" && auditCsv.csv.includes("Event ID"));

const invitation = await call(users.owner, "b2bInvitations", "POST", {}, {
  organizationId, role: "accountant"
}, 201);
assert.equal(typeof invitation.data.token, "string");
assert.equal(invitation.data.token.length, 43);
const invitations = await call(users.owner, "b2bInvitations", "GET", { organizationId });
assert.ok(invitations.data.some((item) => item.id === invitation.data.id));
const accepted = await call(users.invited, "b2bAcceptInvitation", "POST", {}, { token: invitation.data.token });
assert.equal(accepted.data.organizationId, organizationId);
assert.equal(accepted.data.role, "accountant");
const accountantInvoice = await call(users.invited, "b2bInvoices", "POST", { organizationId }, {
  customerId, amount: "1.25", currency: "USDT", description: "Accountant role test", dueDate: null
}, 201);
assert.ok(accountantInvoice.data.id);
await call(users.invited, "b2bCustomers", "POST", { organizationId }, {
  name: "Accountant Must Not Create Customer", email: "accountant-denied-" + Date.now().toString(36) + "@example.invalid"
}, 403);

await call(users.owner, "b2bMembers", "PATCH", { organizationId }, {
  userId: users.invited.userId, role: "viewer"
});
await call(users.admin, "b2bMembers", "PATCH", { organizationId }, {
  userId: users.invited.userId, role: "admin"
}, 403);
await call(users.invited, "b2bCustomers", "POST", { organizationId }, {
  name: "Must Be Denied", email: "denied-stage2@example.invalid"
}, 403);
await call(users.owner, "b2bMembers", "DELETE", { organizationId }, { userId: users.invited.userId });
await call(users.invited, "b2bAcceptInvitation", "POST", {}, { token: invitation.data.token }, 404);

const revokeInvitation = await call(users.owner, "b2bInvitations", "POST", {}, {
  organizationId, role: "viewer"
}, 201);
await call(users.owner, "b2bInvitations", "DELETE", {}, {
  organizationId, invitationId: revokeInvitation.data.id
});
await call(users.admin, "b2bTransferOwnership", "POST", { organizationId }, {
  targetUserId: users.owner.userId, role: "owner"
}, 400);
await call(users.owner, "b2bCustomers", "POST", { organizationId: "org_not_a_member" }, {
  name: "Cross Tenant Must Be Denied", email: "cross-tenant-" + Date.now().toString(36) + "@example.invalid"
}, 404);
await call(users.owner, "b2bTransferOwnership", "POST", { organizationId }, {
  targetUserId: users.admin.userId
});
await call(users.admin, "b2bTransferOwnership", "POST", { organizationId }, {
  targetUserId: users.owner.userId
});

const testnetAddress = "0:" + "a".repeat(64);
const depositSync = await call(users.owner, "tonTestnetDeposits", "POST", {}, {
  organizationId, address: testnetAddress
});
assert.equal(depositSync.data.observationOnly, true);
assert.equal(depositSync.data.ledgerCredited, false);
assert.equal(depositSync.data.historyPageComplete, true);
const depositLookup = await call(users.owner, "tonTestnetDeposits", "GET", { address: testnetAddress });
assert.ok(Array.isArray(depositLookup.data.transfers));
const observations = await call(users.owner, "tonTestnetObservations", "GET", { organizationId });
assert.ok(Array.isArray(observations.data.observations));
await call(users.owner, "tonTestnetObservationCheck", "POST", {}, {
  organizationId, transactionHash: "invalid"
}, 400);
await call(users.owner, "tonTestnetObservationCheck", "POST", {}, {
  organizationId, transactionHash: "F".repeat(64)
}, 404);
await call(users.owner, "b2bCustomers", "GET", { organizationId: "org_not_a_member" }, {}, 404);

console.log("Neon isolated Stage 2 live smoke: all B2B auth, tenant, CRUD, invitation, audit, ownership and TON observation route checks passed.");
