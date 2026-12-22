# Telegram Serverless migration progress

This document tracks work on the isolated `migration/telegram-serverless` branch. It is not a production cutover plan.

## Completed groundwork

- Added `docs/TELEGRAM_SERVERLESS_MIGRATION_ASSESSMENT.md` with the initial architecture and security assessment.
- Added a minimal Serverless endpoint that derives the Telegram profile from the platform-verified `ctx.initData.user` context and returns only allow-listed identity fields.
- Added a typed browser bridge for `Telegram.WebApp.Serverless.call` and focused tests.
- Added a manually-triggered GitHub Actions access check. The prior successful run verified the configured CLI token and performed a read-only `tgcloud fetch`.
- Added `docs/NEON_DATA_API_COMPATIBILITY.md` documenting the mismatch between the current transaction-local tenant RLS context and the Neon Data API JWT model.
- Added an isolated static Mini App prototype in `miniapp-prototype/`. It calls the profile endpoint and displays only its sanitized response.
- Added `docs/TELEGRAM_SERVERLESS_ROUTE_INVENTORY.md` with all 19 existing API routes, methods, risk groups and a staged migration order.
- Updated the main Bankster UI to prefer the platform Serverless identity endpoint when the bridge is available; the existing server-verified Next.js session path remains a transitional fallback.

## Not migrated yet

- The Next.js frontend is still the active app. It has not been converted to a static Vite build. The isolated prototype is not wired into hosting or deployment.
- No B2B route has been ported. The current Neon tenant RLS design must be preserved or replaced with a reviewed equivalent before B2B data is exposed.
- TON operations have not yet been ported. The existing Go-based TON verification service remains external.
- No Telegram Serverless modules have been deployed from this branch.
- No Neon schema or data changes have been made.
- No Render service, BotFather webhook, production secret, or production app configuration has been changed.

## Required next steps

1. Expand the isolated Mini App prototype into the real static frontend, preserving the existing Bankster UI and replacing cookie-based browser auth with Serverless endpoint calls. Configure `static.source` only after the full deployment module set is reconciled.
2. Port low-risk read-only endpoints only after reviewing their data exposure, rate limits and authorization.
3. Design and test the Neon JWT/RLS integration on a non-production branch before porting any B2B operation.
4. Port write operations one at a time with explicit transaction, replay, tenant-isolation and authorization tests.
5. Keep TON verification and settlement server-side; do not treat client observations as proof of payment.

## Deployment safety

Do not run `tgcloud push` until the deployed module set has been fetched and reconciled. A push mirrors the local module set and can remove cloud modules absent from this checkout. Do not run `tgcloud migrate` without reviewing the exact schema diff. No production deployment or database mutation is authorized by this progress document.
