# Telegram Serverless migration progress

Date: 2026-12-23  
Branch: `migration/telegram-serverless`  
PR: [#57 — WIP Telegram Serverless migration](https://github.com/RNt-LvL/the_bankster/pull/57)

## Stage 1 — static Mini App

**Status: deployed**

- Existing Bankster React UI, styles, TON Connect provider and public assets are built with Vite into a static SPA.
- Mini App is hosted at https://app8830868593.tgcloud.ai/.
- Browser code no longer depends on Next.js API routes or Bankster cookie-session login.
- Verified Telegram profile and read-only TON account endpoints are deployed.
- The quote-refresh task is in the targeted deployed module set.
- CI validates the static output and smoke-tests the hosted app.
- Existing Next.js/Render app remains available as rollback.

## Stage 2 — backend implemented and isolated E2E-tested; Telegram cutover pending

### Neon Function vertical slice

- Neon Function `banksterapi`, deployment 25, is active on isolated test branch `br-gentle-salad-bgd000mg`, Node.js 24.
- `BANKSTER_DATABASE_URL` is a Neon Function secret containing a scoped `bankster_runtime_login` connection (LOGIN + NOBYPASSRLS, inherits `bankster_runtime`).
- The function independently verifies Telegram WebApp initData, checks auth-date freshness, rejects duplicate parameters and compares the signed user ID with the platform identity returned by the Telegram adapter.
- Health smoke executes `SELECT 1` through the scoped DB connection. Latest response: HTTP 200, `databaseReady: true`, build version 5.
- The isolated test branch currently has synthetic CI credentials in `TELEGRAM_BOT_TOKEN` and `TELEGRAM_TEST_BOT_TOKEN`, with `BANKSTER_ALLOW_TEST_INITDATA=true` and `BANKSTER_TEST_BRANCH_ID=br-gentle-salad-bgd000mg`. This test fallback is gated to the isolated branch. The real BotFather token is still not configured.

### B2B and TON routes

- Neon Function implements organizations, workspace GET/bootstrap POST, customers CRUD, invoices GET/create/void, members GET/role change/removal, audit JSON/CSV, invitations list/create/revoke/accept, ownership transfer, and TON testnet deposit observations/read/check routes.
- GitHub Actions run #164 (`51195309287`) passed the live isolated route smoke using signed synthetic Telegram identities. It covered tenant membership, role boundaries (owner/admin/accountant/viewer), CRUD, audit JSON/CSV, invitation acceptance/replay rejection, ownership transfer, and testnet observation persistence/read/check paths.
- The adapter rejects a successful Neon response if its verified Telegram user ID differs from the platform-verified `ctx.initData.user.id`.
- Testnet routes store unverified observations only; no testnet or mainnet ledger crediting was moved.

### Test-branch database hardening

Applied only to the isolated test branch (not production):
- `0021_atomic_member_role_updates.sql`: role changes use a fixed-purpose SECURITY DEFINER function.
- `0022_customer_update_rls_policy.sql`: adds tenant-scoped customer UPDATE policy; narrow column grants remain.
- `0023_preserve_invitation_attribution.sql`: invitation history references `app_users`, so accepted members can be removed without violating invitation FKs.
- RLS probes with the scoped login returned no tenant rows without tenant context. The repeatable synthetic fixture seed is in `tests/neon-live-fixture.sql` and is scoped to the isolated branch.

### Telegram Serverless endpoint modules and tasks

- Dedicated endpoint modules exist for all B2B routes and TON testnet routes, using `tgcloud/lib/bankster-api.js` to call Neon and compare the two identity sources.
- Those B2B/TON modules are **not deployed**. The real BotFather token is not configured in the Neon Function; the current secret is a synthetic CI-only value.
- `syncTonTestnetObservations` is refactored into a pure helper with unit tests for lock collisions, page continuation, cleanup and bounded retries. It is **not deployed**.
- `refreshTonMarketPrices` is included in the targeted deployed module set.
- The targeted Telegram push deliberately excludes unverified B2B/TON endpoints and the backfill task until real Telegram auth is configured.

## Validation

- GitHub Actions run #164 (`51195309287`) passed: syntax checks, complete test suite, TypeScript, Next.js rollback build, Vite build, Telegram CLI access check, targeted static deployment, hosted Mini App smoke, Neon health/DB smoke and isolated B2B/TON live route smoke.
- GitHub Actions run #136 (`51192615678`) passed the backfill task unit tests.
- Run #141 (`51193172666`) passed the platform/Neon identity comparison tests.
- No actual Telegram user's initData has yet been tested end-to-end through the Telegram Serverless adapter because the real BotFather token is not provisioned.

## Remaining Stage 2 work

1. Replace the synthetic `TELEGRAM_BOT_TOKEN` secret in the isolated Neon Function with the real Bankster BotFather token.
2. Targeted-deploy the B2B/TON Telegram endpoint modules and `syncTonTestnetObservations` task.
3. Verify a real Mini App request through Telegram Serverless and compare platform identity with Neon-verified identity.
4. Observe backfill task continuation with real Telegram-signed initData and test positive provider reconciliation.
5. Only after a separate rollout approval: plan production DB migration, BotFather URL change and production cutover.

## Safety / non-actions

- No production Neon schema, data, role, grant, policy, key or credential was changed.
- No production Render service, BotFather Mini App URL, production Mini App cutover, payment/deposit write path or ledger crediting was changed.
- No Neon production branch migration or Telegram Serverless DB schema migration was run.
- No full `tgcloud push` mirror was run.
- PR #57 remains draft/open and unmerged.
