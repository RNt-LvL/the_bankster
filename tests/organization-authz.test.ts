import test from "node:test";
import assert from "node:assert/strict";
import { authorizeOrganizationAction, type OrganizationAuthorizationRepository, type OrganizationRole } from "../lib/organization-authz.ts";
import type { TelegramSession } from "../lib/telegram-session.ts";

const NOW = 1_800_000_000;
const session: TelegramSession = { telegramUserId: 42, issuedAt: NOW - 60, expiresAt: NOW + 3600, sessionId: "00000000-0000-4000-8000-000000000001" };

function repository(role: OrganizationRole | null, linkedUser: string | null = "user_42") {
  const calls: string[] = [];
  const repo: OrganizationAuthorizationRepository = {
    async findAppUserIdByAuthSubject(subject, organizationId) {
      calls.push(`identity:${subject}:${organizationId}`);
      return linkedUser;
    },
    async findMembershipRole(organizationId, userId) {
      calls.push(`membership:${organizationId}:${userId}`);
      return role;
    }
  };
  return { repo, calls };
}

test("resolves the server-side app user and membership, never a client role", async () => {
  const { repo, calls } = repository("accountant");
  const result = await authorizeOrganizationAction(session, "org_1", "manage_invoices", repo, NOW);
  assert.deepEqual(result, { allowed: true, userId: "user_42", organizationId: "org_1", role: "accountant" });
  assert.deepEqual(calls, ["identity:telegram:42:org_1", "membership:org_1:user_42"]);
});

test("enforces role permissions for all four roles", async () => {
  for (const role of ["owner", "admin", "accountant", "viewer"] as const) {
    const { repo } = repository(role);
    const read = await authorizeOrganizationAction(session, "org_1", "read", repo, NOW);
    assert.equal(read.allowed, true, role);
  }
  for (const [role, action] of [
    ["admin", "transfer_ownership"],
    ["accountant", "manage_customers"],
    ["accountant", "manage_members"],
    ["viewer", "manage_invoices"],
    ["viewer", "manage_customers"]
  ] as const) {
    const { repo } = repository(role);
    const result = await authorizeOrganizationAction(session, "org_1", action, repo, NOW);
    assert.deepEqual(result, { allowed: false, reason: "insufficient_role" });
  }
});

test("rejects missing, expired, malformed, and future-issued sessions before repository access", async () => {
  const { repo, calls } = repository("owner");
  assert.deepEqual(await authorizeOrganizationAction(null, "org_1", "read", repo, NOW), { allowed: false, reason: "unauthenticated" });
  assert.deepEqual(await authorizeOrganizationAction({ ...session, expiresAt: NOW }, "org_1", "read", repo, NOW), { allowed: false, reason: "unauthenticated" });
  assert.deepEqual(await authorizeOrganizationAction({ ...session, issuedAt: NOW + 60 }, "org_1", "read", repo, NOW), { allowed: false, reason: "unauthenticated" });
  assert.deepEqual(await authorizeOrganizationAction({ ...session, expiresAt: NOW + 90_000 }, "org_1", "read", repo, NOW), { allowed: false, reason: "unauthenticated" });
  assert.equal(calls.length, 0);
});

test("rejects malformed organization selectors before identity lookup", async () => {
  const { repo, calls } = repository("owner");
  for (const id of ["", " org_1", "org/1", "org.1", "a".repeat(129)]) {
    const result = await authorizeOrganizationAction(session, id, "read", repo, NOW);
    assert.deepEqual(result, { allowed: false, reason: "invalid_organization" });
  }
  assert.equal(calls.length, 0);
});

test("denies unlinked identities and non-members", async () => {
  const unlinked = repository("owner", null);
  assert.deepEqual(await authorizeOrganizationAction(session, "org_1", "read", unlinked.repo, NOW), { allowed: false, reason: "identity_unlinked" });
  const notMember = repository(null);
  assert.deepEqual(await authorizeOrganizationAction(session, "org_1", "read", notMember.repo, NOW), { allowed: false, reason: "not_a_member" });
});
