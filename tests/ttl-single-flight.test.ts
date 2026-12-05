import test from "node:test";
import assert from "node:assert/strict";
import { createTtlSingleFlight } from "../lib/ttl-single-flight.ts";

test("reuses a successful value until its TTL expires", async () => {
  const cache = createTtlSingleFlight(1_000);
  let calls = 0;
  const load = async () => ({ ok: ++calls });
  assert.deepEqual(await cache.get(load, 10), { ok: 1 });
  assert.deepEqual(await cache.get(load, 20), { ok: 1 });
  assert.equal(calls, 1);
  assert.deepEqual(await cache.get(load, 1_020), { ok: 2 });
  assert.equal(calls, 2);
});

test("coalesces concurrent loads into one upstream request", async () => {
  const cache = createTtlSingleFlight(1_000);
  let calls = 0;
  let release!: (value: string) => void;
  const load = () => {
    calls += 1;
    return new Promise<string>((resolve) => { release = resolve; });
  };
  const first = cache.get(load);
  const second = cache.get(load);
  assert.equal(calls, 1);
  release("ok");
  assert.deepEqual(await Promise.all([first, second]), ["ok", "ok"]);
});

test("does not cache values rejected by the cache predicate", async () => {
  const cache = createTtlSingleFlight(1_000, (value: boolean) => value);
  let calls = 0;
  const load = async () => { calls += 1; return false; };
  assert.equal(await cache.get(load), false);
  assert.equal(await cache.get(load), false);
  assert.equal(calls, 2);
});

test("clears a previously cached value", async () => {
  const cache = createTtlSingleFlight(1_000);
  let calls = 0;
  const load = async () => ++calls;
  assert.equal(await cache.get(load), 1);
  cache.clear();
  assert.equal(await cache.get(load), 2);
});
