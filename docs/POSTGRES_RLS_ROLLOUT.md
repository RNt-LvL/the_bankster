# PostgreSQL RLS rollout

## Status

This change introduces a tested transaction-local tenant-context primitive and a
read-only database preflight query. It does **not** enable row-level security or
change production behavior. Do not describe the application as RLS-protected
until the rollout gates below are completed.

## Required execution model

Every query touching tenant-owned tables must execute through the transaction
executor passed to `withPostgresOrganizationContext(sql, organizationId, work)`.
The helper uses:

```sql
SELECT set_config('app.current_organization_id', $1, true);
```

The third argument is `true`, making the setting transaction-local. Never set
this value at session scope on a pooled connection. Never run a tenant query
through the pool-level executor after setting the context.

## Tables requiring explicit policy design

- `organizations`
- `organization_memberships`
- `organization_invitations`
- `business_customers`
- `business_invoices`
- `organization_audit_events`

Authentication/system tables (`app_users`, `telegram_auth_sessions`,
`telegram_initdata_replays`) need separate policy decisions. Login, session
verification/revocation, workspace bootstrap and invitation acceptance happen
before a normal tenant context exists; they must not be accidentally blocked
or granted broad tenant bypass.

## Rollout gates

1. Run `db/diagnostics/rls_preflight.sql` against the exact database using the
   application's runtime role. Record current_user, role attributes, schema,
   table owners, grants, RLS flags and policies. Do not expose connection URLs
   or secrets in logs.
2. Confirm the runtime role is not a superuser, table owner, or a role with
   `BYPASSRLS`. If it owns tables, use a separate non-owner runtime role and
   grant only required privileges; do not assume `FORCE ROW LEVEL SECURITY`
   alone solves every operational concern.
3. Refactor every tenant-owned read/write path to use one transaction and its
   scoped executor. This includes authorization lookups, invitation listing,
   role changes, customer/invoice operations and audit reads.
4. Define policies per table and operation. Avoid a permissive policy that
   treats a missing tenant setting as unrestricted. Decide explicitly how
   organization membership and invitation acceptance bootstrap work.
5. Add real PostgreSQL integration tests for two tenants: cross-tenant SELECT
   returns no rows; cross-tenant INSERT/UPDATE/DELETE is rejected; transaction
   context disappears after commit and rollback; parallel pooled requests do
   not leak context; runtime role cannot bypass RLS.
6. Apply migrations first to a disposable database, then staging. Verify
   health/auth/invitation flows. Production migration requires separate
   explicit approval.

## Important limitation

A tenant GUC is application-provided context, not an identity proof by itself.
RLS is defense in depth against omitted tenant predicates, not protection
against arbitrary SQL execution under the same runtime role that can set any
tenant GUC. Continue parameterizing SQL and enforcing application-level
membership/role checks. Stronger protection against a compromised application
requires a trusted database identity/context design.


## Disposable RLS policy harness

CI also runs `db/tests/rls_policy_harness.sql` after the schema migrations. It
creates two organizations, enables representative fail-closed tenant policies
inside a single transaction, and switches to a temporary `NOLOGIN`,
non-superuser, non-`BYPASSRLS` role. It checks tenant A cannot see tenant B's
rows across the organization, membership, profile, customer, invoice, audit,
and invitation tables; verifies cross-tenant writes are blocked and absent
context exposes no rows; and exercises the deferred owner trigger under RLS.
The script ends with `ROLLBACK`, so it leaves no roles, policies, RLS flags,
or fixture rows behind in the CI database.

This is a policy-pattern integration harness, **not production RLS activation**.
It does not prove that the application runtime role is configured correctly,
that bootstrap/auth paths are safe under RLS, or that the tenant GUC is an
identity boundary. The harness must be adapted and extended against the final
reviewed policy set before any live migration is considered.
