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
- The selected bridge is a transaction-capable Neon Function. The Mini App passes raw Telegram `initData` through a Telegram Serverless endpoint; Neon independently verifies its HMAC using a Bot API token held only in a Neon Function secret. The endpoint compares the returned ID with platform-verified `ctx.initData.user.id`. B2B handlers for organizations, workspace, customers, invoices, members, JSON audit, invitations, invitation acceptance and ownership transfer, plus TON testnet deposits/observations/provider checks, are implemented in the branch and deployed in Neon Function version 9 on the isolated test branch. They are not yet exposed through Telegram Serverless.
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
- No Neon production schema, role, grant, policy, key, credential or data has been changed. On the isolated test branch only, a scoped `bankster_runtime_login` connection is held as a Neon Function secret, the `banksterapi` Neon Function was deployed. No test-branch schema or application data was changed.
- No Render service, production app, payment/deposit write path or production database has been changed.
- PR #57 remains draft/open and unmerged.

## Next implementation gates

1. Complete end-to-end organization discovery with a real Telegram initData payload and the test-branch Neon Function secret; keep all credentials server-side.
2. Validate organization discovery against real Telegram initData, including tampered/expired payloads, membership filtering and cross-user denial.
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

- The Serverless runtime has its own persistent SQLite database; the existing Bankster B2B repository is PostgreSQL-specific and relies on transaction-local RLS context. A Neon Function bridge and organization-discovery code slice now exist on the isolated test branch; live Telegram-authenticated verification and remaining routes are still outstanding.
- B2B code now includes writes, invitation workflows, workspace bootstrap, membership changes and ownership transfer. Mainnet deposit/ledger crediting remains **not ported**; B2B and TON testnet methods have not passed live Telegram end-to-end testing. The new role helper is a security foundation, not a substitute for the database membership lookup.
- Auth cookie endpoints are intended to be retired in favor of platform-verified per-call identity; health probes remain private operational functions rather than public Mini App endpoints.
- The task runtime is at-most-once with no automatic retries. Only the idempotent public market-quote refresh has been moved so far. TON observation backfill/reconciliation tasks remain to be designed with durable cursors and idempotent writes.
- No Neon production schema/data/configuration, production credentials, BotFather settings, or Render service have been changed. Isolated test-branch function/secret/role membership changes are documented above. No full Serverless module mirror or database migration has been run.

Stage 2 remains in progress. Do not mark the 19-route migration complete until each route is implemented or explicitly retired, tests pass, and required tasks are verified end-to-end.


### Neon Function vertical slice — deployed to isolated test branch

- Region confirmed: `aws-eu-central-1`, supported by Neon Functions.
- Deployed Node.js 24 function `banksterapi` on branch `br-gentle-salad-bgd000mg` (not production).
- Added independent Telegram WebApp initData HMAC verification with freshness, duplicate-parameter and malformed-user checks. Sixteen focused Node tests (Telegram signature, B2B validation, role permissions and TON testnet parsing) passed locally.
- Added `POST /v1/b2b/dispatch` for all B2B route methods except audit CSV export and for TON testnet deposit/observation routes. Read paths resolve membership before setting tenant context and querying under RLS. Mutations re-check actor role inside the transaction, write audit records atomically, and use fixed-purpose SQL functions for workspace bootstrap, invitation acceptance, ownership transfer and testnet observation persistence.
- Function uses a dedicated `bankster_runtime_login` connection, stored as write-only Neon Function secret `BANKSTER_DATABASE_URL`; the login is NOBYPASSRLS and inherits the existing narrowly granted runtime role. The connection was tested directly against the isolated branch; RLS returned zero organizations with no tenant context and for a non-existent tenant selector.
- Added dedicated `tgcloud/endpoints/` modules for each B2B route plus the shared `tgcloud/lib/bankster-api.js` adapter. The Mini App calls the dedicated endpoint name. The adapter checks platform-verified identity against the Neon Function's independently verified identity and leaves TON observation/deposit routes fail-closed until implemented.
- Updated `lib/serverless-api.ts` to forward raw Telegram `initData` to the Serverless endpoint; the raw string is never treated as trusted until the Neon Function verifies it.
- **Still blocked:** `TELEGRAM_BOT_TOKEN` has not been provisioned as a Neon Function secret. Until then the organizations route fails closed with 503. The Telegram adapter is not deployed, and no live Telegram-authenticated organization request has passed end-to-end.
- Latest GitHub Actions run for Stage 2 commits is still not visible/confirmed. Stage 1 workflow success does not validate these changes.
