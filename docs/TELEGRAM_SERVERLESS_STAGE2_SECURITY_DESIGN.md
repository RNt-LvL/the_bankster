# Stage 2 backend migration — security design and implementation gate

Date: 2026-12-23
Branch: `migration/telegram-serverless`
Status: assessment and implementation contract; no backend routes enabled.

## Decision

Do not port the existing Next.js B2B handlers directly into Telegram Serverless yet. The current backend is not a collection of stateless CRUD calls: it depends on a verified session cookie, PostgreSQL transactions, and transaction-local tenant context. The new Mini App identity source is Telegram Serverless' platform-verified `ctx.initData.user`. Those trust and execution models must be joined deliberately.

The first backend slice should be **organization discovery only**. Customer, invoice, member, invitation, audit, workspace bootstrap and TON observation routes remain unavailable until the relevant gates below pass.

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

## Required trust boundary

- Identity input: only `ctx.initData.user.id` from Telegram Serverless verified context. Never accept a Telegram ID from JSON, query parameters, `initDataUnsafe`, or browser storage.
- Organization input: a requested organization ID is a selector only. The backend must prove membership for the verified Telegram identity on every request.
- Data access: use a narrowly scoped server-side adapter and reviewed SQL functions. No owner, migrator, BYPASSRLS or service credential may reach the browser.
- Errors: fail closed with generic errors; do not leak SQL errors, credentials, membership existence across tenants, or internal diagnostics.
- Caching: authenticated responses are `no-store`.
- Mutations: preserve transaction atomicity in a single database transaction/RPC; writes stay disabled until replay, authorization, tenant-isolation and rollback tests pass.

## Stage 2 implementation sequence

### 2A — organization discovery (first candidate)
- Establish the exact Telegram Serverless verified-context contract in a server endpoint.
- Establish how a short-lived, least-privilege Neon JWT is signed and rotated without exposing the signing key.
- Verify Neon Data API/JWKS configuration and role/claim mapping on an isolated test branch only.
- Make the server-side adapter call the existing fixed-purpose `list_telegram_user_organizations` function, with the Telegram ID sourced exclusively from verified context.
- Test no identity, malformed identity, non-member identity, multiple memberships, tampered JWT, expired JWT, wrong role, and cross-user negative cases.
- Keep organization bootstrap POST separate; do not auto-create organizations as a side effect of a read.

### 2B — workspace bootstrap
- Only after 2A passes, port `ensure_telegram_workspace` as a single atomic RPC.
- Verify concurrent first-login behavior and owner/membership invariant on the test branch.
- Confirm that a browser-supplied organization ID cannot affect the organization created or returned.

### 2C — read-only B2B
- Port organizations/audit/members/customers/invoices reads one at a time.
- For each, prove membership and role filtering, field minimization, pagination/limits, no-store and cross-tenant denial.
- Audit CSV export requires a separate bounded response test.

### 2D — writes and invitations
- Port each mutation as a separately reviewed atomic RPC or a transaction-capable server-side connection.
- Preserve role checks, audit event writes, unique constraints, token hashing, expiry, replay prevention and rollback semantics.
- Ownership transfer and TON proof/crediting paths are last and require explicit operational review.

## Current blockers / explicit non-actions

- Neon Data API/JWKS and signing-key design have not been configured or verified.
- No database credentials have been retrieved or copied into Telegram Serverless.
- No Neon branch, schema, role, grant, policy, key, or data was changed.
- No Serverless backend dispatcher was deployed; B2B routes remain fail-closed.
- No BotFather URL, Render service, production app, or production database was changed.

## Acceptance criteria before enabling any B2B endpoint

1. Test-branch-only end-to-end request from verified Telegram context to the fixed-purpose SQL function.
2. JWT signature, issuer/audience, expiry, role and subject validation demonstrated; signing material remains server-side.
3. Negative tests prove user A cannot read or mutate user B's organizations by changing request parameters or JWT claims.
4. Existing RLS is preserved or replaced only with reviewed claim-based policies that have equivalent or stronger tenant isolation.
5. Every multi-step write is atomic and has rollback/concurrency tests.
6. Production rollout, secret provisioning, Neon configuration and BotFather changes are separately authorized.

