import test from "node:test";
import assert from "node:assert/strict";
import { readBoundedJson } from "../lib/bounded-json.ts";

function requestWithChunks(chunks: string[]): { body: ReadableStream<Uint8Array<ArrayBufferLike>> | null } {
  const encoder = new TextEncoder();
  return {
    body: new ReadableStream<Uint8Array<ArrayBufferLike>>({
      start(controller) {
        for (const chunk of chunks) controller.enqueue(encoder.encode(chunk));
        controller.close();
      }
    })
  };
}

test("parses valid JSON across stream chunk boundaries", async () => {
  const result = await readBoundedJson(requestWithChunks(['{"name":', '"Bankster"}']), 100);
  assert.deepEqual(result, { ok: true, value: { name: "Bankster" } });
});

test("rejects a body that exceeds the byte limit across chunks", async () => {
  const result = await readBoundedJson(requestWithChunks(['{"x":"123', '456789"}']), 12);
  assert.deepEqual(result, { ok: false, reason: "too_large" });
});

test("counts UTF-8 bytes rather than JavaScript characters", async () => {
  const result = await readBoundedJson(requestWithChunks(['{"x":"€"}']), 8);
  assert.deepEqual(result, { ok: false, reason: "too_large" });
});

test("rejects malformed JSON and invalid UTF-8", async () => {
  assert.deepEqual(await readBoundedJson(requestWithChunks(["{bad"]), 20), {
    ok: false, reason: "invalid_json"
  });

  const invalidRequest = {
    body: new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new Uint8Array([0xc3, 0x28]));
        controller.close();
      }
    })
  };
  assert.deepEqual(await readBoundedJson(invalidRequest, 20), {
    ok: false, reason: "invalid_utf8"
  });
});

test("rejects a declared oversized body before reading its stream", async () => {
  let read = false;
  const request = {
    headers: { get(name: string) { return name.toLowerCase() === "content-length" ? "5000" : null; } },
    body: new ReadableStream<Uint8Array>({
      pull() { read = true; }
    }, { highWaterMark: 0 })
  };
  assert.deepEqual(await readBoundedJson(request, 4096), {
    ok: false, reason: "too_large"
  });
  assert.equal(read, false);
});

test("rejects requests without a body and invalid limits", async () => {
  const request = { body: null };
  assert.deepEqual(await readBoundedJson(request, 10), { ok: false, reason: "missing_body" });
  await assert.rejects(() => readBoundedJson(request, 0), RangeError);
});
