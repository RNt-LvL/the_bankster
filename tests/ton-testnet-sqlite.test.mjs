import test from "node:test";
import assert from "node:assert/strict";
import {
  parseTonTestnetPage,
  fetchTonTestnetPage,
  persistTonTestnetPage,
  handleTonTestnetSQLite
} from "../tgcloud/lib/ton-testnet-sqlite.js";

const address = "0:" + "a".repeat(64);
const tx = { transaction_id: { hash: "A".repeat(32), lt: "123456" },
  in_msg: { value: "1000000000", destination: address, source: "0:" + "b".repeat(64) }, utime: 1760000000 };

test("parses only valid incoming TON testnet transfers and preserves atomic amounts", () => {
  const page = parseTonTestnetPage({ ok: true, result: [tx, tx] }, address);
  assert.equal(page.transfers.length, 1);
  assert.equal(page.transfers[0].amountNano, "1000000000");
  assert.equal(page.transfers[0].logicalTime, "123456");
  assert.equal(page.transactionCount, 2);
});

test("rejects provider errors and malformed transaction pages", () => {
  assert.equal(parseTonTestnetPage({ ok: false, result: [tx] }, address), null);
  assert.equal(parseTonTestnetPage({ ok: true, result: "not-an-array" }, address), null);
});

test("fetches a bounded provider page with the persisted cursor", async () => {
  let requested;
  const page = await fetchTonTestnetPage(address, { lt: "77", hash: "B".repeat(32) }, async (url) => {
    requested = new URL(url);
    return { ok: true, json: async () => ({ ok: true, result: [tx] }) };
  });
  assert.equal(requested.searchParams.get("limit"), "100");
  assert.equal(requested.searchParams.get("lt"), "77");
  assert.equal(page.transfers.length, 1);
});

test("persists unverified observations idempotently and advances history cursor", async () => {
  const statements = [];
  let exists = false;
  const db = {
    async get(query) {
      if (query.includes("asset_chain_watch_addresses")) return exists ? { id: "watch-1" } : null;
      return null;
    },
    async run(query, values) {
      statements.push({ query, values });
      if (query.includes("INSERT INTO asset_chain_watch_addresses")) exists = true;
      return { rowsAffected: query.includes("INSERT INTO asset_chain_observations") ? 1 : 0 };
    }
  };
  const page = { transfers: [{ transactionHash: "A".repeat(32), logicalTime: "123", timestamp: 1760000000,
    source: "0:" + "b".repeat(64), destination: address, amountNano: "1000000000" }],
    transactionCount: 100, cursor: { lt: "99", hash: "C".repeat(32) } };
  const saved = await persistTonTestnetPage({ db, organizationId: "org-1", address, page });
  assert.equal(saved.inserted, 1);
  assert.equal(saved.historyPageComplete, false);
  assert.equal(saved.nextCursor.lt, "99");
  assert.ok(statements.some(x => x.query.includes("'unverified'")));
  assert.ok(statements.some(x => x.query.includes("history_cursor_lt")));
});

test("testnet sync route checks tenant role and queues history continuation", async () => {
  const calls = [];
  const db = {
    async get(query) {
      if (query.includes("SELECT m.user_id,m.role")) return { user_id: "u-1", role: "owner" };
      if (query.includes("asset_chain_watch_addresses")) return null;
      return null;
    },
    async run(query) { calls.push(query); return { rowsAffected: 1 }; }
  };
  let queued = null;
  const tasks = { enqueue: async (...args) => { queued = args; } };
  const page = { ok: true, result: Array.from({ length: 100 }, (_, i) => ({
    ...tx, transaction_id: { hash: i.toString(16).padStart(32, "0"), lt: String(1000 - i) }
  })) };
  const response = await handleTonTestnetSQLite({
    route: "tonTestnetDeposits", method: "POST", query: {},
    body: { organizationId: "org-1", address }, telegramUserId: 123,
    db, tasks, fetch: async () => ({ ok: true, json: async () => page })
  });
  assert.equal(response.payload.observationOnly, true);
  assert.equal(response.payload.ledgerCredited, false);
  assert.equal(response.payload.backgroundSyncQueued, true);
  assert.equal(queued[0], "syncTonTestnetObservations");
  assert.equal(queued[1].telegramUserId, 123);
});

test("incremental polling of a completed watch does not restart historical backfill", async () => {
  const updates = [];
  const db = {
    async get() { return { id: "watch-1", history_backfill_complete: 1 }; },
    async run(query, values) { updates.push({ query, values }); return { rowsAffected: 0 }; }
  };
  const page = { transfers: [], transactionCount: 100, cursor: { lt: "55", hash: "D".repeat(32) } };
  const saved = await persistTonTestnetPage({ db, organizationId: "org-1", address, page });
  assert.equal(saved.historyPageComplete, true);
  assert.equal(saved.nextCursor, null);
  const update = updates.find((item) => item.query.includes("UPDATE asset_chain_watch_addresses"));
  assert.equal(update.values[":complete"], 1);
  assert.equal(update.values[":lt"], null);
});
