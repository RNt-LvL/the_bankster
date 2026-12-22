# Telegram Serverless migration progress

Date: 2026-12-23
Branch: `migration/telegram-serverless`

## Stage 1 — static React Mini App: complete and deployed

- Added a Vite build under `miniapp-vite/` that mounts the existing React screen component, TON Connect provider, stylesheet and public assets. The existing Bankster screens and design are reused.
- Removed browser-side Next.js API calls and the cookie-session login/logout fallback from the static Mini App. Telegram identity uses the platform-verified `getTelegramProfile` endpoint; TON account reads use `getTonAccount`.
- Added a fixed allow-list frontend adapter for the B2B/testnet bridge. The matching backend dispatcher and secure Neon adapter are not implemented yet; those operations remain fail-closed.
- Configured Telegram Serverless static hosting with SPA fallback and immutable caching for hashed assets.
- Added CI validation for the existing tests, TypeScript, Next.js rollback build, Vite build, static output and Telegram CLI access.
- Targeted deployment published the static site plus only the reviewed read-only profile/TON modules. It did not mirror the entire cloud module set, run DB migrations, change BotFather, or modify Neon/Render.
- Hosted Mini App: https://app8830868593.tgcloud.ai/

### Latest deployment verification

Workflow run [#9](https://github.com/RNt-LvL/the_bankster/actions/runs/51176554278) completed successfully:
- `validate`: success
- `check-access`: success
- `deploy-static`: success
- Hosted HTTP smoke test: HTTP 200, expected root mount element present, JS asset path found and asset fetch succeeded.
- The targeted push reported that the current deployment already matched the requested files (no changes to deploy); the subsequent smoke test still verified the hosted HTML and JS asset.
- Vite reports a non-blocking large-chunk advisory: about 997 kB JavaScript / 334 kB gzip.

## Stage 2 — backend migration: security assessment in progress

- Reviewed the existing organization discovery and workspace routes, B2B request handlers, PostgreSQL repository, session authentication, bootstrap functions and tenant RLS policies.
- Added `docs/TELEGRAM_SERVERLESS_STAGE2_SECURITY_DESIGN.md` describing the verified code findings, trust boundary, migration order and acceptance criteria.
- Key blocker: current tenant RLS uses transaction-local `app.current_organization_id`; current repository relies on PostgreSQL transactions and a signed/active session cookie. A direct Neon Data API call does not automatically preserve either contract.
- The first backend candidate is read-only organization discovery using the Telegram Serverless verified user identity and the existing fixed-purpose SQL function. It must not be enabled until the server-side JWT signing, Neon JWKS/role mapping and cross-user negative tests are proven on an isolated test branch.
- Workspace bootstrap remains a separate atomic write. No B2B/testnet endpoint has been exposed or deployed.

## Implemented Serverless read-only modules

- `getTelegramProfile`: identity is derived only from Telegram's platform-verified `ctx.initData.user`; returned profile fields are allow-listed.
- `getTonAccount`: read-only TONAPI integration validates the requested wallet address and returns bounded transaction summaries, TON balance, verified USDT jetton balance and optional USD quotes. It does not sign, transfer, credit or settle funds.
- V8-compatible TON address normalization and pure response parsers have focused tests.

## Not migrated / unchanged

- The Next.js app remains the rollback/reference app; the Telegram-hosted Mini App is the static Vite build.
- The existing 19 Next.js API routes have not been ported wholesale. B2B and testnet bridge operations remain unavailable until each route passes its security gate.
- TON proof verification remains in the external Go service.
- BotFather's configured Mini App URL has not been changed.
- No Neon schema, role, grant, policy, key, credential or data has been changed.
- No Render service, production app, payment/deposit write path or production database has been changed.
- PR #57 remains draft/open and unmerged.

## Next implementation gates

1. Prove a least-privilege Neon HTTPS/JWT integration on an isolated test branch, without exposing credentials to the browser.
2. Port organization discovery as the first read-only backend slice; test invalid/expired/tampered JWTs, membership filtering and cross-user denial.
3. Port workspace bootstrap as one atomic RPC and test concurrency/owner invariants.
4. Port other read-only routes individually, with field minimization, pagination, role checks and cross-tenant negative tests.
5. Port mutations only as separately reviewed atomic operations with rollback, replay, authorization and audit tests.
6. Keep production database/configuration changes, BotFather cutover, Render changes and PR merge behind separate explicit approval.


## Stage 2 — implementation started; not complete

- Added `tgcloud/lib/authorization.js`: platform-context identity extraction, strict organization selector validation, and explicit owner/admin/accountant/viewer permission matrix. Membership and role are required to come from a trusted server-side repository lookup; caller-supplied identity/role are never used.
- Added `tests/serverless-authorization.test.ts` for identity spoofing, malformed IDs, membership resolution and role separation. The existing CI workflow now includes this test through `npm test`.
- Added `tgcloud/tasks/refreshTonMarketPrices.js`; TON/USDT quote refresh is now an asynchronous Serverless task using the platform cache. `getTonAccount` reads cached quotes and enqueues a bounded refresh rather than waiting on CoinGecko in the foreground request.
- Updated the GitHub Actions workflow to include the new authorization tests and targeted deployment of the quote-refresh task alongside the already-reviewed read-only TON modules.
- Added `docs/TELEGRAM_SERVERLESS_STAGE2_ROUTE_STATUS.md`, which tracks all 19 existing route handlers and defines what counts as a real port.

### Stage 2 blockers

- The Serverless runtime has its own persistent SQLite database; the existing Bankster B2B repository is PostgreSQL-specific and relies on transaction-local RLS context. No verified Neon bridge or production data migration is available yet.
- B2B route handlers, invitations, workspace bootstrap, membership changes, ownership transfer, and persisted TON observations are **not ported**. The new role helper is a security foundation, not a substitute for the database membership lookup.
- Auth cookie endpoints are intended to be retired in favor of platform-verified per-call identity; health probes remain private operational functions rather than public Mini App endpoints.
- The task runtime is at-most-once with no automatic retries. Only the idempotent public market-quote refresh has been moved so far. TON observation backfill/reconciliation tasks remain to be designed with durable cursors and idempotent writes.
- No Neon schema/data/configuration, production credentials, BotFather settings, or Render service have been changed. No full Serverless module mirror or database migration has been run.

Stage 2 remains in progress. Do not mark the 19-route migration complete until each route is implemented or explicitly retired, tests pass, and required tasks are verified end-to-end.
