import type { SqlExecutor } from "./postgres-b2b-repository.ts";

/**
 * Runs work in a transaction with a transaction-local tenant context.
 *
 * The setting is deliberately LOCAL (set_config(..., true)): PostgreSQL clears
 * it at transaction end, preventing pooled connections from leaking one
 * request's organization into another. This helper is groundwork for RLS;
 * callers must run every tenant-table query through the supplied executor.
 */
export async function setPostgresOrganizationContext(
  transaction: SqlExecutor,
  organizationId: string
): Promise<void> {
  if (typeof organizationId !== "string" || organizationId.length < 1 ||
      organizationId.length > 128 || organizationId.trim() !== organizationId ||
      /[\u0000-\u001f\u007f]/.test(organizationId)) {
    throw new Error("INVALID_ORGANIZATION_CONTEXT");
  }
  await transaction.query(
    "SELECT set_config('app.current_organization_id', $1, true)",
    [organizationId]
  );
}

export async function withPostgresOrganizationContext<T>(
  sql: SqlExecutor,
  organizationId: string,
  work: (transaction: SqlExecutor) => Promise<T>
): Promise<T> {
  if (!sql.transaction) throw new Error("POSTGRES_TRANSACTIONS_REQUIRED");
  return sql.transaction(async (transaction) => {
    await setPostgresOrganizationContext(transaction, organizationId);
    return work(transaction);
  });
}
