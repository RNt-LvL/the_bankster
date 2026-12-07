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
   live application's runtime role. Record current_user, role attributes,
   memberships, table owners, grants, RLS flags and policies. Do not expose
   connection URLs or secrets in logs.
2. Migration 0006 creates `bankster_runtime` as a non-login,
   non-superuser, non-owner, `NOBYPASSRLS` role with explicit least-privilege
   table grants and EXECUTE on the fixed-purpose bootstrap functions. CI
   exercises this exact role. It remains NOLOGIN until a production credential
   is provisioned out-of-band.
3. Provision a login credential for `bankster_runtime` outside source control,
   switch Render's `DATABASE_URL` only in an approved deployment window, and
   verify a live application connection reports `current_user =
   bankster_runtime`. Do not use the Neon owner role as the application role.
4. Refactor every tenant-owned read/write path to use one transaction and its
   scoped executor. This includes authorization lookups, invitation listing,
   role changes, customer/invoice operations and audit reads.
5. Define policies per table and operation. Avoid a permissive policy that
   treats a missing tenant setting as unrestricted. Decide explicitly how
   organization membership and invitation acceptance bootstrap work.
6. Keep global Telegram session/replay tables outside tenant RLS until their
   separate access model is reviewed. Their CRUD grants are explicit.
7. Add real PostgreSQL integration tests for two tenants: cross-tenant SELECT
   returns no rows; cross-tenant INSERT/UPDATE/DELETE is rejected; transaction
   context disappears after commit and rollback; parallel pooled requests do
   not leak context; runtime role cannot bypass RLS.
8. Apply migrations first to a disposable database, then staging. Verify
   health/auth/invitation flows. Production migration requires separate
   explicit approval.

## Live preflight snapshot (2026-12-07)

Read-only inspection found a Neon project named THE BANKSTER on the Free plan,
with a PostgreSQL 18 production branch and the seven existing B2B tables.
All seven tables are currently owned by `neondb_owner`; RLS and FORCE RLS are
off, and no policies are installed. The production branch currently has only
one PostgreSQL role, `neondb_owner`, whose catalog attributes include
`BYPASSRLS`, `CREATEROLE`, and `CREATEDB`. The definer and runtime roles
from migration 0006 do not yet exist. The two global Telegram session/replay
tables from migrations 0004/0005 are also absent.

Render's `the-bankster-preview` service has a `DATABASE_URL` key, but its
secret value was not read; therefore the exact Neon endpoint and application
login role cannot be asserted from that variable. No Render application
connection was visible in `pg_stat_activity` during this inspection. The
Render service is configured to deploy branch `feat/b2b-b2c-dashboard`.
The current RLS feature head is a descendant of the deployed commit
`0e23489245e71236b51d8d1582e0f4c945914f6a` (281 commits ahead, 0 behind),
so the histories are aligned. Render is still configured to deploy the older
branch, however, and will not pick up the RLS work until an explicitly
approved branch switch or integration is performed.

This snapshot is diagnostic evidence only. No production database, Render
setting, environment variable, deploy, or main branch was changed.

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
