import test from "node:test";
import assert from "node:assert/strict";
import { writeB2BToSQLite } from "../tgcloud/lib/bankster-sqlite-b2b-write.js";

function fakeDatabase({ existingWorkspace = null, markerPresent = true } = {}) {
  const calls = [];
  return {
    calls,
    async all(query, params) {
      calls.push({ kind: "all", query, params });
      return existingWorkspace ? [existingWorkspace] : [];
    },
    async run(query, params) {
      calls.push({ kind: "run", query, params });
      return { changes: 1 };
    },
    async get(query, params) {
      calls.push({ kind: "get", query, params });
      if (query.includes("SELECT id FROM app_users")) return { id: "tg_987654321" };
      if (query.includes("SELECT o.id, o.name, m.role FROM organizations o")) {
        return { id: params[":org"], name: "Created workspace", role: "owner" };
      }
      if (query.includes("SELECT id,status FROM bankster_migration_runs")) {
        return markerPresent ? { id: params[":org"], status: "complete" } : null;
      }
      return null;
    }
  };
}

test("creates a local workspace and owner identity when SQLite-only mode has no existing workspace", async () => {
  const db = fakeDatabase();
  const result = await writeB2BToSQLite({
    route: "b2bWorkspace",
    method: "POST",
    query: {},
    body: { name: "New local business" },
    telegramUserId: 987654321,
    db
  });
  assert.equal(result.role, "owner");
  assert.match(result.organizationId, /^org_[0-9a-f-]{36}$/);
  assert.ok(db.calls.some((call) => call.query.includes("INSERT INTO app_users")));
  const organizationInsert = db.calls.find((call) => call.query.includes("INSERT INTO organizations"));
  assert.equal(organizationInsert.params[":name"], "New local business");
  assert.equal(organizationInsert.params[":owner"], "tg_987654321");
});

test("reuses an existing local workspace without creating another organization", async () => {
  const db = fakeDatabase({
    existingWorkspace: { id: "org_existing", name: "Existing", role: "owner" }
  });
  const result = await writeB2BToSQLite({
    route: "b2bWorkspace",
    method: "POST",
    query: {},
    body: {},
    telegramUserId: 987654321,
    db
  });
  assert.deepEqual(result, {
    organizationId: "org_existing",
    organizationName: "Existing",
    role: "owner"
  });
  assert.equal(db.calls.some((call) => call.query.includes("INSERT INTO organizations")), false);
});

test("fails closed if the local owner membership or migration marker trigger did not complete", async () => {
  const db = fakeDatabase({ markerPresent: false });
  const result = await writeB2BToSQLite({
    route: "b2bWorkspace",
    method: "POST",
    query: {},
    body: {},
    telegramUserId: 987654321,
    db
  });
  assert.equal(result.status, 503);
  assert.equal(result.payload.error, "workspace_creation_incomplete");
});
