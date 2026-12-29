import test from "node:test";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";

test("scheduled sweep rediscovers an incomplete history backfill after worker interruption", async () => {
  const calls = [];
  const queued = [];
  const incompleteWatch = {
    organization_id: "org-recovery-test",
    address: "0:" + "a".repeat(64),
    auth_subject: "telegram:987654321"
  };
  const fixture = {
    db: {
      async get(query) {
        calls.push({ type: "db.get", query });
        return { config_value: "sqlite_only" };
      },
      async all(query, values) {
        calls.push({ type: "db.all", query, values });
        // This is an address whose backfill is still incomplete. The real
        // query must not filter it out using history_backfill_complete=1.
        assert.doesNotMatch(query, /history_backfill_complete\s*=\s*1/);
        assert.match(query, /last_seen_at\s*<=\s*unixepoch\(\)-:age/);
        return [incompleteWatch];
      }
    },
    cache: {
      async add() { return true; },
      async delete(key) { calls.push({ type: "cache.delete", key }); }
    },
    tasks: {
      async enqueue(name, payload, options) {
        queued.push({ name, payload, options });
      }
    }
  };
  globalThis.__banksterSweepFixture = fixture;
  const hooks = registerHooks({
    resolve(specifier, context, nextResolve) {
      if (specifier === "sdk") {
        return {
          shortCircuit: true,
          url: "data:text/javascript," + encodeURIComponent(
            "export const {db,cache,tasks}=globalThis.__banksterSweepFixture;"
          )
        };
      }
      return nextResolve(specifier, context);
    }
  });
  try {
    const { default: sweep } = await import(
      "../tgcloud/tasks/enqueueTonTestnetObservationSync.js?recovery-test"
    );
    const result = await sweep();
    assert.deepEqual(result, { status: "completed", candidates: 1, enqueued: 1 });
    assert.equal(queued.length, 1);
    assert.equal(queued[0].name, "syncTonTestnetObservations");
    assert.equal(queued[0].payload.organizationId, incompleteWatch.organization_id);
    assert.equal(queued[0].payload.address, incompleteWatch.address);
    assert.equal(queued[0].payload.telegramUserId, 987654321);
    assert.equal(queued[0].options.delay, 0);
    assert.ok(calls.some((call) => call.type === "cache.delete"));
  } finally {
    hooks.deregister();
    delete globalThis.__banksterSweepFixture;
  }
});
