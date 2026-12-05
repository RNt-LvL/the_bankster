import test from "node:test";
import assert from "node:assert/strict";
import { readBoundedJson } from "../lib/read-bounded-json.ts";

test("bounded JSON reader parses a response within the byte limit", async () => {
  const response = new Response(JSON.stringify({ balance: "123" }), {
    headers: { "content-type": "application/json" }
  });
  assert.deepEqual(await readBoundedJson(response, 100), { balance: "123" });
});

test("bounded JSON reader rejects an oversized declared content length", async () => {
  const response = new Response("{}", {
    headers: { "content-length": "2048" }
  });
  await assert.rejects(readBoundedJson(response, 100), /byte limit/);
});

test("bounded JSON reader rejects a streamed body that exceeds the byte limit", async () => {
  const response = new Response(new ReadableStream({
    start(controller) {
      controller.enqueue(new TextEncoder().encode('{"payload":"'));
      controller.enqueue(new Uint8Array(128).fill(97));
      controller.enqueue(new TextEncoder().encode('"}'));
      controller.close();
    }
  }));
  await assert.rejects(readBoundedJson(response, 64), /byte limit/);
});

test("bounded JSON reader rejects malformed JSON", async () => {
  await assert.rejects(readBoundedJson(new Response("{")), SyntaxError);
});

test("bounded JSON reader validates its configured byte limit", async () => {
  await assert.rejects(readBoundedJson(new Response("{}"), 0), /positive safe JSON byte limit/);
});
