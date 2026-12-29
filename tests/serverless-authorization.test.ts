import test from "node:test";
import assert from "node:assert/strict";
import {
  canPerformOrganizationAction,
  getOrganizationRolePermissions,
  getVerifiedTelegramUserId,
  matchesVerifiedTelegramIdentity,
  isOrganizationRole,
  resolveOrganizationAccess,
  validateOrganizationSelector
} from "../tgcloud/lib/authorization.js";

test("verified identity is read only from platform context", () => {
  assert.equal(getVerifiedTelegramUserId({ initData: { user: { id: 42 } } }), 42);
  assert.equal(getVerifiedTelegramUserId({ initData: { user: { id: 0 } } }), null);
  assert.equal(getVerifiedTelegramUserId({ initData: { user: { id: "42" } } }), null);
  assert.equal(getVerifiedTelegramUserId({ user: { id: 42 } }), null);
  assert.equal(getVerifiedTelegramUserId({ initData: { user: { id: Number.MAX_SAFE_INTEGER + 1 } } }), null);
});

test("Neon responses must match the platform-verified Telegram identity", () => {
  const ctx = { initData: { user: { id: 987654321 } } };
  assert.equal(matchesVerifiedTelegramIdentity(ctx, { identity: { telegramUserId: 987654321 } }), true);
  assert.equal(matchesVerifiedTelegramIdentity(ctx, { identity: { telegramUserId: 987654322 } }), false);
  assert.equal(matchesVerifiedTelegramIdentity(ctx, {}), false);
  assert.equal(matchesVerifiedTelegramIdentity({}, { identity: { telegramUserId: 987654321 } }), false);
});

test("role matrix separates owner, admin, accountant and viewer", () => {
  assert.deepEqual(getOrganizationRolePermissions("owner"), ["read", "manage_customers", "manage_invoices", "manage_members", "transfer_ownership"]);
  assert.deepEqual(getOrganizationRolePermissions("admin"), ["read", "manage_customers", "manage_invoices", "manage_members"]);
  assert.deepEqual(getOrganizationRolePermissions("accountant"), ["read", "manage_invoices"]);
  assert.deepEqual(getOrganizationRolePermissions("viewer"), ["read"]);
  assert.equal(isOrganizationRole("root"), false);
  assert.equal(canPerformOrganizationAction("accountant", "manage_customers"), false);
  assert.equal(canPerformOrganizationAction("viewer", "manage_invoices"), false);
  assert.equal(canPerformOrganizationAction("admin", "transfer_ownership"), false);
});

test("organization selectors reject malformed values", () => {
  assert.equal(validateOrganizationSelector("org_123"), true);
  for (const value of ["", " a", "a ", "../x", "a/b", "x".repeat(129), null, 4]) {
    assert.equal(validateOrganizationSelector(value), false);
  }
});

test("membership lookup uses verified user id and server-side role", async () => {
  const calls: Array<[number, string]> = [];
  const repository = {
    async findTelegramMembership(userId: number, organizationId: string) {
      calls.push([userId, organizationId]);
      return { userId: "internal-user", role: "accountant" };
    }
  };
  const result = await resolveOrganizationAccess(
    { initData: { user: { id: 77 } }, body: { telegramUserId: 99, role: "owner" } },
    "org_1",
    "manage_invoices",
    repository
  );
  assert.equal(result.allowed, true);
  assert.equal(result.telegramUserId, 77);
  assert.equal(result.role, "accountant");
  assert.deepEqual(calls, [[77, "org_1"]]);
});

test("unauthenticated and cross-organization requests fail closed", async () => {
  const repository = { async findTelegramMembership() { return null; } };
  assert.deepEqual(
    await resolveOrganizationAccess({}, "org_1", "read", repository),
    { allowed: false, status: 401, reason: "unauthenticated" }
  );
  assert.deepEqual(
    await resolveOrganizationAccess({ initData: { user: { id: 77 } } }, "org_2", "read", repository),
    { allowed: false, status: 404, reason: "organization_not_found" }
  );
});
