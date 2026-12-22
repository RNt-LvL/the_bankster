# Stage 2 route and task migration status

Date: 2026-12-23  
Branch: `migration/telegram-serverless`

This inventory tracks the 19 original Next.js API route handlers. A route is counted as implemented only when its behavior, authorization, persistence semantics and tests exist. The isolated Neon Function has passed live route tests with a synthetic Telegram identity; that is not yet a real Telegram-user cutover.

| # | Existing route | Serverless target | Verified status |
|---:|---|---|---|
| 1 | `/api/auth/telegram` | Platform identity + `getTelegramProfile` | Replaced in the Mini App flow; Telegram Serverless supplies the verified user context. |
| 2 | `/api/auth/session` | Retired from Mini App flow | No cookie session endpoint is called by the Vite Mini App. |
| 3 | `/api/auth/logout` | Retired from Mini App flow | No Bankster cookie session exists in this flow; app-level revocation is not part of this migration slice. |
| 4 | `/api/b2b/audit` | B2B audit endpoint | GET JSON and bounded CSV export implemented and live-tested on isolated Neon branch. |
| 5 | `/api/b2b/organizations` | B2B organizations endpoint | GET implemented and live-tested on isolated Neon branch. |
| 6 | `/api/b2b/customers` | B2B customers endpoint | GET/POST/PATCH/DELETE implemented and live-tested; tenant RLS update policy and narrow column grants included in migrations. |
| 7 | `/api/b2b/invitations` | B2B invitations endpoint | GET/POST/DELETE implemented and live-tested, including revocation. |
| 8 | `/api/b2b/invitations/accept` | Invitation acceptance endpoint | POST uses fixed-purpose atomic SQL function; live-tested including one-time replay rejection. |
| 9 | `/api/b2b/invoices` | B2B invoices endpoint | GET/POST/PATCH implemented and live-tested, including voiding. |
| 10 | `/api/b2b/members` | B2B members endpoint | GET/PATCH/DELETE implemented and live-tested; role changes use a fixed-purpose SQL function. |
| 11 | `/api/b2b/ownership/transfer` | Ownership transfer endpoint | POST uses fixed-purpose atomic SQL function; live-tested in both transfer directions. |
| 12 | `/api/b2b/workspace` | Workspace read/bootstrap | GET/POST implemented and live-tested; bootstrap uses fixed-purpose atomic SQL function. |
| 13 | `/api/health/config` | Private operational diagnostic | Not exposed to Mini App. |
| 14 | `/api/health/database` | Private operational diagnostic | Not exposed to Mini App. |
| 15 | `/api/health/telegram` | Private operational diagnostic | Not exposed to Mini App. |
| 16 | `/api/ton/account` | `getTonAccount` | Read-only account lookup deployed; price refresh is handled by `refreshTonMarketPrices` task. |
| 17 | `/api/ton/testnet-deposits` | Testnet observation endpoint | GET/POST implemented and live-tested; writes idempotent observations and cursor only. Explicitly does not credit the ledger. |
| 18 | `/api/ton/testnet-observations` | Testnet observation endpoint | GET implemented and live-tested with tenant membership/RLS. |
| 19 | `/api/ton/testnet-observations/check` | Testnet provider check | POST validation and not-found paths live-tested. Positive provider-match reconciliation has a fixture-backed unit test; a live chain transaction is still required for end-to-end provider validation. No ledger credit. |

## Verified implementation

- Neon Function `banksterapi`, deployment 27, Node.js 24, is active on isolated Neon branch `br-gentle-salad-bgd000mg`.
- `/health` runs `SELECT 1` using the scoped runtime connection. The latest smoke returned HTTP 200 with `databaseReady: true`.
- An invalid initData probe returns HTTP 401. A signed synthetic test identity is accepted by the function.
- GitHub Actions run #173 (`51196173967`) passed the full isolated live smoke: B2B identity/tenant access, workspace, customers CRUD, invoices, member role permissions/removal, invitations and replay rejection, audit JSON/CSV, ownership transfer, and TON testnet observation routes.
- CI validation, TypeScript, Next.js rollback build, Vite build, Telegram CLI access check, hosted Mini App smoke and Neon health smoke all passed in that run.
- `tests/telegram-serverless-task.test.mjs` covers lock collision, page continuation, cleanup and bounded retry behavior; it passed in CI run #136 (`51192615678`).
- The adapter now rejects any successful Neon response whose independently verified Telegram ID differs from the platform-verified `ctx.initData.user.id`.

## Test-branch-only database migrations

The following migrations were applied only to Neon test branch `br-gentle-salad-bgd000mg`; they have not been applied to production:

- `0021_atomic_member_role_updates.sql`: role changes execute through a fixed-purpose SECURITY DEFINER function; the runtime login does not receive direct membership-role UPDATE.
- `0022_customer_update_rls_policy.sql`: adds the missing tenant-scoped UPDATE policy for customer edits, paired with the existing narrow column UPDATE grant.
- `0023_preserve_invitation_attribution.sql`: invitation creator/acceptor references point to `app_users`, not memberships, so removing an accepted member no longer violates invitation-history foreign keys.

The scoped runtime login is `bankster_runtime_login` (NOBYPASSRLS, inheriting the least-privilege `bankster_runtime` role). Its connection string is stored only as Neon Function secret `BANKSTER_DATABASE_URL`. Read-only RLS probes returned no tenant rows without a verified organization context. Synthetic fixture seed is documented in [tests/neon-live-fixture.sql](../tests/neon-live-fixture.sql); it is for the isolated branch only.

## Telegram secret and deployment gate

The isolated Neon Function currently has a synthetic CI token in `TELEGRAM_BOT_TOKEN` and `TELEGRAM_TEST_BOT_TOKEN`, with `BANKSTER_ALLOW_TEST_INITDATA=true` and an exact `BANKSTER_TEST_BRANCH_ID=br-gentle-salad-bgd000mg` match. This fallback is explicitly gated to that test branch. Replace `TELEGRAM_BOT_TOKEN` with the real BotFather token before live Telegram requests; never set the test flag in production.

The B2B/TON Telegram Serverless endpoint modules and `syncTonTestnetObservations` task are present in the branch but are **not deployed**. The targeted Telegram deployment currently includes only the static Mini App and the reviewed read-only profile/TON account modules plus the quote-refresh task. Do not deploy the B2B adapter against the synthetic token: real Telegram requests would fail HMAC verification.

Before real Mini App cutover:
1. Replace the test-only token with the actual BotFather token in the isolated Neon Function secret store (never in source or chat).
2. Deploy the B2B/TON endpoint modules and backfill task with a targeted push.
3. Run a real Telegram Mini App request and verify platform identity equals the independently verified Neon identity.
4. Test positive provider reconciliation and observe task continuation against real Telegram-signed initData.
5. Obtain separate approval before production DB migration, BotFather URL change, production cutover or ledger/payment changes.

## Background task rules

- Telegram Serverless tasks are at-most-once; retries are explicit, bounded and idempotent.
- `syncTonTestnetObservations` stores raw initData in private cache with a 24-hour TTL and sends only a random job ID through the task queue. The Neon Function re-verifies initData on every page.
- The task's logic is isolated in `tgcloud/lib/ton-testnet-sync-task.js` and unit-tested. It is not deployed until the real BotFather token is provisioned.
- `refreshTonMarketPrices` is part of the deployed targeted module set.
- Testnet observations are evidence only; no testnet observation may credit the ledger.

## Acceptance gate

Stage 2 is not complete until the real BotFather token replaces the synthetic test token, the B2B/TON endpoint modules and backfill task are deployed, actual Telegram-signed requests pass through the Telegram Serverless adapter, the positive reconciliation/task-continuation paths are observed, and a separate production rollout is approved. No production database/configuration change is implied by the successful isolated tests.
