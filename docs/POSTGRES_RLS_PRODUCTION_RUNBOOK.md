# PostgreSQL RLS production rollout runbook

This is an operator runbook, not authorization to change production. The
production Neon branch and Render service remain untouched until each live
write/deploy gate is explicitly approved.

## Current known production state

- Neon project: THE BANKSTER, Free plan, PostgreSQL 18, branch `production`.
- Existing B2B tables: seven tables from migrations 0001-0003.
- Migrations 0004 and 0005 were applied on 2026-12-07. The global
  `telegram_auth_sessions` and `telegram_initdata_replays` tables and their
  indexes are present; neither table has RLS enabled.
- Migration 0006 was applied on 2026-12-07. The fixed-purpose bootstrap
  functions are owned by `bankster_rls_definer`, use
  `SECURITY DEFINER` with `search_path=pg_catalog`, and have no PUBLIC
  EXECUTE grants. The role has NOLOGIN and BYPASSRLS as required for these
  narrowly scoped functions.
- `bankster_runtime` exists with NOLOGIN, NOINHERIT, NOSUPERUSER and
  NOBYPASSRLS. It has only the explicit application table/column grants and
  EXECUTE on the three bootstrap functions. It is not yet a login and has not
  been configured in Render.
- Migration 0007 has NOT been applied. All seven tenant tables still have
  RLS and FORCE RLS disabled; no tenant policies exist.
- `neondb_owner` has `BYPASSRLS`, `CREATEROLE`, and `CREATEDB`. It must
  not remain the application's runtime identity after RLS activation.
- A Neon branch named `pre-rls-backup-2026-12-07` was created before the
  production schema changes. The Free plan does not permit branch protection;
  this is a branch copy, not a substitute for an independent provider backup.
- Render currently deploys `feat/b2b-b2c-dashboard`, not the RLS feature
  branch. The current RLS PR is draft and unmerged.
- The Render `DATABASE_URL` value has not been read. Its login role is not
  known. Never print or paste the connection string.

## Required order

1. **Preflight and recovery plan**
   - Confirm the exact Neon project, branch, database and migration principal.
   - Run `db/diagnostics/rls_preflight.sql` read-only as the migration principal
     and inspect table owners, role memberships, grants, triggers, policies,
     and RLS flags.
   - Confirm there is a recoverable database backup/snapshot before writes.
     Do not assume a Free-plan backup or point-in-time restore capability.
   - Confirm no unexpected tables, triggers, or policies have appeared since
     the 2026-12-07 read-only snapshot.

2. **Install global Telegram auth tables**
   - Apply migrations `0004_revocable_telegram_sessions.sql` and
     `0005_telegram_initdata_replay_protection.sql` in order.
   - Verify their indexes, constraints and grants. Do not enable RLS on these
     global auth tables as part of this rollout.

3. **Install bootstrap functions and roles**
   - Apply `0006_rls_bootstrap_functions.sql` using the verified migration
     principal. It creates a NOLOGIN least-privilege `bankster_runtime` role
     and a dedicated BYPASSRLS SECURITY DEFINER owner.
   - Verify function ownership, fixed `search_path`, PUBLIC EXECUTE revocation,
     runtime EXECUTE grants, runtime role attributes and role memberships.
   - Stop if ownership transfer or any privilege assertion differs from CI.

4. **Provision the application login**
   - Provision a login for `bankster_runtime` using a fresh credential that is
     never committed, logged, or pasted into chat.
   - Configure Render's server-only `BANKSTER_DATABASE_URL` to connect as
     `bankster_runtime`. The app prefers this variable while retaining the
     existing `DATABASE_URL` unchanged as a rollback fallback. Do not use
     `neondb_owner` for application traffic.
   - Verify a live connection reports `current_user = bankster_runtime` and
     that the role has no superuser, CREATEROLE, CREATEDB, REPLICATION or
     BYPASSRLS attribute and no membership in privileged roles.

5. **Deploy compatible application code before enabling RLS**
   - Complete PR review and the main-branch integration check first.
   - Deploy only after separate deployment approval. Keep the existing Render
     Free service; do not add paid resources.
   - Smoke-test Telegram sign-in, session lookup/revocation, replay rejection,
     workspace creation, organization listing, invitation acceptance, and
     B2B customer/invoice/team operations while RLS is still disabled.
   - Confirm every tenant repository operation uses
     `withPostgresOrganizationContext` and every bootstrap path calls only the
     fixed-purpose functions.

6. **Enable tenant RLS**
   - Only after the previous gates pass, apply
     `0007_enable_tenant_rls.sql`.
   - Verify ENABLE + FORCE RLS and the exact expected policy set on all seven
     tenant tables. Confirm the application connection still reports
     `current_user = bankster_runtime`.
   - Repeat the complete smoke test and two-tenant isolation checks.

## Rollback

- If the app fails after migration 0007, first stop further deployment changes.
- As the verified migration/owner principal, disable and remove FORCE RLS on
  the seven tenant tables before restoring the previous application connection
  identity. This is a temporary rollback only; it removes the database-layer
  tenant filter and must be treated as a security downgrade.
- Do not drop auth tables, bootstrap functions, roles, or production data as a
  rollback shortcut. Preserve them for diagnosis and a controlled retry.
- Restore the prior Render environment value only through Render's secret
  environment interface. Never copy it into chat, GitHub, or logs.

## Hard stop conditions

Stop without applying the next step if:
- the actual Render login role cannot be identified without exposing a secret;
- the migration principal does not match the tested ownership/CREATEROLE model;
- the database has unexpected policies, owners, triggers or grants;
- the runtime login can bypass RLS or assume a privileged role;
- registration, invitation or tenant CRUD smoke tests fail;
- no recoverable backup/snapshot is available;
- production migration, Render environment changes, branch switch, merge or
  deployment has not received its own explicit approval.

RLS context is a transaction-local application-supplied GUC, not cryptographic
identity. These policies defend against missing tenant predicates; they do
not protect against arbitrary SQL execution under the same runtime role.
