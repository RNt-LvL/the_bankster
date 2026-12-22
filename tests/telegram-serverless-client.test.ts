import test from "node:test";
import assert from "node:assert/strict";
import {
  createTelegramServerlessClient,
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
