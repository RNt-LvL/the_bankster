import test from "node:test";
import assert from "node:assert/strict";
import { lookupTestnetObservation } from "../neon-functions/bankster-api/ton-testnet-reconcile.mjs";
import { matchesTestnetTransaction } from "../neon-functions/bankster-api/ton-testnet.mjs";

const hash = "A".repeat(64);
const target = { address: "0:" + "a".repeat(64), logicalTime: "123456" };
const providerPayload = { ok: true, result: [{ transaction_id: { hash, lt: "123456" } }] };

test("positive provider match is exact and requests a targeted archival lookup", async () => {
  let requestedUrl;
  let requestedOptions;
  const result = await lookupTestnetObservation({
    target,
    transactionHash: hash,
    fetchImpl: async (url, options) => {
      requestedUrl = new URL(url);
      requestedOptions = options;
      return { ok: true, payload: providerPayload };
    },
    readJson: async (response) => response.payload,
    matches: matchesTestnetTransaction
  });
  assert.equal(result, true);
  assert.equal(requestedUrl.searchParams.get("address"), target.address);
  assert.equal(requestedUrl.searchParams.get("lt"), target.logicalTime);
  assert.equal(requestedUrl.searchParams.get("hash"), hash);
  assert.equal(requestedUrl.searchParams.get("limit"), "1");
  assert.equal(requestedUrl.searchParams.get("archival"), "true");
  assert.equal(requestedOptions.cache, "no-store");
});

test("provider response without exact hash and logical time is inconclusive", async () => {
  const result = await lookupTestnetObservation({
    target,
    transactionHash: hash,
    fetchImpl: async () => ({ ok: true, payload: { ok: true, result: [
      { transaction_id: { hash: "B".repeat(64), lt: "123456" } }
    ] } }),
    readJson: async (response) => response.payload,
    matches: matchesTestnetTransaction
  });
  assert.equal(result, false);
});

test("provider HTTP errors, malformed payloads and network failures are unavailable", async () => {
  const common = { target, transactionHash: hash, readJson: async () => providerPayload, matches: matchesTestnetTransaction };
  assert.equal(await lookupTestnetObservation({ ...common, fetchImpl: async () => ({ ok: false, status: 503 }) }), null);
  assert.equal(await lookupTestnetObservation({ ...common, fetchImpl: async () => { throw new Error("offline"); } }), null);
  assert.equal(await lookupTestnetObservation({ ...common, fetchImpl: async () => ({ ok: true }), readJson: async () => { throw new Error("bad json"); } }), null);
});

test("malformed lookup arguments fail closed", async () => {
  assert.equal(await lookupTestnetObservation({ target: null, transactionHash: hash }), null);
});
