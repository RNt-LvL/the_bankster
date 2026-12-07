import test from "node:test";
import assert from "node:assert/strict";
import { consumeTonAccountRequest } from "../lib/ton-inbound-rate-limit.ts";

test("allows a bounded burst then rejects excess TON account requests", () => {
  const key = `ton-limit-burst-${Date.now()}-${Math.random()}`;
  for (let i = 0; i < 24; i += 1) {
    assert.equal(consumeTonAccountRequest(key, 1_000).allowed, true);
  }
  const rejected = consumeTonAccountRequest(key, 1_000);
  assert.equal(rejected.allowed, false);
  if (!rejected.allowed) assert.ok(rejected.retryAfterSeconds > 0);
});

test("refills the token bucket over time", () => {
  const key = `ton-limit-refill-${Date.now()}-${Math.random()}`;
  for (let i = 0; i < 24; i += 1) consumeTonAccountRequest(key, 10_000);
  assert.equal(consumeTonAccountRequest(key, 11_000).allowed, true);
});

test("isolates separate rate-limit keys", () => {
  const suffix = `${Date.now()}-${Math.random()}`;
  for (let i = 0; i < 24; i += 1) consumeTonAccountRequest(`ton-limit-a-${suffix}`, 20_000);
  assert.equal(consumeTonAccountRequest(`ton-limit-b-${suffix}`, 20_000).allowed, true);
});

test("rejects malformed keys", () => {
  assert.equal(consumeTonAccountRequest("").allowed, false);
  assert.equal(consumeTonAccountRequest("x".repeat(201)).allowed, false);
});
