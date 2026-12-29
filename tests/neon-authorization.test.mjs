import test from "node:test";
import assert from "node:assert/strict";
import { ROLE_ACTIONS, canPerformOrganizationAction } from "../neon-functions/bankster-api/authorization.mjs";

test("role permissions match the existing Bankster organization roles", () => {
  assert.deepEqual(ROLE_ACTIONS.owner, ["read", "manage_customers", "manage_invoices", "manage_members", "transfer_ownership"]);
  assert.deepEqual(ROLE_ACTIONS.admin, ["read", "manage_customers", "manage_invoices", "manage_members"]);
  assert.deepEqual(ROLE_ACTIONS.accountant, ["read", "manage_invoices"]);
  assert.deepEqual(ROLE_ACTIONS.viewer, ["read"]);
});

test("users cannot obtain permissions by inventing roles or actions", () => {
  assert.equal(canPerformOrganizationAction("owner", "transfer_ownership"), true);
  assert.equal(canPerformOrganizationAction("admin", "transfer_ownership"), false);
  assert.equal(canPerformOrganizationAction("accountant", "manage_customers"), false);
  assert.equal(canPerformOrganizationAction("viewer", "manage_invoices"), false);
  assert.equal(canPerformOrganizationAction("superuser", "read"), false);
  assert.equal(canPerformOrganizationAction("owner", "drop_database"), false);
});
