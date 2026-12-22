# Bankster Neon API — Stage 2 vertical slice

This function is deployed only to the isolated Neon test branch:

- Project: `rough-smoke-39343281`
- Branch: `br-gentle-salad-bgd000mg`
- Slug: `banksterapi`
- URL: `https://br-gentle-salad-bgd000mg-banksterapi.compute.c-9.eu-central-1.aws.neon.tech`
- Runtime: Node.js 24
- Active deployment: 19

## Implemented routes

`POST /v1/b2b/dispatch` accepts a raw Telegram WebApp initData string, a route key, HTTP method, query and body. Implemented route keys:

- `b2bOrganizations`
- `b2bWorkspace`
- `b2bCustomers`
- `b2bInvoices`
- `b2bMembers`
- `b2bAudit` (JSON and bounded CSV)
- `b2bInvitations`
- `b2bAcceptInvitation`
- `b2bTransferOwnership`
- `tonTestnetDeposits` (GET/POST)
- `tonTestnetObservations` (GET)
- `tonTestnetObservationCheck` (POST)

The function:

1. Independently verifies Telegram's signed initData using `TELEGRAM_BOT_TOKEN` stored as a Neon Function secret.
2. Rejects duplicate parameters, malformed signatures, expired auth_date, excessive future skew and malformed user objects.
3. Uses only the user ID from the verified signed payload.
4. Connects using `BANKSTER_DATABASE_URL`, a dedicated NOBYPASSRLS test-branch login inherited from the non-login `bankster_runtime` role. It does not use the owner URL.
5. Resolves organization membership through the fixed-purpose `public.list_telegram_user_organizations(bigint)` function before setting tenant context.
6. Reads and mutates tenant tables inside PostgreSQL transactions with `app.current_organization_id` set only after membership verification; existing RLS remains active.
7. Re-checks actor roles in the transaction and writes audit events atomically. Workspace bootstrap, invitation acceptance, member-role changes, ownership transfer and testnet observation/cursor writes use fixed-purpose SQL functions.
8. Returns successful responses with `Cache-Control: no-store` and the verified Telegram ID for the Serverless adapter to compare with `ctx.initData.user.id`.

## Isolated test-branch secrets and schema

- `BANKSTER_DATABASE_URL` is a write-only Neon Function secret containing the scoped `bankster_runtime_login` connection string.
- `TELEGRAM_BOT_TOKEN` currently contains a synthetic placeholder, not the real Bankster bot token.
- `TELEGRAM_TEST_BOT_TOKEN` contains the synthetic CI token; `BANKSTER_ALLOW_TEST_INITDATA=true` plus exact `BANKSTER_TEST_BRANCH_ID=br-gentle-salad-bgd000mg` enables that fallback only on this isolated test branch. Production must not set either test-only variable.
- Migrations `0021_atomic_member_role_updates.sql`, `0022_customer_update_rls_policy.sql`, and `0023_preserve_invitation_attribution.sql` have been applied only to this test branch.
- Synthetic live-smoke fixtures are reproducible from `tests/neon-live-fixture.sql`; run it only against this isolated branch.
- No production Neon schema, data, role, grant, policy or secret was changed.

## Verified tests

GitHub Actions run #138 (`51192957696`) passed the isolated live route smoke with signed synthetic Telegram identities. It covered B2B tenant membership, role boundaries, workspace bootstrap, customer CRUD, invoice creation/voiding, member role changes/removal, invitation creation/acceptance/replay rejection/revocation, JSON/CSV audit, ownership transfer, and TON testnet observation sync/read/check paths.

The function health endpoint executes `SELECT 1` through the scoped DB connection and returns HTTP 200 only when the database is reachable. The invalid-initData probe returns HTTP 401. These checks do not substitute for a real Telegram Mini App request.

## Remaining cutover gate

Before the Telegram Serverless adapter can be deployed, replace the synthetic test-only `TELEGRAM_BOT_TOKEN` with the actual BotFather token in the isolated Neon Function secret store. Then deploy the B2B/TON endpoint modules and the backfill task using a targeted push, and run a real Mini App request through Telegram Serverless. Do not put the token in source, the browser bundle, GitHub artifacts or chat.

The backfill task is unit-tested but not deployed. Positive provider-match reconciliation still needs a fixture-backed test. Testnet observations remain unverified evidence only; they never credit the ledger.
