import test from "node:test";
import assert from "node:assert/strict";
import { withProviderRateLimit } from "../lib/ton-provider-rate-limit.ts";

test("provider limiter serializes concurrent calls and spaces their start times", async () => {
  const starts: number[] = [];
  const host = `test-provider-${Date.now()}-${Math.random()}`;

  const requests = Array.from({ length: 3 }, (_, index) =>
    withProviderRateLimit(host, 20, async () => {
      starts.push(performance.now());
      await new Promise((resolve) => setTimeout(resolve, 2));
      return index;
    })
  );

  assert.deepEqual(await Promise.all(requests), [0, 1, 2]);
  assert.equal(starts.length, 3);
  assert.ok(starts[1] - starts[0] >= 15, "second request started too soon");
  assert.ok(starts[2] - starts[1] >= 15, "third request started too soon");
});

test("a rejected provider request does not block later requests", async () => {
  const host = `test-provider-rejection-${Date.now()}-${Math.random()}`;
  const first = withProviderRateLimit(host, 0, async () => {
    throw new Error("upstream failure");
  });
  const second = withProviderRateLimit(host, 0, async () => "recovered");

  await assert.rejects(first, /upstream failure/);
  assert.equal(await second, "recovered");
});

test("provider limiter rejects invalid intervals", async () => {
  await assert.rejects(
    withProviderRateLimit("invalid-interval-test", -1, async () => true),
    /non-negative interval/
  );
});

test("provider limiter bounds queued and active requests", async () => {
  const host = `test-provider-capacity-${Date.now()}-${Math.random()}`;
  let releaseFirst: (() => void) | undefined;
  const first = withProviderRateLimit(host, 0, () => new Promise<void>((resolve) => {
    releaseFirst = resolve;
  }));

  const queued = Array.from({ length: 63 }, () =>
    withProviderRateLimit(host, 0, async () => undefined)
  );
  await assert.rejects(
    withProviderRateLimit(host, 0, async () => undefined),
    /queue is full/
  );

  releaseFirst?.();
  await Promise.all([first, ...queued]);
  assert.equal(await withProviderRateLimit(host, 0, async () => "recovered"), "recovered");
});

test("an aborted queued request is rejected promptly and never reaches the provider", async () => {
  const host = `test-provider-abort-${Date.now()}-${Math.random()}`;
  let releaseFirst: (() => void) | undefined;
  let secondCalls = 0;
  const first = withProviderRateLimit(host, 0, () => new Promise<void>((resolve) => {
    releaseFirst = resolve;
  }));

  const controller = new AbortController();
  const second = withProviderRateLimit(host, 0, async () => {
    secondCalls += 1;
  }, controller.signal);
  controller.abort(new Error("request deadline exceeded"));

  await assert.rejects(second, /request deadline exceeded/);
  releaseFirst?.();
  await first;
  assert.equal(secondCalls, 0);
  assert.equal(await withProviderRateLimit(host, 0, async () => "recovered"), "recovered");
});

test("aborting during provider spacing clears the pending delay", async () => {
  const host = `test-provider-abort-delay-${Date.now()}-${Math.random()}`;
  await withProviderRateLimit(host, 300, async () => "first");

  const controller = new AbortController();
  const startedAt = Date.now();
  const queued = withProviderRateLimit(host, 300, async () => {
    throw new Error("aborted request must not reach provider");
  }, controller.signal);
  setTimeout(() => controller.abort(new Error("deadline exceeded")), 20);

  await assert.rejects(queued, /deadline exceeded/);
  assert.ok(Date.now() - startedAt < 200, "aborted queue wait should end promptly");
  assert.equal(await withProviderRateLimit(host, 0, async () => "recovered"), "recovered");
});
