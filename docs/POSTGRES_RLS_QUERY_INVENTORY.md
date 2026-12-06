# PostgreSQL RLS query inventory

This inventory is based on `lib/postgres-b2b-repository.ts` and the current
B2B route/authentication flow. It is a planning artifact: no policies are
enabled by this document.

## Tenant-context operations

The following repository methods have an organization ID available at the
method boundary and must execute every tenant-table statement inside one
transaction using `withPostgresOrganizationContext` (or an equivalent
transaction-local setter):

| Repository method | Tables touched | Notes |
| --- | --- | --- |
| `findMembershipRole(organizationId, userId)` | `organization_memberships` | Authorization lookup must be scoped before the role is trusted |
| `updateMemberRole(...)` | `organization_memberships`, `app_users`, `organization_audit_events` | Lock/re-check actor and target; audit write stays atomic |
| `createOrganizationInvitation(...)` | `organization_memberships`, `organizations`, `organization_invitations`, `organization_audit_events` | Organization row lock serializes the active-invite cap |
| `listOrganizationInvitations(organizationId)` | `organization_invitations` | Read-only tenant list |
| `revokeOrganizationInvitation(...)` | `organization_memberships`, `organization_invitations`, `organization_audit_events` | Actor re-check, invite lock and audit write stay atomic |
| `listMembers(organizationId)` | `organization_memberships`, `app_users` | User profile visibility must be limited to members of this organization |
| `listAuditEvents(organizationId)` | `organization_audit_events` | Tenant read |
| `listCustomers(organizationId)` | `business_customers` | Tenant read |
| `createCustomer(organizationId, ...)` | `organization_memberships`, `business_customers`, `organization_audit_events` | Role check, insert and audit in one transaction |
| `listInvoices(organizationId)` | `business_invoices` | Tenant read |
| `createInvoice(organizationId, ...)` | `organization_memberships`, `business_customers`, `business_invoices`, `organization_audit_events` | Verify customer belongs to same tenant; insert and audit atomically |
| `voidInvoice(organizationId, ...)` | `organization_memberships`, `business_invoices`, `organization_audit_events` | Role check, invoice lock, state transition and audit atomically |

Do not set context on the pool connection and then issue a query through the
pool. Every statement in a scoped operation must use the transaction executor.

## Bootstrap and identity operations (no normal tenant context initially)

These paths cannot be handled by a blanket tenant policy. They need explicit,
least-privilege policy design and dedicated integration tests:

| Repository method | Tables touched | Required design decision |
| --- | --- | --- |
| `findAppUserIdByAuthSubject(subject)` | `app_users` | Resolve only the authenticated Telegram subject; decide whether this table is kept outside RLS or protected by a narrowly scoped identity policy |
| `listUserOrganizations(telegramUserId)` | `app_users`, `organization_memberships`, `organizations` | Return only memberships for the authenticated subject; no client-supplied user ID may become authority |
| `ensureTelegramWorkspace(telegramUserId)` | `app_users`, `organization_memberships`, `organizations` | The initial identity upsert and lookup of an existing membership remain bootstrap operations; when creating a new workspace, transaction-local context is set before organization/owner writes and invariant reads |
| `acceptOrganizationInvitation(telegramUserId, tokenHash)` | `organization_invitations`, `app_users`, `organization_memberships`, `organization_audit_events` | Current branch locks/resolves the one-time token first, then sets transaction-local organization context before app-user/membership/invitation/audit writes. The initial token lookup still needs a narrowly scoped policy design |
| `createAuthSessionFromInitData(...)`, `createAuthSession(...)`, `isAuthSessionActive(...)`, `revokeAuthSession(...)` | `telegram_auth_sessions`, `telegram_initdata_replays` | Authentication-system data; not tenant data. Protect separately from organization GUC policies |

The invitation-acceptance flow is especially sensitive: a global permissive
policy on invitations would expose other tenants' invitations. Prefer a
carefully reviewed token-lookup path that reveals only whether the submitted
one-time token is valid, then sets the organization context before any
tenant-owned writes. Do not solve this with a broad `USING (true)` policy.

## Tables and policy dependencies

- `business_customers`, `business_invoices`, and
  `organization_audit_events` are directly tenant-owned.
- `organization_invitations` is tenant-owned, but token acceptance starts
  without an organization ID.
- `organizations` and `organization_memberships` are both tenant data and
  authorization/bootstrap infrastructure. Their policy must support normal
  tenant-scoped reads without allowing a caller to enumerate other tenants.
- `app_users` contains identity/profile data shared across memberships.
  `listMembers` needs a policy that exposes only profiles associated with
  the current organization.
- `telegram_auth_sessions` and `telegram_initdata_replays` are global
  authentication-system tables and should not inherit the tenant GUC policy.

The deferred owner-invariant triggers in migration
`0002_enforce_organization_owner.sql` must be tested with RLS enabled and
with the actual runtime role. Verify organization creation, owner membership
creation, ownership invariants, and invitation acceptance in real PostgreSQL.

## Mandatory implementation gates

1. Convert every method in the tenant-context table above to scoped
   transactions, including authorization reads. Keep multi-statement writes
   in one transaction.
2. Refactor bootstrap/authentication paths separately; do not grant them
   unrestricted access to tenant tables.
3. Add policies with fail-closed behavior when the tenant setting is absent.
4. Test two organizations using the non-owner runtime role: isolation for
   SELECT/INSERT/UPDATE/DELETE, authorization reads, invitation acceptance,
   owner triggers, commit/rollback cleanup, and concurrent pooled requests.
5. Inspect the target database role/ownership/grants with the read-only
   preflight. RLS is not effective against a superuser, `BYPASSRLS` role, or
   table owner unless the ownership/force-RLS model is deliberately addressed.
6. Only after all gates pass should a separately reviewed migration enable RLS.
   Applying it to any live database requires separate explicit approval.

## Security model caveat

The tenant setting is supplied by the application. A role that can execute
arbitrary SQL can generally set another tenant ID, so this design is defense
in depth against omitted tenant predicates, not an identity boundary against
a compromised application/runtime role. Keep application authorization,
parameterized SQL, and database constraints.


## Current code status (branch `feat/postgres-rls-foundation`)

The following tenant-scoped repository operations now set
`app.current_organization_id` with transaction-local `set_config(..., true)`
and use the transaction executor for their statements:

- `findMembershipRole`
- `updateMemberRole`
- `createOrganizationInvitation`
- `listOrganizationInvitations`
- `revokeOrganizationInvitation`
- `listMembers`
- `listAuditEvents`
- `listCustomers` / `createCustomer`
- `listInvoices` / `createInvoice` / `voidInvoice`

Two bootstrap paths also set tenant context after their bootstrap lookup:
- `ensureTelegramWorkspace` sets context for the deterministic new organization before inserting it, creating its owner membership, and reading the owner invariant. The app-user upsert and existing-membership lookup still require identity/bootstrap policies.
- `acceptOrganizationInvitation` locks and resolves the submitted token inside the transaction, then sets context before app-user/membership/invitation/audit writes. The initial token lookup still requires a narrowly scoped, non-enumerable policy path.

This is an incremental conversion only. The following remain outside the
tenant-context helper and must be designed separately before RLS can be
enabled:

- `findAppUserIdByAuthSubject`
- `listUserOrganizations`
- `ensureTelegramWorkspace` identity upsert and existing-membership lookup remain outside tenant context; the new-workspace insert path sets context before organization/owner writes
- Telegram session/replay operations

Invitation acceptance is now partially converted: it locks and resolves the submitted token
inside the transaction, then sets `app.current_organization_id` before subsequent writes.
The initial token lookup remains a bootstrap exception and must not be made broadly visible
by an unrestricted invitation policy.

The remaining operations touch identity/bootstrap tables and need separate
least-privilege policies. Invitation token resolution is a bootstrap exception:
the token row is locked before tenant context is set, and all later writes use
the resolved organization context. Do not enable RLS until the initial token
lookup has a narrowly scoped, non-enumerable policy path and the complete flow
is integration-tested.

The current repository tests include transaction mocks for the converted
operations. They are not a substitute for two-tenant integration tests using
a non-owner, non-`BYPASSRLS` runtime role.


## Bootstrap blocker reproduced in CI

The disposable RLS harness now explicitly verifies that the representative
membership-based `app_users` policy rejects insertion of a new identity before
a membership exists. This is the expected fail-closed result, but it means the
current `ensureTelegramWorkspace` and `acceptOrganizationInvitation` flows
cannot simply run unchanged after enabling that policy.

The same harness also verifies that, with no organization context, reads from
all seven representative tenant/identity tables return zero rows: customers,
invoices, audit events, invitations, memberships, organizations, and app users.
This guards against accidentally leaving one table permissive in the sample
policy set; it still does not validate production grants or bootstrap functions.

Do not add a permissive `WITH CHECK (true)` policy to make these flows pass.
Before production RLS, choose and test a narrowly scoped identity bootstrap
mechanism (for example, a reviewed fixed-purpose database function with a
fixed `search_path`, tightly restricted EXECUTE grants, and no caller-selected
identity authority). The same review must cover invitation token resolution,
workspace creation, and app-user profile reads. This harness demonstrates the
policy conflict; it does not yet implement the production bootstrap mechanism.
