/** Resolve with a fallback if optional work rejects or exceeds its time budget. */
export function withFallbackTimeout<T>(
  work: Promise<T>,
  timeoutMs: number,
  fallback: T
): Promise<T> {
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) return Promise.resolve(fallback);

  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(fallback), timeoutMs);
    work.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      () => {
        clearTimeout(timer);
        resolve(fallback);
      }
    );
  });
}
