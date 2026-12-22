# Telegram Serverless migration progress

Date: 2026-12-23
Branch: `migration/telegram-serverless`

## Implemented

- Added `tgcloud/endpoints/getTelegramProfile.js`. It reads identity only from Telegram's platform-verified `ctx.initData.user`, never from request input.
- Added a profile sanitizer that allow-lists only minimal Telegram profile fields.
- Added `lib/telegram-serverless.ts`, a typed Promise wrapper around the official `Telegram.WebApp.Serverless.call` callback API, plus strict validation of the returned `telegramUserId`.
- Updated the existing Bankster UI to prefer the platform Serverless identity endpoint when the bridge is available; the current server-verified Next.js cookie flow remains as a transitional fallback only when Serverless is absent.
- Added focused tests for profile sanitization and client callback/error handling.
- Added a manual GitHub Actions workflow that runs tests and TypeScript checks before the read-only Telegram CLI fetch.

- Added `docs/TELEGRAM_SERVERLESS_ROUTE_INVENTORY.md` with all 19 existing API routes, HTTP methods, risk grouping and a staged porting order. No route has been exposed or deployed.

- Added `tgcloud/endpoints/getTonAccount.js`: a read-only TONAPI integration that derives caller identity from the verified Serverless context, validates the requested wallet address, and returns the TON balance, bounded transaction summaries, verified USDT jetton balance and optional USD quotes. It does not submit transactions or credit funds.
- Added V8-compatible TON address normalization and pure response parsers with tests for raw/friendly address validation, balance parsing, bounded history mapping, USDT master verification and market-price validation.
- Updated the main Bankster UI to call `getTonAccount` through Telegram Serverless when available; the existing Next.js route remains a compatibility fallback for the current Render deployment. The new endpoint has not been deployed, so the Serverless path requires a future reviewed deployment before it can serve production traffic.


- Reviewed the existing B2B organization discovery, workspace selection, audit read path, repository authorization service, PostgreSQL transaction wrapper and tenant RLS policies. Added `docs/B2B_SERVERLESS_READ_ONLY_GATE.md` with the exact current authorization contract, the unsafe Data API gap, a least-privilege first-slice design and a cross-tenant negative-test matrix. No B2B endpoint was exposed because the required secure Neon transport/JWT claim design is not yet proven.


## Stage 1 — static React Mini App

- Added a separate Vite build under `miniapp-vite/` that mounts the existing React screen component, TON Connect provider, complete existing stylesheet and public brand assets. The existing screen source and design are reused rather than recreated.
- The Vite build writes the static bundle to repository-root `dist/`; `tgcloud.jsonc` configures Telegram Serverless static hosting with SPA fallback and immutable caching for hashed assets.
- Removed browser calls to Next.js API routes and the cookie-session login/logout fallback from the static UI. Telegram identity now requires the platform-verified `getTelegramProfile` endpoint; TON account reads require `getTonAccount`.
- Added a fixed allow-list adapter that routes the existing B2B and testnet UI operations through the `banksterApi` Serverless bridge contract. Added tests for every route mapping and rejection of unknown paths. The actual B2B/testnet server operations are not yet implemented; these screens remain visible and fail closed until the later backend stage.
- Added a GitHub Actions validation/deployment workflow. It builds the existing rollback app and Vite static app, runs the test suite/type-check, verifies no frame-blocking headers are emitted, checks Telegram CLI access, then uses a targeted `tgcloud push` for `dist/` and only the already-reviewed read-only profile/TON modules. It does not perform a full module mirror, database migration or BotFather URL change.
- Static deployment will occur only after the workflow completes successfully. No claim of deployment or build success is made before that run is observed.

## Stage 1 — completed and deployed

- The existing React UI is built as a static Vite Mini App, retaining the current page component, stylesheet, TON Connect provider and public brand assets.
- Validation workflow succeeded on commit `b482eda65f32cae9c34765efcf004c353f27d9b8`: existing tests, TypeScript check, Next.js rollback build, Vite production build and static-output checks all passed.
- Telegram Serverless CLI access check passed.
- Targeted deployment succeeded. The CLI reported `Done in 1.6s` and published the static site plus only the reviewed read-only profile/TON modules.
- Hosted Mini App URL: https://app8830868593.tgcloud.ai/
- The deployment was targeted (static `dist/` plus the profile/TON files), not a full cloud-module mirror. It did not run database migrations or change BotFather's configured Mini App URL.
- The Vite bundle currently emits a large-chunk advisory (about 997 kB JS / 334 kB gzip); the production build succeeds. Further code-splitting is a performance follow-up, not a deployment blocker.
- The B2B/testnet UI now calls the fixed `banksterApi` Serverless bridge contract, but the matching backend dispatcher and secure Neon adapter belong to the next backend stage. Those data operations are not yet active on the hosted build.

## Not migrated yet

- The Next.js frontend is still the active app. It has not been converted to a static Vite build. An isolated plain-HTML prototype exists in `miniapp-prototype/`; it calls `getTelegramProfile` and renders only the allow-listed response. It is not wired into hosting or deployment.
- The 19 Next.js API routes have not been ported.
- No Neon access adapter has been implemented. The current backend uses the Node `postgres` driver and transaction-scoped PostgreSQL RLS context. A least-privilege HTTPS adapter/bridge must be proven before B2B endpoints can move.
- TON proof verification remains in the external Go service.
- No Telegram deployment, Serverless database migration, BotFather URL/webhook change, Render change, or production database operation has been performed.

## Next implementation gates

1. Run focused tests, the existing test suite, type-check, and build in CI.
2. Expand the isolated Mini App prototype into the real static frontend, preserving the existing Bankster UI and replacing cookie-based browser auth with Serverless endpoint calls. Configure `static.source` only after the full deployment module set is reconciled.
3. Prove a secure HTTPS Neon integration preserving transaction boundaries and RLS.
4. Port read-only endpoints, then B2B writes after cross-tenant and authorization tests.
5. Integrate TON read-only observations without changing proof verification or deposit-credit controls.
6. Only after CI and end-to-end acceptance, request explicit approval for deployment and cutover.
