export function createAsyncRequestDeduper<K, V>() {
  const inFlight = new Map<K, Promise<V>>();

  return function dedupe(key: K, request: () => Promise<V>): Promise<V> {
    const existing = inFlight.get(key);
    if (existing) return existing;

    const pending = Promise.resolve()
      .then(request)
      .finally(() => {
        if (inFlight.get(key) === pending) inFlight.delete(key);
      });
    inFlight.set(key, pending);
    return pending;
  };
}
