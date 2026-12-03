type ProviderQueue = { nextAt: number; pending: number; tail: Promise<void> };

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
  request: () => Promise<T>
): Promise<T> {
  if (!host || !Number.isFinite(minimumIntervalMs) || minimumIntervalMs < 0) {
    throw new TypeError("A provider host and non-negative interval are required.");
  }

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

  const result = activeQueue.tail.then(async () => {
    try {
      const waitMs = Math.max(0, activeQueue.nextAt - Date.now());
      if (waitMs > 0) await new Promise((resolve) => setTimeout(resolve, waitMs));
      activeQueue.nextAt = Date.now() + minimumIntervalMs;
      return await request();
    } finally {
      activeQueue.pending -= 1;
    }
  });

  // A failed request must not poison the queue for subsequent requests.
  activeQueue.tail = result.then(() => undefined, () => undefined);
  return result;
}
