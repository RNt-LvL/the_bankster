# PostgreSQL RLS bootstrap design

## Decision

Do not make `app_users`, `organization_memberships`, or
`organization_invitations` broadly readable/writable to solve bootstrap.
Use narrowly scoped database entry points owned by a dedicated non-login role.

Migration `0006_rls_bootstrap_functions.sql` now defines three
`SECURITY DEFINER` functions:

1. `public.ensure_telegram_workspace(p_telegram_user_id bigint)`
   returns only the authenticated user's `user_id` and selected
   `organization_id`. It performs the identity upsert, checks only that
   user's memberships, and creates the deterministic personal organization
   plus owner membership only when no membership exists.
2. `public.list_telegram_user_organizations(p_telegram_user_id bigint)`
   returns only that Telegram identity's organization IDs, names, roles and
   join timestamps. It does not expose invitation tokens or other users'
   memberships.
3. `public.accept_organization_invitation(p_telegram_user_id bigint,
   p_token_hash text)` locks and consumes one active invitation by SHA-256
   digest, creates/resolves the Telegram identity, inserts the membership,
   marks the invitation accepted, and writes the audit event atomically.
   Invalid, expired, revoked, malformed, unknown, already-consumed and
   already-member cases return no row.

The repository now calls these functions for workspace creation, organization
listing and invitation acceptance. Identity lookup for authorization receives
the requested organization ID and executes under that transaction-local
organization context.

**This is implemented in the feature branch and tested in the disposable CI
database only. It is not applied to production.** The migration revokes
function execution from `PUBLIC` and deliberately does not grant execution
to an unknown application role. Until the actual runtime role is identified
and explicitly granted EXECUTE, the new application calls must not be deployed
against a database with migration 0006 applied.

## Privilege model

Migration 0006 creates (or validates) a dedicated role named
`bankster_rls_definer` with:

- `NOLOGIN`, `NOINHERIT`, `NOSUPERUSER`, `NOCREATEDB`,
  `NOCREATEROLE`, and `BYPASSRLS`;
- only the table privileges required by the three functions:
  `app_users`, `organizations`, `organization_memberships`,
  `organization_invitations`, and `organization_audit_events`;
- ownership of the three functions;
- no membership granted to the application runtime role.

Each function uses `SET search_path = pg_catalog`, fully qualified
application tables, no dynamic SQL, validated arguments, and minimal return
fields. EXECUTE is revoked from `PUBLIC`. The CI-only harness grants EXECUTE
to a temporary `NOLOGIN NOSUPERUSER NOBYPASSRLS` runtime role; that grant is
rolled back with the test transaction.

The migration requires a migration principal that can create a dedicated
`BYPASSRLS` role and transfer function ownership. If the hosted database
provider does not permit that, stop and choose another least-privilege
architecture. Do not silently fall back to a function owned by the runtime
role, a broad table grant, or a permissive policy.

The eventual application runtime role must be separate from the function
owner, non-owner for the protected tables, non-superuser, and
non-`BYPASSRLS`. It must not be able to `SET ROLE bankster_rls_definer`,
alter the functions, or grant itself function privileges. Its exact name and
role memberships must be established by the read-only database preflight
before granting EXECUTE.

## Application boundary

Telegram identity is authenticated and validated by the server before these
functions are called. The database functions do not validate Telegram
signatures and must never be exposed to a browser or called with a
client-selected Telegram ID. The invitation argument is the SHA-256 digest
only; raw invitation tokens are never passed to or stored in PostgreSQL.

The organization GUC is set transaction-locally by the bootstrap functions
after the identity/workspace or invitation organization is resolved. Normal
repository operations still verify the authenticated user's membership and
set the GUC in the same transaction as tenant queries.

The GUC is application-supplied context, not proof of identity. A role able
to execute arbitrary SQL can generally set another organization ID. RLS is
defense in depth against omitted tenant predicates, not a boundary against a
compromised runtime role.

## PostgreSQL integration coverage

The disposable CI harness now runs migration 0006, enables representative
fail-closed policies inside a transaction, and switches to a non-owner,
non-superuser, non-`BYPASSRLS` runtime role. It verifies:

1. Direct reads of identity and invitation rows without tenant context expose
   no rows; direct first-time `app_users` insertion is denied.
2. The runtime role cannot assume the function-owner role.
3. First login creates exactly one identity, organization and owner
   membership; repeated login is idempotent.
4. An existing invited user is returned to the existing workspace instead of
   receiving a new personal workspace.
5. Organization listing returns only memberships for the specified Telegram
   identity.
6. A valid invitation creates membership, consumes the token and writes audit
   in the same transaction; a second attempt returns no row.
7. Already-member, expired, revoked, malformed and unknown invitations return
   no row and do not consume the invitation.
8. Transaction-local organization context is available to tenant policies and
   deferred owner-invariant checks.

The broader RLS harness separately checks two-tenant read/write isolation,
missing-context behavior and cross-tenant writes. Migration 0006 also moves
the deferred owner-invariant trigger function under the restricted definer
role so its row lock and invariant query remain correct under FORCE RLS.
Migration 0007 installs the actual fail-closed tenant policies and forces RLS
on the seven B2B tenant/identity tables in disposable CI.

Concurrent PostgreSQL integration tests now exercise simultaneous first
logins, competing acceptance attempts for one invitation, and accept-vs-revoke
races. The disposable CI harness also asserts definer ownership, SECURITY
DEFINER, fixed search_path, PUBLIC execute revocation, explicit runtime grants,
and inability to assume the definer role.

**Still outstanding:** inspect the actual hosted database role/ACL model,
confirm provider support for the dedicated role, grant EXECUTE to the verified
runtime role, and perform end-to-end testing against the deployed PostgreSQL
provider. Disposable CI does not prove production readiness. Unit tests and disposable CI tests do not
prove production readiness.

## Rollout gate

Before applying migration 0006 or enabling RLS on any hosted database, run the
read-only preflight against the actual database and identify:

- exact runtime and migration role names;
- role membership and `rolsuper`, `rolbypassrls`, `rolcreaterole`,
  `rolcanlogin` flags;
- table owners, existing grants and existing RLS policies;
- whether the provider permits creating the dedicated non-login
  `BYPASSRLS` role and transferring function ownership;
- whether the runtime role can be given EXECUTE on only the three functions
  without becoming a member of the function-owner role.

Then explicitly grant EXECUTE to the verified runtime role, and only after
that apply a separately reviewed migration that enables and forces RLS on
the tenant tables. The migration must fail if unexpected permissive policies
already exist. Authentication session/replay tables are global auth-system
data and require a separate policy/grant design; do not attach organization
GUC policies to them.

No production role, grant, function, policy, migration, Render setting,
deployment, or `main` branch is changed by this work.
