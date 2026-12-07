# PostgreSQL RLS query inventory

This inventory describes the current `feat/postgres-rls-foundation` branch.
It is a rollout checklist, not evidence that RLS is enabled in production.

## Tenant-context operations

The following operations execute every tenant-table statement in one
transaction using `withPostgresOrganizationContext` and parameterized
transaction-local `set_config(..., true)`:

| Repository method | Tables touched | Notes |
| --- | --- | --- |
| `findAppUserIdByAuthSubject(subject, organizationId)` | `app_users` | Identity is visible only inside the requested organization context |
| `findMembershipRole(organizationId, userId)` | `organization_memberships` | Authorization lookup is scoped before the role is trusted |
| `updateMemberRole(...)` | `organization_memberships`, `app_users`, `organization_audit_events` | Lock/re-check actor and target; audit write stays atomic |
| `createOrganizationInvitation(...)` | `organization_memberships`, `organization_invitations`, `organization_audit_events` | Transaction advisory lock serializes the active-invite cap without UPDATE access to organizations |
| `listOrganizationInvitations(organizationId)` | `organization_invitations` | Read-only tenant list |
| `revokeOrganizationInvitation(...)` | `organization_memberships`, `organization_invitations`, `organization_audit_events` | Actor re-check, invite lock and audit write stay atomic |
| `listMembers(organizationId)` | `organization_memberships`, `app_users` | Profile visibility is limited to the selected organization |
| `listAuditEvents(organizationId)` | `organization_audit_events` | Tenant read |
| `listCustomers(organizationId)` / `createCustomer(...)` | `business_customers`, membership, audit | Role check, insert and audit in one transaction |
| `listInvoices(organizationId)` / `createInvoice(...)` / `voidInvoice(...)` | `business_invoices`, customers, membership, audit | Same-tenant customer check; row lock and atomic state transition |

Every query in these operations uses the transaction executor. No context is
set on the pool connection.

## Fixed-purpose bootstrap functions (migration 0006)

These paths start without an organization ID and therefore do not use a
permissive tenant policy:

| Function / repository method | Tables touched | Security boundary |
| --- | --- | --- |
| `ensure_telegram_workspace(telegramUserId)` / `ensureTelegramWorkspace` | `app_users`, `organization_memberships`, `organizations` | Creates or resolves only the workspace for the server-verified Telegram identity; sets transaction-local context |
| `list_telegram_user_organizations(telegramUserId)` / `listUserOrganizations` | `app_users`, `organization_memberships`, `organizations` | Returns only memberships for the server-verified Telegram identity |
| `accept_organization_invitation(telegramUserId, tokenHash)` / `acceptOrganizationInvitation` | `organization_invitations`, `app_users`, `organization_memberships`, `organization_audit_events` | Locks one token digest, sets context, creates membership, consumes invite and writes audit atomically |
| `findAppUserIdByAuthSubject(subject, organizationId)` | `app_users` | Uses normal tenant-context helper; no global identity lookup |

Migration 0006 also makes the deferred owner-invariant trigger function a fixed-search-path `SECURITY DEFINER` function owned by the same restricted role; this lets it lock and inspect organization rows under FORCE RLS without granting UPDATE on organizations to the runtime role.

The three SQL functions are `SECURITY DEFINER`, owned by the dedicated
`bankster_rls_definer` role. That role is `NOLOGIN NOINHERIT NOSUPERUSER BYPASSRLS
NOCREATEDB NOCREATEROLE`; it receives
only the required table privileges. Function execution is revoked from
`PUBLIC`.

Migration 0006 also creates a separate `bankster_runtime` role with
`NOLOGIN NOINHERIT NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE`.
It receives only the direct table privileges needed by the repository and
explicit EXECUTE on the three bootstrap functions. It is not a member of the
definer role and owns no application tables. CI exercises this exact role rather than inventing a separately granted test role. The post-0007 test now executes tenant reads and writes as `bankster_runtime`, including customer/invoice creation, invoice voiding, membership role updates, audit writes, invitation create/revoke, row locks, cross-tenant read/write denial, and cleared-context fail-closed behavior. The role deliberately
remains NOLOGIN until a production credential is provisioned out-of-band;
never put a database password in the repository or chat.

Telegram authentication is validated in the server route before these
functions are called. They are never exposed to the browser. The functions
do not validate Telegram signatures themselves; never pass a client-selected
Telegram ID as authority and never pass a raw invitation token to SQL.

## Global authentication tables

`telegram_auth_sessions` and `telegram_initdata_replays` are global
authentication-system tables, not tenant data. Session creation, revocation,
validation and replay protection remain parameterized server-side queries.
They are deliberately excluded from organization-GUC policies and require a
separate least-privilege grant/policy review before any RLS is enabled on
them.

## Policy dependencies

- `business_customers`, `business_invoices`,
  `organization_audit_events`, and `organization_invitations` are directly
  tenant-owned.
- `organizations` and `organization_memberships` are tenant data and
  authorization infrastructure.
- `app_users` contains shared identity/profile data; a membership-based
  policy must expose only users associated with the current organization.
- Migration `0007_enable_tenant_rls.sql` installs fail-closed policies when the organization GUC is absent and applies ENABLE + FORCE RLS to these seven tables. It stops if any existing policy is found, because permissive policies combine with OR.
- The deferred owner-invariant triggers in migration
  `0002_enforce_organization_owner.sql` must run with tenant context visible
  to the role that fires the deferred trigger.

## CI coverage and remaining gates

Current disposable CI coverage includes a temporary two-tenant policy harness before migration 0007, then applies migration 0007 and exercises the installed policies with a restricted runtime role. Coverage includes:

1. Two-tenant SELECT/INSERT/UPDATE/DELETE isolation under a non-owner,
   non-superuser, non-`BYPASSRLS` role.
2. Missing-context reads and writes fail closed.
3. Cross-tenant writes are blocked.
4. Deferred owner invariant checks run with tenant context.
5. First-login workspace creation and idempotent repeated login.
6. Existing invited user reuses their workspace.
7. Organization listing is limited to one Telegram identity.
8. Valid invitation acceptance, single-use behavior, audit atomicity, and
   rejection of already-member, expired, revoked, malformed and unknown
   invitations.
9. Tenant GUC does not leak after transaction commit or rollback.
10. The exact `bankster_runtime` role can perform the intended tenant CRUD paths with only its granted table/column privileges, including the `FOR UPDATE` locks used by repository mutations.

Still required before production rollout:

- Inspect the actual hosted database role/ACL model and assert function
  ownership, `SECURITY DEFINER`, fixed `search_path`, PUBLIC execute
  revocation, runtime execute grants, and inability to assume the definer
  role against that database.
- Read-only inspection of actual runtime/migration roles, role memberships,
  table owners, grants and existing policies.
- Confirm the hosting provider permits the dedicated `BYPASSRLS` role and
  ownership transfer.
- Provision a login credential for `bankster_runtime` outside source control,
  switch Render's `DATABASE_URL` only during an approved deployment window,
  and verify the live connection reports `current_user = bankster_runtime`.
- Confirm the runtime role is not a member of `bankster_rls_definer` and
  cannot assume any BYPASSRLS role.
- Apply a separately reviewed migration that enables and forces RLS only
  after all prior gates pass. Existing permissive policies must cause the
  migration to stop rather than be combined with new permissive policies.

The tenant GUC is application-supplied context, not identity proof. A role
with arbitrary SQL execution can generally set another organization ID.
RLS is defense in depth against missing tenant predicates, not a boundary
against a compromised runtime role.

No production database, Render settings, environment variables, deployment,
or `main` changes are part of this branch work.
