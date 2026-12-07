/** Selects the restricted runtime connection first while retaining the existing DATABASE_URL as a rollback fallback. */
export function getDatabaseConnectionString(env: Record<string, string | undefined> = process.env): string | undefined {
  const runtimeUrl = env.BANKSTER_DATABASE_URL?.trim();
  if (runtimeUrl) return runtimeUrl;
  const fallbackUrl = env.DATABASE_URL?.trim();
  return fallbackUrl || undefined;
}
