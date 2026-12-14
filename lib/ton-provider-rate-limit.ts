type ProviderQueue = { nextAt: number; pending: number; tail: Promise<void> };

function waitForProviderSlot(waitMs: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(signal.reason ?? new Error("Provider request aborted."));
      return;
    }

    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, waitMs);
    const onAbort = () => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
      reject(signal?.reason ?? new Error("Provider request aborted."));
    };
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

const providerQueues = new Map<string, ProviderQueue>();
const MAX_PENDING_PROVIDER_REQUESTS = 64;

/**
 * Serialize requests per provider host and keep their start times apart.
 * Bound queued + active work so an unauthenticated burst cannot grow the
 * process-local promise chain without limit. This remains single-instance
 * protection, not a distributed rate limiter.
 */
export async function withProviderRateLimit<T>(
  host: string,
  minimumIntervalMs: number,
  request: () => Promise<T>,
  signal?: AbortSignal
): Promise<T> {
  if (!host || !Number.isFinite(minimumIntervalMs) || minimumIntervalMs < 0) {
    throw new TypeError("A provider host and non-negative interval are required.");
  }
  if (signal?.aborted) throw signal.reason ?? new Error("Provider request aborted.");

  let queue = providerQueues.get(host);
  if (!queue) {
    queue = { nextAt: 0, pending: 0, tail: Promise.resolve() };
    providerQueues.set(host, queue);
  }

  const activeQueue = queue;
  if (activeQueue.pending >= MAX_PENDING_PROVIDER_REQUESTS) {
    throw new Error("Provider request queue is full.");
  }
  activeQueue.pending += 1;

  let released = false;
  const release = () => {
    if (released) return;
    released = true;
    activeQueue.pending -= 1;
  };

  const result = activeQueue.tail.then(async () => {
    try {
      if (signal?.aborted) throw signal.reason ?? new Error("Provider request aborted.");
      const waitMs = Math.max(0, activeQueue.nextAt - performance.now());
      if (waitMs > 0) await waitForProviderSlot(waitMs, signal);
      if (signal?.aborted) throw signal.reason ?? new Error("Provider request aborted.");
      activeQueue.nextAt = performance.now() + minimumIntervalMs;
      return await request();
    } finally {
      release();
    }
  });

  // A failed request must not poison the queue for subsequent requests.
  activeQueue.tail = result.then(() => undefined, () => undefined);

  if (!signal) return result;
  let abortHandler: (() => void) | undefined;
  const aborted = new Promise<never>((_, reject) => {
    abortHandler = () => {
      // Keep the slot counted until its queued turn is drained. Otherwise
      // repeated aborts could bypass the queue bound while leaving callbacks
      // retained behind a slow provider request.
      reject(signal.reason ?? new Error("Provider request aborted."));
    };
    signal.addEventListener("abort", abortHandler, { once: true });
  });

  try {
    return await Promise.race([result, aborted]);
  } finally {
    if (abortHandler) signal.removeEventListener("abort", abortHandler);
  }
}
