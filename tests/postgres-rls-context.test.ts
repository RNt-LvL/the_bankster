import test from "node:test";
import assert from "node:assert/strict";
import type { SqlExecutor } from "../lib/postgres-b2b-repository.ts";
import { withPostgresOrganizationContext } from "../lib/postgres-rls-context.ts";

test("sets tenant context transaction-locally before tenant queries", async () => {
  const calls: Array<{ sql: string; values: readonly unknown[] }> = [];
  let inTransaction = false;
  const executor: SqlExecutor = {
    async query<Row extends Record<string, unknown> = Record<string, unknown>>(sql: string, values: readonly unknown[] = []) {
      assert.equal(inTransaction, true);
      calls.push({ sql, values });
      return { rows: [] as Row[] };
    },
    async transaction<T>(callback: (tx: SqlExecutor) => Promise<T>) {
      inTransaction = true;
      try { return await callback(executor); }
      finally { inTransaction = false; }
    }
  };

  const result = await withPostgresOrganizationContext(executor, "org_a", async (tx) => {
    await tx.query("SELECT id FROM business_customers WHERE organization_id = $1", ["org_a"]);
    return "ok";
  });

  assert.equal(result, "ok");
  assert.equal(calls.length, 2);
  assert.match(calls[0].sql, /set_config\('app\.current_organization_id', \$1, true\)/);
  assert.deepEqual(calls[0].values, ["org_a"]);
  assert.match(calls[1].sql, /business_customers/);
});

test("rejects malformed tenant context before opening a transaction", async () => {
  let transactions = 0;
  const executor: SqlExecutor = {
    async query<Row extends Record<string, unknown> = Record<string, unknown>>() {
      return { rows: [] as Row[] };
    },
    async transaction<T>(callback: (tx: SqlExecutor) => Promise<T>) {
      transactions += 1;
      return callback(executor);
    }
  };
  await assert.rejects(withPostgresOrganizationContext(executor, " org_a", async () => true), /INVALID_ORGANIZATION_CONTEXT/);
  await assert.rejects(withPostgresOrganizationContext(executor, "org_a\u0000", async () => true), /INVALID_ORGANIZATION_CONTEXT/);
  assert.equal(transactions, 0);
});

test("fails closed when transaction support is unavailable", async () => {
  const executor: SqlExecutor = {
    async query<Row extends Record<string, unknown> = Record<string, unknown>>() {
      return { rows: [] as Row[] };
    }
  };
  await assert.rejects(withPostgresOrganizationContext(executor, "org_a", async () => true), /POSTGRES_TRANSACTIONS_REQUIRED/);
});
