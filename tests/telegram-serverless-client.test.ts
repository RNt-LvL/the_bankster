import test from "node:test";
import assert from "node:assert/strict";
import {
  createTelegramServerlessClient,
  getVerifiedTelegramUserId,
  type TelegramServerlessApi
} from "../lib/telegram-serverless.ts";

test("wraps Telegram callback endpoint calls as promises", async () => {
  const api: TelegramServerlessApi = {
    call(name, input, callback) {
      assert.equal(name, "getTelegramProfile");
      assert.deepEqual(input, {});
      callback(null, { telegramUserId: 42, firstName: "Rin" });
    }
  };
  const client = createTelegramServerlessClient(api);
  assert.deepEqual(await client.call("getTelegramProfile"), {
    telegramUserId: 42,
    firstName: "Rin"
  });
});

test("rejects endpoint errors with their structured metadata", async () => {
  const expected = Object.assign(new Error("Not authorized"), {
    type: "UNAUTHORIZED",
    status: 401
  });
  const api: TelegramServerlessApi = {
    call(_name, _input, callback) { callback(expected); }
  };
  await assert.rejects(
    createTelegramServerlessClient(api).call("getTelegramProfile"),
    (error: unknown) => error === expected
  );
});

test("rejects invalid endpoint names and non-object input", async () => {
  const api: TelegramServerlessApi = {
    call(_name, _input, callback) { callback(null, {}); }
  };
  const client = createTelegramServerlessClient(api);
  await assert.rejects(client.call("../auth"), TypeError);
  await assert.rejects(
    client.call("getTelegramProfile", [] as unknown as Record<string, unknown>),
    TypeError
  );
});


test("accepts only positive safe Telegram user IDs from Serverless profiles", () => {
  assert.equal(getVerifiedTelegramUserId({ telegramUserId: 42 }), 42);
  assert.equal(getVerifiedTelegramUserId({ telegramUserId: 0 }), null);
  assert.equal(getVerifiedTelegramUserId({ telegramUserId: -1 }), null);
  assert.equal(getVerifiedTelegramUserId({ telegramUserId: Number.MAX_SAFE_INTEGER + 1 }), null);
  assert.equal(getVerifiedTelegramUserId({ id: 42 }), null);
  assert.equal(getVerifiedTelegramUserId(null), null);
  assert.equal(getVerifiedTelegramUserId([]), null);
});

test("a missing callback times out; a late response cannot restore a stale profile", async () => {
  let callback!: Parameters<TelegramServerlessApi["call"]>[2];
  const client = createTelegramServerlessClient({ call(_name, _input, cb) { callback = cb; } });
  const profile = client.call("getTelegramProfile", {}, { timeoutMs: 5 });
  await assert.rejects(profile, { name: "TimeoutError" });
  callback(null, { telegramUserId: 42 });
  await assert.rejects(profile, { name: "TimeoutError" });
});

test("aborting a pending call releases the caller and skips already cancelled calls", async () => {
  let calls = 0;
  const client = createTelegramServerlessClient({ call() { calls++; } });
  const controller = new AbortController();
  const pending = client.call("b2bCustomers", {}, { signal: controller.signal });
  controller.abort();
  await assert.rejects(pending, { name: "AbortError" });
  await assert.rejects(client.call("b2bCustomers", {}, { signal: controller.signal }), { name: "AbortError" });
  assert.equal(calls, 1);
});

import { loadVerifiedSession } from "../lib/telegram-serverless.ts";
test("HTTP 200 without a usable profile needs a second signed server identity", async () => {
  const signal = new AbortController().signal;
  const err = Object.assign(new Error("Unexpected response"), { status: 200 });
  let calls = 0;
  let body: unknown = { status: 200, payload: { identity: { telegramUserId: 123 }, data: [] } };
  const client = createTelegramServerlessClient({ call(name, input, cb) {
    calls++;
    if (name === "getTelegramProfile") return cb(err);
    assert.equal(name, "b2bOrganizations");
    assert.equal(input.method, "GET");
    assert.equal(input.initData, "signed");
    cb(null, body);
  } });
  await assert.rejects(loadVerifiedSession(client, "", signal), err);
  assert.equal(calls, 1);
  assert.equal(getVerifiedTelegramUserId(await loadVerifiedSession(client, "signed", signal)), 123);
  body = { status: 401, payload: { identity: { telegramUserId: 123 }, data: [] } };
  await assert.rejects(loadVerifiedSession(client, "signed", signal), err);
  err.status = 401;
  await assert.rejects(loadVerifiedSession(client, "signed", signal), err);
  assert.equal(calls, 6);
});
