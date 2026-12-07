import test from "node:test";
import assert from "node:assert/strict";
import { createAsyncRequestDeduper } from "../lib/async-request-dedupe.ts";

test("identical concurrent requests share one in-flight operation", async () => {
  const dedupe = createAsyncRequestDeduper<string, string>();
  let calls = 0;
  let release: ((value: string) => void) | undefined;
  const request = () => {
    calls += 1;
    return new Promise<string>((resolve) => { release = resolve; });
  };

  const first = dedupe("same", request);
  const second = dedupe("same", request);
  await Promise.resolve();
  assert.equal(calls, 1);
  release?.("shared result");
  assert.deepEqual(await Promise.all([first, second]), ["shared result", "shared result"]);
});

test("different keys do not share requests", async () => {
  const dedupe = createAsyncRequestDeduper<string, string>();
  let calls = 0;
  const request = async () => String(++calls);
  assert.deepEqual(await Promise.all([
    dedupe("one", request),
    dedupe("two", request)
  ]), ["1", "2"]);
});

test("failed requests are removed so a later retry can run", async () => {
  const dedupe = createAsyncRequestDeduper<string, string>();
  await assert.rejects(dedupe("retry", async () => { throw new Error("failed"); }), /failed/);
  assert.equal(await dedupe("retry", async () => "recovered"), "recovered");
});
