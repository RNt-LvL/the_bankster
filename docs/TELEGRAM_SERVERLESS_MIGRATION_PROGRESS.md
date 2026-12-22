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
