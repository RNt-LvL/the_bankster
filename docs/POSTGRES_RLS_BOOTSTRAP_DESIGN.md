# PostgreSQL RLS bootstrap design

## Decision

Do not make `app_users`, `organization_memberships`, or
`organization_invitations` broadly readable/writable to solve bootstrap.
Use two narrowly scoped database entry points once the database role model
has been verified:

1. `public.ensure_telegram_workspace(p_telegram_user_id bigint)`
   returns only the authenticated user's `user_id` and selected
   `organization_id`. It performs the identity upsert, checks only that
   user's existing memberships, and creates the deterministic personal
   organization plus owner membership only when no membership exists.
2. `public.accept_organization_invitation(p_telegram_user_id bigint,
   p_token_hash text)` consumes one active invitation atomically. It locks
   the matching invitation by its SHA-256 digest, creates/resolves the
   Telegram identity, inserts the membership, marks the invitation accepted,
   and writes the audit event. It returns only `organization_id` and role;
   invalid, expired, revoked, or already-consumed tokens return no row.

These functions are a design contract, not an installed migration. Do not
change application calls to depend on them until the functions and their
privileges have been integration-tested in PostgreSQL.

## Privilege model

Use a dedicated non-login role (proposed name:
`bankster_rls_definer`) as the owner of these functions:

- It must have `BYPASSRLS` so the fixed-purpose functions can perform their
  narrowly scoped bootstrap work even when the underlying tables have RLS.
- Grant it only the table privileges required by these two functions:
  `app_users`, `organizations`, `organization_memberships`,
  `organization_invitations`, and `organization_audit_events`.
- Do not grant this role to the application runtime role. It must not be
  assumable with `SET ROLE`, and it must have no login.
- The application runtime role must be a separate non-owner role with neither
  superuser nor `BYPASSRLS` privileges.
- Revoke function execution from `PUBLIC`; grant execution only to the
  verified runtime role after its exact database role name is known.
- The runtime role must not own these functions or be able to alter them.

A `SECURITY DEFINER` function is not safe merely because its body is short.
Create it with `SET search_path = pg_catalog`, fully qualify every application
table as `public.<table>`, avoid dynamic SQL, validate all arguments, and
return the minimum necessary fields. The function owner must be the dedicated
non-login role above, not an unknown migration or application login.

## Application boundary

Telegram identity is authenticated and validated by the server before these
functions are called. The database functions do not validate Telegram
signatures and must never be exposed to a browser or called with a
client-selected Telegram ID. The invitation argument is the SHA-256 digest
only; never pass or store the raw invitation token in PostgreSQL.

The organization GUC remains transaction-local defense in depth for normal
tenant queries. It is not proof of identity. After a bootstrap function
returns an organization ID, normal repository operations must still verify
the authenticated user's membership and set the GUC inside the same
transaction as tenant queries.

## Required PostgreSQL integration tests

Run against real PostgreSQL with:
- a non-owner, non-superuser, non-`BYPASSRLS` runtime role;
- the separate `bankster_rls_definer` role;
- RLS enabled on all tenant and identity tables;
- no broad permissive policies.

Verify:
1. Runtime role cannot directly enumerate `app_users`, memberships, or
   invitations without tenant context.
2. Runtime role can execute only the two granted functions.
3. First login creates exactly one user, organization, and owner membership;
   concurrent first logins do not create duplicates.
4. An existing invited user reuses the invited workspace instead of creating
   a personal workspace.
5. A valid invitation can be consumed once; a second attempt returns no row.
6. Invalid, expired, revoked, malformed, and unknown token digests disclose no
   invitation metadata.
7. A Telegram user already in the organization cannot consume the invitation;
   no partial identity, membership, invitation, or audit changes remain.
8. Concurrent acceptance attempts serialize on the invitation row.
9. Audit writes and invitation consumption commit or roll back atomically.
10. The runtime role cannot alter, replace, or assume the definer functions'
    owner role.

## Rollout gate

Before writing the function migration or changing repository calls, run the
read-only RLS preflight against the actual database and identify:
- exact runtime and migration role names;
- role membership and `rolsuper`, `rolbypassrls`, `rolcreaterole` flags;
- table owners and existing grants;
- whether the hosting provider permits creating the dedicated non-login role
  and granting `BYPASSRLS`.

If the provider cannot support this role model, stop and choose a different
least-privilege design. Do not fall back to `USING (true)`, broad table grants,
or a SECURITY DEFINER function owned by the application runtime role.

No production role, grant, function, policy, or migration is changed by this
design document.
