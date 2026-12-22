import test from "node:test";
import assert from "node:assert/strict";
import { resolveBanksterEndpoint } from "../lib/serverless-api.ts";

test("maps every existing B2B UI route to a fixed Serverless operation", () => {
  assert.equal(resolveBanksterEndpoint("/api/b2b/workspace"), "b2bWorkspace");
  assert.equal(resolveBanksterEndpoint("/api/b2b/organizations"), "b2bOrganizations");
  assert.equal(resolveBanksterEndpoint("/api/b2b/customers"), "b2bCustomers");
  assert.equal(resolveBanksterEndpoint("/api/b2b/invoices"), "b2bInvoices");
  assert.equal(resolveBanksterEndpoint("/api/b2b/audit"), "b2bAudit");
  assert.equal(resolveBanksterEndpoint("/api/b2b/members"), "b2bMembers");
  assert.equal(resolveBanksterEndpoint("/api/b2b/invitations"), "b2bInvitations");
  assert.equal(resolveBanksterEndpoint("/api/b2b/invitations/accept"), "b2bAcceptInvitation");
  assert.equal(resolveBanksterEndpoint("/api/b2b/ownership/transfer"), "b2bTransferOwnership");
});

test("maps TON testnet UI routes to fixed Serverless operations", () => {
  assert.equal(resolveBanksterEndpoint("/api/ton/testnet-observations"), "tonTestnetObservations");
  assert.equal(resolveBanksterEndpoint("/api/ton/testnet-observations/check"), "tonTestnetObservationCheck");
  assert.equal(resolveBanksterEndpoint("/api/ton/testnet-deposits"), "tonTestnetDeposits");
});

test("rejects unknown paths rather than forwarding arbitrary requests", () => {
  assert.equal(resolveBanksterEndpoint("/api/auth/session"), null);
  assert.equal(resolveBanksterEndpoint("/api/ton/account"), null);
  assert.equal(resolveBanksterEndpoint("/api/admin/secrets"), null);
  assert.equal(resolveBanksterEndpoint("/api/b2b/customers/../../auth"), null);
});
