export function createTtlSingleFlight<T>(
  ttlMs: number,
  shouldCache: (value: T) => boolean = () => true
) {
  let cached: { value: T; expiresAt: number } | null = null;
  let inFlight: Promise<T> | null = null;

  return {
    async get(load: () => Promise<T>, now = Date.now()): Promise<T> {
      if (cached && cached.expiresAt > now) return cached.value;
      if (inFlight) return inFlight;

      const pending = load().then((value) => {
        if (shouldCache(value)) cached = { value, expiresAt: Date.now() + ttlMs };
        return value;
      });
      inFlight = pending;
      try {
        return await pending;
      } finally {
        if (inFlight === pending) inFlight = null;
      }
    },
    clear() {
      cached = null;
    }
  };
}
