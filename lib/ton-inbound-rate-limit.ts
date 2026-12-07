type Bucket = { tokens: number; updatedAt: number };

const buckets = new Map<string, Bucket>();
const MAX_BUCKETS = 1000;
const CAPACITY = 24;
const REFILL_PER_MS = 60 / 60_000;

/**
 * Process-local admission control for the public TON account endpoint.
 * This bounds bursts against upstream providers on a single app instance;
 * it is not a distributed limiter and must be paired with edge-level limits
 * before running multiple instances or exposing the endpoint to heavy traffic.
 */
export function consumeTonAccountRequest(
  key: string,
  now = Date.now()
): { allowed: true; remaining: number } | { allowed: false; retryAfterSeconds: number } {
  if (!key || key.length > 200 || !Number.isFinite(now)) {
    return { allowed: false, retryAfterSeconds: 60 };
  }

  let bucket = buckets.get(key);
  if (!bucket) {
    if (buckets.size >= MAX_BUCKETS) {
      const oldest = buckets.keys().next().value;
      if (oldest) buckets.delete(oldest);
    }
    bucket = { tokens: CAPACITY, updatedAt: now };
  }

  const elapsed = Math.max(0, now - bucket.updatedAt);
  bucket.tokens = Math.min(CAPACITY, bucket.tokens + elapsed * REFILL_PER_MS);
  bucket.updatedAt = now;

  if (bucket.tokens < 1) {
    buckets.set(key, bucket);
    return {
      allowed: false,
      retryAfterSeconds: Math.max(1, Math.ceil((1 - bucket.tokens) / (REFILL_PER_MS * 1000)))
    };
  }

  bucket.tokens -= 1;
  buckets.set(key, bucket);
  return { allowed: true, remaining: Math.floor(bucket.tokens) };
}
