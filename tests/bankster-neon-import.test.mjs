import test from "node:test";
import assert from "node:assert/strict";
import { digestBanksterExport } from "../tgcloud/lib/bankster-neon-import.js";

test("Neon export digest ignores the volatile export timestamp", async () => {
  const base = {
    schemaVersion: 1,
    organization: { id: "org-1", name: "Bankster", owner_user_id: "user-1" },
    tables: { app_users: [{ id: "user-1", auth_subject: "telegram:123" }], business_customers: [] },
    counts: { app_users: 1, business_customers: 0 },
    exportedAt: "2026-12-23T00:00:00.000Z"
  };
  const later = { ...base, exportedAt: "2026-12-23T12:00:00.000Z" };
  assert.equal(await digestBanksterExport(base), await digestBanksterExport(later));
});

test("Neon export digest changes when source rows change", async () => {
  const base = {
    schemaVersion: 1,
    organization: { id: "org-1", name: "Bankster", owner_user_id: "user-1" },
    tables: { app_users: [{ id: "user-1", auth_subject: "telegram:123" }], business_customers: [] },
    counts: { app_users: 1, business_customers: 0 },
    exportedAt: "2026-12-23T00:00:00.000Z"
  };
  const changed = {
    ...base,
    tables: { ...base.tables, business_customers: [{ id: "customer-1", name: "Acme" }] },
    counts: { app_users: 1, business_customers: 1 }
  };
  assert.notEqual(await digestBanksterExport(base), await digestBanksterExport(changed));
});
