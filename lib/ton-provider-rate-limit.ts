type ProviderQueue = { nextAt: number; tail: Promise<void> };

const providerQueues = new Map<string, ProviderQueue>();

/**
 * Serialize requests per provider host and keep their start times apart.
 * The queue is process-local; it is intended for the current single-instance
 * preview and is not a distributed rate limiter.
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
    queue = { nextAt: 0, tail: Promise.resolve() };
    providerQueues.set(host, queue);
  }

  const activeQueue = queue;
  const result = activeQueue.tail.then(async () => {
    const waitMs = Math.max(0, activeQueue.nextAt - Date.now());
    if (waitMs > 0) await new Promise((resolve) => setTimeout(resolve, waitMs));
    activeQueue.nextAt = Date.now() + minimumIntervalMs;
    return request();
  });

  // A failed request must not poison the queue for subsequent requests.
  activeQueue.tail = result.then(() => undefined, () => undefined);
  return result;
}
