import test from "node:test";
import assert from "node:assert/strict";
import { withFallbackTimeout } from "../lib/with-fallback-timeout.ts";

test("returns a fast optional result and clears the timeout", async () => {
  const result = await withFallbackTimeout(Promise.resolve("quote"), 100, "fallback");
  assert.equal(result, "quote");
});

test("uses fallback when optional work exceeds its time budget", async () => {
  const work = new Promise<string>((resolve) => setTimeout(() => resolve("late"), 25));
  const result = await withFallbackTimeout(work, 1, "unavailable");
  assert.equal(result, "unavailable");
});

test("uses fallback when optional work rejects", async () => {
  const result = await withFallbackTimeout(Promise.reject(new Error("provider unavailable")), 100, null);
  assert.equal(result, null);
});

test("uses fallback for invalid timeout values", async () => {
  assert.equal(await withFallbackTimeout(Promise.resolve("late"), 0, "fallback"), "fallback");
});
