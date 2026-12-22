# Telegram Serverless migration progress

Date: 2026-12-23
Branch: `migration/telegram-serverless`

## Implemented in this slice

- Added `tgcloud/endpoints/getTelegramProfile.js`.
- The endpoint relies exclusively on Telegram Serverless' verified `ctx.initData.user`.
- Added a pure sanitizer that returns a minimal profile and ignores unrelated user fields.
- Added Node tests for valid profiles, malformed identities, and field allow-listing.

## Not migrated yet

- The Next.js frontend is still the active app. It has not been converted to a static Vite build.
- The 19 Next.js API routes have not been ported.
- No Neon access adapter has been implemented. The current backend uses the Node `postgres` driver and transaction-scoped PostgreSQL RLS context. A least-privilege HTTPS adapter/bridge must be proven before B2B endpoints can move.
- TON proof verification remains in the external Go service.
- No Telegram deployment, Serverless database migration, BotFather URL/webhook change, Render change, or production database operation has been performed.

## Next implementation gates

1. Run the new profile sanitizer test and the existing test suite.
2. Build the static Mini App frontend and replace cookie-based browser auth with Serverless endpoint calls.
3. Prove a secure HTTPS Neon integration preserving transaction boundaries and RLS.
4. Port read-only endpoints, then B2B writes after cross-tenant and authorization tests.
5. Integrate TON read-only observations without changing proof verification or deposit-credit controls.
6. Only after CI and end-to-end acceptance, request explicit approval for deployment and cutover.
