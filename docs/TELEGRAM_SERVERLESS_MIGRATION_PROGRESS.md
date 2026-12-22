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
- CI validates the static output and smoke-tests the hosted app.
- Existing Next.js/Render app remains available as rollback.

## Stage 2 — implementation in progress; not complete

### Backend implemented on isolated Neon test branch

- Node.js 24 Neon Function `banksterapi`, failed deployment attempt 10 (deployment 3 remains active), on branch `br-gentle-salad-bgd000mg` (not production).
- Independent Telegram WebApp initData HMAC verification, auth-date freshness checks, duplicate-parameter rejection and constant-time signature comparison.
- Dedicated `bankster_runtime_login` connection stored as write-only Neon Function secret `BANKSTER_DATABASE_URL`; login is NOBYPASSRLS and inherits only the narrowly granted runtime role.
- B2B methods implemented: organizations, workspace GET/bootstrap POST, customers CRUD, invoices GET/create/void, members GET/role change/removal, audit JSON/CSV, invitations list/create/revoke/accept and ownership transfer.
- TON testnet methods implemented: inbound-transfer lookup, tenant-scoped observation history, idempotent observation persistence/cursor update, and provider reconciliation checks. They only store unverified evidence; they never credit the ledger.
- Tenant context is set transaction-locally only after resolving membership for the independently verified Telegram identity. Mutations re-check actor role in the transaction and write audit events atomically. Workspace bootstrap, invitation acceptance, ownership transfer and observation persistence use fixed-purpose SQL functions.
- Narrow `UPDATE(name,email,updated_at)` grant for customer PATCH was applied on the test branch and added as migration `0008_b2b_customer_update_grant.sql`; it has not been applied to production.
- RLS checks with the scoped login returned no organizations without tenant context or with a non-existent tenant selector.

### Telegram Serverless modules and tasks

- Dedicated endpoint modules exist in `tgcloud/endpoints/` for all B2B methods and TON testnet routes, using `tgcloud/lib/bankster-api.js` to call Neon and compare the function's verified Telegram ID with platform-verified `ctx.initData.user.id`.
- Those B2B/TON endpoint modules are **not deployed** because the Neon Function secret `TELEGRAM_BOT_TOKEN` has not been provisioned.
- `refreshTonMarketPrices` is deployed as a Serverless task. `syncTonTestnetObservations` is deployed; the latest cache-based job-ID revision is awaiting the current targeted workflow deployment.
- The backfill task stores raw initData in private Serverless cache with a 24-hour TTL and passes only a random job ID through the task queue. The Neon Function re-verifies initData on every page. Provider retries are explicit and bounded because Serverless tasks are at-most-once.

### Route disposition

All 19 original routes have a documented disposition in [the route status inventory](./TELEGRAM_SERVERLESS_STAGE2_ROUTE_STATUS.md):

- 3 cookie-auth routes are replaced/retired in the Mini App flow by per-call platform-verified identity.
- 9 B2B routes have implementations in the isolated Neon Function.
- 3 health probes remain private operational endpoints and are not exposed to the Mini App.
- 4 TON routes have read-only/testnet observation implementations; no ledger crediting was moved.

This is not yet a completed migration: code/deployment groundwork does not count as a port until end-to-end authorization, tenant isolation, transaction and task behavior are verified.

## Validation

- 16 focused Node tests cover Telegram signature verification, B2B input validation, role permissions and TON testnet parsing.
- GitHub Actions run `51183959439` (run #88) succeeded: module syntax checks, complete test suite, TypeScript check, Next.js rollback build, Vite build, Telegram CLI access check, targeted static deployment and hosted HTTP smoke test.
- A subsequent run is validating the latest private-cache task revision and targeted task deployment.
- Neon Function deployment 11 failed at runtime load (`Dynamic require of "events" is not supported`). CI is being changed to emit a CommonJS bundle that preserves native Node `require`; redeployment and health smoke test are pending. Authenticated E2E remains blocked by the missing `TELEGRAM_BOT_TOKEN` secret and test-data isolation.
- No real Telegram initData end-to-end request has passed yet.

## Blocking item

The Neon Function secret `TELEGRAM_BOT_TOKEN` is not provisioned. Without it, authenticated function calls fail closed with 503. Before adding it, the test branch must be confirmed to contain only approved test data (it may be a snapshot). Do not paste the token into chat or source code. Follow [the secret setup runbook](./TELEGRAM_SERVERLESS_SECRET_SETUP.md) after data classification. Then deploy the B2B/TON endpoint modules and run live Telegram E2E, cross-tenant, mutation rollback/concurrency and background-task tests.

## Safety / non-actions

- No production Neon schema, data, role, grant, policy, key or credential was changed.
- No production Render service, BotFather Mini App URL, production Mini App cutover, payment/deposit write path or ledger crediting was changed.
- No Neon production branch migration or Serverless DB schema migration was run.
- No full `tgcloud push` mirror was run.
- PR #57 remains draft/open and unmerged.
