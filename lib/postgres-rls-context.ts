import type { SqlExecutor } from "./postgres-b2b-repository.ts";

/**
 * Validate the tenant identifier before opening a transaction or issuing SQL.
 */
function assertValidOrganizationId(organizationId: string): void {
  if (typeof organizationId !== "string" || organizationId.length < 1 ||
      organizationId.length > 128 || organizationId.trim() !== organizationId ||
      /[\u0000-\u001f\u007f]/.test(organizationId)) {
    throw new Error("INVALID_ORGANIZATION_CONTEXT");
  }
}

/**
 * Set a transaction-local tenant context. The caller must already be inside
 * the transaction that will execute all tenant-owned queries.
 */
export async function setPostgresOrganizationContext(
  transaction: SqlExecutor,
  organizationId: string
): Promise<void> {
  assertValidOrganizationId(organizationId);
  await transaction.query(
    "SELECT set_config('app.current_organization_id', $1, true)",
    [organizationId]
  );
}

/**
 * Runs work in a transaction with a transaction-local tenant context.
 * PostgreSQL clears the setting at transaction end, avoiding pooled-connection
 * context leakage. This helper is groundwork for RLS, not an identity boundary.
 */
export async function withPostgresOrganizationContext<T>(
  sql: SqlExecutor,
  organizationId: string,
  work: (transaction: SqlExecutor) => Promise<T>
): Promise<T> {
  assertValidOrganizationId(organizationId);
  if (!sql.transaction) throw new Error("POSTGRES_TRANSACTIONS_REQUIRED");
  return sql.transaction(async (transaction) => {
    await setPostgresOrganizationContext(transaction, organizationId);
    return work(transaction);
  });
}
