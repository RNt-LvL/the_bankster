# Stage 2 route and task migration status

Date: 2026-12-23
Branch: `migration/telegram-serverless`

This document tracks the 19 Next.js API route handlers from `docs/TELEGRAM_SERVERLESS_ROUTE_INVENTORY.md`. A route is **ported** only when its behavior, authorization, persistence semantics and tests exist in Serverless. A placeholder or a `503` guard is not counted as a port.

| # | Existing route | Serverless target | Status |
|---:|---|---|---|
| 1 | `/api/auth/telegram` | Platform identity + `getTelegramProfile` | Replaced in the Mini App flow; legacy Next.js handler retained only for rollback |
| 2 | `/api/auth/session` | Retired from Mini App flow | No cookie session endpoint is called; platform identity is per endpoint call |
| 3 | `/api/auth/logout` | Retired from Mini App flow | No Bankster cookie session exists in the Serverless flow; app-level revocation remains a separate future feature |
| 4 | `/api/b2b/audit` | B2B audit endpoint | JSON GET and bounded CSV export implemented in Neon Function source (deployment pending) on test branch; adapter not enabled pending secret/E2E tests |
| 5 | `/api/b2b/organizations` | B2B organizations endpoint | GET implemented in Neon Function source (deployment pending); adapter not enabled pending `TELEGRAM_BOT_TOKEN` secret and E2E tests |
| 6 | `/api/b2b/customers` | B2B customers endpoint | GET/POST/PATCH/DELETE implemented in Neon Function source; deployment pending; narrow customer UPDATE grant is in migration 0008 and applied only to test branch; no E2E validation yet |
| 7 | `/api/b2b/invitations` | B2B invitations endpoint | GET/POST/DELETE implemented in Neon Function source on test branch; no E2E validation yet |
| 8 | `/api/b2b/invitations/accept` | Invitation acceptance endpoint | POST calls fixed-purpose atomic SQL function in Neon Function source (deployment pending); no E2E validation yet |
| 9 | `/api/b2b/invoices` | B2B invoices endpoint | GET/POST/PATCH implemented in Neon Function source (deployment pending) on test branch; no E2E validation yet |
| 10 | `/api/b2b/members` | B2B members endpoint | GET/PATCH/DELETE implemented in Neon Function source (deployment pending) on test branch; no E2E validation yet |
| 11 | `/api/b2b/ownership/transfer` | Ownership transfer endpoint | POST calls fixed-purpose ownership-transfer SQL function in Neon Function source (deployment pending); requires E2E/concurrency tests and separate operational approval |
| 12 | `/api/b2b/workspace` | Workspace read/bootstrap | GET/POST implemented in Neon Function source (deployment pending); POST calls atomic workspace bootstrap function; no E2E validation yet |
| 13 | `/api/health/config` | Private operational diagnostic | Not exposed to Mini App |
| 14 | `/api/health/database` | Private operational diagnostic | Not exposed to Mini App |
| 15 | `/api/health/telegram` | Private operational diagnostic | Not exposed to Mini App |
| 16 | `/api/ton/account` | Existing `getTonAccount` | Read-only account lookup exists; quote refresh moved to task |
| 17 | `/api/ton/testnet-deposits` | Testnet observation endpoint(s) | GET/POST implemented in Neon Function source (deployment pending); POST persists idempotent observations and cursor atomically; background task continues historical pages. No ledger credit. E2E/token gate remains. |
| 18 | `/api/ton/testnet-observations` | Testnet observation endpoint | GET implemented in Neon Function source (deployment pending) with membership check and RLS. E2E/token gate remains. |
| 19 | `/api/ton/testnet-observations/check` | Testnet provider check endpoint | POST implemented in Neon Function source (deployment pending); provider match is recorded as evidence only, not finality proof or credit. E2E/token gate remains. |

## Implemented in this slice

- `tgcloud/lib/authorization.js` reads identity exclusively from `ctx.initData.user.id`.
- The role matrix is explicit:
  - owner: read, manage customers, manage invoices, manage members, transfer ownership;
  - admin: read, manage customers, manage invoices, manage members;
  - accountant: read, manage invoices;
  - viewer: read only.
- Organization IDs are validated as selectors. The repository must resolve membership and role server-side; caller-supplied user IDs and roles are ignored.
- `tests/serverless-authorization.test.ts` covers verified identity, all four roles, malformed selectors, server-side membership lookup and denied membership.
- `tgcloud/endpoints/` now contains dedicated modules for B2B routes and TON testnet deposits/observations/check. Each calls the shared `tgcloud/lib/bankster-api.js` adapter; the Mini App calls the dedicated endpoint name.
- `tgcloud/tasks/syncTonTestnetObservations.js` continues historical testnet observation backfill one page per task, re-enqueueing itself with bounded provider-error retries. It stores raw initData in private Serverless cache with a 24-hour TTL and passes only a random job ID through the task queue; the Neon Function re-verifies it on every page.
- `tgcloud/tasks/refreshTonMarketPrices.js` refreshes public TON/USDT quotes asynchronously into short-lived Serverless cache.
- `getTonAccount` now reads cached quotes and enqueues the task with a short cache lock instead of making the quote provider call in the Mini App request path.
- The CI workflow runs the Telegram signature, B2B validation/role and TON parser tests; it deploys the quote-refresh and testnet backfill tasks with the existing read-only TON endpoint.

## Neon Function vertical slice

Neon Function deployment 11 failed at runtime load (`Dynamic require of "events" is not supported`). CI now builds a CommonJS bundle to preserve native Node `require`; redeployment and health smoke test are pending. Authenticated E2E remains blocked by the missing `TELEGRAM_BOT_TOKEN` secret and test-data isolation. It uses a dedicated NOBYPASSRLS login inherited from `bankster_runtime`, independently verifies raw Telegram `initData` with a write-only `TELEGRAM_BOT_TOKEN` secret, and implements B2B route methods plus TON testnet observation methods. The database URL is held as a Neon Function secret, not in the Telegram runtime or browser. The Telegram Serverless adapter and frontend contain dedicated forwarding modules for all B2B and TON testnet routes, but those endpoint modules are not deployed because `TELEGRAM_BOT_TOKEN` is not provisioned. The backend code is deployed to the isolated branch, but no authenticated route cutover is complete.

## Storage feasibility decision

See [Telegram Serverless storage feasibility decision](./TELEGRAM_SERVERLESS_STORAGE_DECISION.md). A read-only inspection of the isolated Neon test branch confirmed that the B2B model relies on relational invariants (organization-scoped memberships, composite customer/invoice relationships, unique invitation hashes, expiry and audit relationships). The official Serverless SDK documents SQLite without foreign keys and individual statement operations, but no multi-statement transaction API. Therefore a direct SQLite port would not preserve the current guarantees for invitation acceptance, workspace bootstrap, ownership transfer, audit writes or deposit/ledger workflows. No schema migration was run.

## Why the remaining routes are not marked ported

Telegram Serverless has its own persistent SQLite database and SDK. The existing Bankster B2B repository is PostgreSQL-specific and relies on multi-statement transactions and transaction-local tenant RLS context. The Neon Function implements the B2B and TON testnet route methods on the isolated test branch. The remaining acceptance work is live Telegram end-to-end testing, concurrency/rollback tests, deployment of the dedicated Telegram endpoint modules after the Bot API token secret is provisioned, and observing the background task. The Telegram adapter is not deployed because the Bot API token secret is not provisioned.

The three auth cookie routes are replaced by platform-verified per-call identity. The Telegram endpoint compares the platform identity with the identity independently verified by the Neon Function; raw client `initData` is never trusted without HMAC verification. The three health probes are operational endpoints and should not be exposed as user-facing Mini App methods.

## Background task rules

- Tasks run at most once and have no automatic retry. Any retry must be explicit, bounded and idempotent.
- Long-running observation backfills should enqueue the next bounded page with a cursor, and persist the cursor and deduplication key atomically before continuing.
- Never enqueue payment/deposit crediting work based only on an observed testnet transaction.
- No schedule block is added until the intended recurring workload and UTC cadence are established. A full push is required to deploy schedules and mirrors the complete module set, so this migration continues using targeted module pushes only.

## Acceptance gate

Stage 2 is complete only when all 19 route dispositions are implemented (including explicit retirements for auth and private health routes), role tests pass, every persistent operation has a proven transaction/isolation model, all required tasks and retry paths are deployed and observed, and end-to-end tests pass. No production database/configuration change is implied by code completion.
