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
4. The feature branch now routes tenant-owned repository reads/writes through
   one transaction and its scoped executor, including authorization lookups,
   invitation listing/revocation, role changes, customer/invoice operations,
   and audit reads. Review the query inventory for any future repository path.
5. Migration 0007 defines fail-closed per-table policies and FORCE RLS for the
   seven B2B tenant tables. Review the policy set and its GUC limitation; do not
   treat the application-supplied tenant context as an identity proof.
6. Global Telegram session/replay tables remain outside tenant RLS. Their CRUD
   grants are explicit and they require a separate access-model review before
   any future RLS change.
7. Disposable PostgreSQL CI now exercises two-tenant isolation, missing
   context, cross-tenant writes, transaction-local context, bootstrap and
   invitation flows, plus the exact `bankster_runtime` role's intended tenant
   CRUD and row-lock privileges. Concurrent registration and invitation races
   are covered by opt-in PostgreSQL integration tests.
8. Apply migrations first to a disposable database, then staging. Verify
   health/auth/invitation flows. Production migration requires separate
   explicit approval.

## Live preflight snapshot (2026-12-07)

Read-only inspection found a Neon project named THE BANKSTER on the Free plan,
with a PostgreSQL 18 production branch and the seven existing B2B tables.
All seven tables are owned by `neondb_owner`; RLS and FORCE RLS are off, and
no policies are installed. The app-specific role `neondb_owner` is
non-superuser but has `BYPASSRLS`, `CREATEROLE`, and `CREATEDB`. Neon
platform-managed roles are also present. The `bankster_runtime` and
`bankster_rls_definer` roles from migration 0006 do not yet exist.

The two global Telegram session/replay tables from migrations 0004/0005 are
absent, as are common migration-ledger tables (`schema_migrations` and
`drizzle_migrations`). The existing B2B data has one app user, organization,
membership, customer, and invitation; there are no invoices. The deferred
organization-owner invariant currently passes. This confirms that migrations
0004/0005 must precede 0006; the schema alone cannot prove the exact historical
migration sequence because no migration ledger was found.

Render's `the-bankster-preview` service has a `DATABASE_URL` key, but its
secret value was not read; therefore the exact Neon endpoint and application
login role cannot be asserted from that variable. The inspected
`pg_stat_activity` sessions were reported as `pgbouncer` under
`neondb_owner`; that metadata does not identify whether a connection belongs
to Render. The Render service is configured to deploy branch
`feat/b2b-b2c-dashboard`. The RLS feature head is a descendant of deployed
commit `0e23489245e71236b51d8d1582e0f4c945914f6a` (306 commits ahead,
0 behind), so the Git histories are aligned. Render is still configured to
deploy the older branch and will not pick up RLS work until an explicitly
approved branch switch or integration is performed.

The migration 0006 CI coverage includes a separate disposable PostgreSQL 18
job that executes it as a non-superuser schema/table owner with CREATEROLE and
BYPASSRLS, then checks function ownership, ACLs, runtime-role separation, and
removal of temporary definer privileges. The main disposable PostgreSQL 16 job
also applies migrations 0006/0007 and exercises the actual runtime-role tenant
CRUD/row-lock grants. This supplements—but does not replace—a provider-specific
preflight on the actual Neon migration principal.

This snapshot is diagnostic evidence only. No production database, Render
setting, environment variable, deploy, or main branch was changed.

The staged live procedure is documented in
[`POSTGRES_RLS_PRODUCTION_RUNBOOK.md`](./POSTGRES_RLS_PRODUCTION_RUNBOOK.md).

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
