# Stage 2 backend migration — security design and implementation gate

Date: 2026-12-23
Branch: `migration/telegram-serverless`
Status: backend implementation deployed to isolated Neon test branch; Telegram Serverless endpoint modules remain fail-closed and are not deployed.

## Decision

Do not port the existing Next.js B2B handlers directly into Telegram Serverless yet. Use a transaction-capable Neon Function as the PostgreSQL data adapter, called by Telegram Serverless endpoints. The Neon Function independently verifies raw Telegram `initData` using a Bot API token held only in its write-only secret environment. The Telegram endpoint also checks that the function's returned user ID matches platform-verified `ctx.initData.user.id`. This avoids placing a database credential or signing key in the Telegram runtime or browser. The current backend is not a collection of stateless CRUD calls: it depends on a verified session cookie, PostgreSQL transactions, and transaction-local tenant context. The new Mini App identity source is Telegram Serverless' platform-verified `ctx.initData.user`. Those trust and execution models must be joined deliberately.

The isolated test-branch backend now contains all B2B route methods and the TON testnet observation routes. This is implementation, not cutover: the Telegram Bot API token secret is missing, so authenticated calls return 503 and no live Telegram end-to-end request has passed. Mainnet ledger/deposit crediting remains outside this migration.

## Verified code findings

1. `app/api/b2b/organizations/route.ts` authenticates using `inspectTelegramSession(request)`, checks database configuration, then calls `listUserOrganizations(telegramUserId)`.
2. `app/api/b2b/workspace/route.ts` has a GET path that resolves a requested organization from memberships, and a POST path that calls `ensureTelegramWorkspace`. The POST is a write and must not be silently reproduced as a read.
3. `lib/b2b-api.ts` authenticates protected CRUD routes using an HMAC-signed `__Host-bankster_session` cookie and additionally checks that the server-side session remains active. Writes enforce same-origin, JSON content type, a 16 KiB body limit, role authorization and no-store responses.
4. `lib/postgres-b2b-repository.ts` uses explicit PostgreSQL transactions for replay/session operations and workspace bootstrap. Tenant-scoped reads and writes call `withPostgresOrganizationContext`.
5. `db/migrations/0007_enable_tenant_rls.sql` scopes tenant tables with `current_setting('app.current_organization_id', true)`; these policies do not read a JWT organization claim.
6. `db/migrations/0006_rls_bootstrap_functions.sql` defines fixed-purpose SECURITY DEFINER functions for workspace creation, organization listing and invitation acceptance. They are owned by a dedicated NOLOGIN BYPASSRLS role; a separate NOLOGIN NOBYPASSRLS runtime role receives narrowly scoped grants. The SQL explicitly requires preflight and does not itself provision production login credentials.

## Why a direct Data API port is blocked

A normal Neon Data API request is independently authorized from JWT claims. It does not automatically share the transaction-local `app.current_organization_id` set by the current repository. Splitting a former multi-statement transaction into unrelated HTTP requests can also break atomicity and rollback guarantees.

Do not work around this by loosening RLS, accepting an organization ID from the browser as authorization, or putting a database/admin credential in the Vite bundle.

## Implemented test-branch vertical slice

A Node.js 24 Neon Function `banksterapi` version 9 is deployed on isolated branch `br-gentle-salad-bgd000mg`. `POST /v1/b2b/dispatch` implements B2B organizations, workspace, customers, invoices, members, audit JSON/CSV, invitations, invitation acceptance, ownership transfer, and TON testnet deposits/observation history/provider checks. It independently verifies raw Telegram initData, then uses the dedicated `bankster_runtime_login` connection stored as the write-only `BANKSTER_DATABASE_URL` secret. That login is NOBYPASSRLS and inherits only the existing `bankster_runtime` role. Tenant context is set transaction-locally only after membership resolution. Mutations re-check current actor role and write audit events in the same transaction; workspace, invitation acceptance, ownership transfer and testnet observation persistence use fixed-purpose SQL functions. TON testnet paths only record unverified observations and never credit the ledger. The function's `TELEGRAM_BOT_TOKEN` secret has not yet been provisioned, so authenticated end-to-end testing is pending. Dedicated Telegram endpoint modules exist in the branch but are not deployed.

## Required trust boundary

- Identity input: only `ctx.initData.user.id` from Telegram Serverless verified context. Never accept a Telegram ID from JSON, query parameters, `initDataUnsafe`, or browser storage.
- Organization input: a requested organization ID is a selector only. The backend must prove membership for the verified Telegram identity on every request.
- Data access: use a narrowly scoped server-side adapter and reviewed SQL functions. No owner, migrator, BYPASSRLS or service credential may reach the browser.
- Errors: fail closed with generic errors; do not leak SQL errors, credentials, membership existence across tenants, or internal diagnostics.
- Caching: authenticated responses are `no-store`.
- Mutations: preserve transaction atomicity in a single database transaction/RPC; writes stay disabled until replay, authorization, tenant-isolation and rollback tests pass.

## Stage 2 implementation sequence

### 2A — organization discovery (implemented; E2E pending)
- Establish the exact Telegram Serverless verified-context contract in a server endpoint.
- Provision `TELEGRAM_BOT_TOKEN` as a write-only Neon Function secret; do not copy it into Telegram Serverless modules or browser code.
- Verify raw Telegram initData HMAC, auth_date freshness, duplicate-parameter rejection and user identity mapping on the isolated test branch.
- Make the Neon Function call the existing fixed-purpose `list_telegram_user_organizations` function, with Telegram ID sourced exclusively from the independently verified signed payload; the Telegram endpoint compares it with `ctx.initData.user.id`.
- Test missing/malformed initData, non-member identity, multiple memberships, tampered signature, expired/future auth_date, wrong role and cross-user negative cases.
- Keep organization bootstrap POST separate; do not auto-create organizations as a side effect of a read.

### 2B — workspace bootstrap (implemented; concurrency tests pending)
- Only after 2A passes, port `ensure_telegram_workspace` as a single atomic RPC.
- Verify concurrent first-login behavior and owner/membership invariant on the test branch.
- Confirm that a browser-supplied organization ID cannot affect the organization created or returned.

### 2C — read-only B2B and audit export (implemented; E2E/pagination tests pending)
- Port organizations/audit/members/customers/invoices reads one at a time.
- For each, prove membership and role filtering, field minimization, pagination/limits, no-store and cross-tenant denial.
- Audit CSV export requires a separate bounded response test.

### 2D — writes and invitations (implemented; rollback/concurrency tests pending)
- Port each mutation as a separately reviewed atomic RPC or a transaction-capable server-side connection.
- Preserve role checks, audit event writes, unique constraints, token hashing, expiry, replay prevention and rollback semantics.
- Ownership transfer and TON proof/crediting paths are last and require explicit operational review.

## Current blockers / explicit non-actions

- Neon Data API/JWKS is not the selected path. The Neon Function uses a server-side Bot API token secret and a scoped PostgreSQL login.
- No database credentials have been retrieved or copied into Telegram Serverless.
- No Neon production branch, schema, role, grant, policy, key, or data was changed. On the isolated test branch only, a Neon Function was deployed, a scoped runtime connection was stored as a function secret, and a narrow `UPDATE(name,email,updated_at)` grant was applied to `bankster_runtime` for customer PATCH; the owner-to-runtime membership SET option was restored after the permission probe. No test-branch application data was changed.
- Dedicated Telegram Serverless B2B and TON testnet endpoint modules and the backfill task are in the branch. They are not deployed until the Neon Function Bot API token secret is provisioned and E2E validation passes.
- No BotFather URL, Render service, production app, or production database was changed.

## Acceptance criteria before enabling any B2B endpoint

1. Test-branch-only end-to-end request from a real Telegram initData payload through the Serverless endpoint and Neon Function to the fixed-purpose SQL function.
2. Telegram initData HMAC, auth_date expiry/future-skew, user ID and server-side Bot API token validation demonstrated; the token remains in Neon Function secrets.
3. Negative tests prove user A cannot read or mutate user B's organizations by changing request parameters or Telegram initData payload.
4. Existing RLS is preserved; every tenant-scoped transaction sets `app.current_organization_id` only after membership has been verified from the signed Telegram identity.
5. Every multi-step write is atomic and has rollback/concurrency tests.
6. Production rollout, secret provisioning, Neon configuration and BotFather changes are separately authorized.

