# Telegram Serverless — current migration state

Last verified: 2026-12-23 04:16 UTC  
Repository: `RNt-LvL/the_bankster`  
Migration branch: `migration/telegram-serverless`  
PR: [#57](https://github.com/RNt-LvL/the_bankster/pull/57) — open, not merged

This file is the current source of truth. Earlier stage documents contain historical snapshots and may describe the migration as pending; use this document for the live state below.

## Live application

- The user's current BotFather Mini App link `https://t.me/bankster_cardbot/bankster` is still configured to `https://bankster-cdn.onrender.com`; the BotFather switch to Telegram Serverless has **not** happened.
- The user opened that current link inside Telegram on iPhone and confirmed the Accounts, Assets and Transactions interface is visible. A fresh public fetch of both Render and Telegram Serverless origins shows the same interface in `DEMO MODE`, with no verified assets or transactions; this does not prove live account data, B2B route behavior, or signed-initData authorization.
- The Vite static Mini App is separately published by the existing Telegram Serverless project at `https://app8830868593.tgcloud.ai/`. It is the intended cutover target; Render/Next.js remains available for rollback.
- The static TON Connect manifest is configured for the Telegram Serverless origin and `/bankster-icon.svg`; hosted manifest and icon have passed CI smoke checks.

## Deployed backend

- Production Neon project: `rough-smoke-39343281`; branch: `br-little-pond-bg08380j`.
- Neon Function `banksterapi`: active deployment 14 (verified 2026-12-23), Node.js 24, 2048 MiB, platform-reported concurrency 128.
- Production health smoke: HTTP 200, `databaseReady: true`; invalid Telegram initData probe: HTTP 401.
- Production secrets `BANKSTER_DATABASE_URL` and `TELEGRAM_BOT_TOKEN` are configured as write-only Neon Function secrets. The health endpoint and invalid-initData rejection are verified; the user's current Telegram launch is still through Render, so a real Telegram-signed request to the Telegram Serverless target remains an acceptance gate.
- Production migrations 0021–0023 and the narrow prerequisite customer-update grant are applied and catalog-checked. Runtime remains NOBYPASSRLS; default-deny tenant RLS probes return no tenant rows without organization context.
- Migration 0024 (testnet deposit credit) has **not** been applied to production.

## Telegram Serverless modules and tasks

The deployed Telegram Serverless snapshot contains 58 modules (revision 86 after GitHub Actions run #452), including:

- Static Mini App assets.
- Telegram profile and TON account endpoints.
- B2B workspace, organizations, customers, invoices, members, audit, invitations, invitation acceptance and ownership-transfer endpoints.
- TON testnet deposit-observation, observation-read and observation-check endpoints.
- Shared verified-identity/authorization and Neon bridge libraries.
- TON market-price refresh and TON testnet observation-sync tasks.

The TON background sync now takes its backend URL from `BANKSTER_BACKEND.baseUrl`, which is pinned to the production Neon branch. GitHub Actions run #191 deployed that correction; run #192 verified the follow-up test. Run #198 passed all validation/build/access/deploy jobs and deployed the TON account throttle and static manifest. Its deploy log confirms the two TON account modules and manifest changed, and the hosted app, manifest, icon, production Neon health and invalid-auth probes passed. Run #199 additionally validates the workflow path filter for the TON tests.

The TON account endpoint now applies a per-verified-Telegram-user cache throttle (3-second window) and a shared provider limiter (TonAPI: 5-second start spacing; TonCenter: 2-second spacing). It caches balances and transaction history for 30 seconds and jetton balances for 5 minutes, applies 10-second upstream timeouts, and rejects JSON bodies above 1 MiB. TonCenter is used as a fallback for balance, transaction history and USDT jetton data when TonAPI cannot provide valid data. Market-price refreshes run as a background task with a 5-second timeout and a 64 KiB response limit. Helpers and tests are in `tgcloud/lib/ton-account.js` and `tests/telegram-serverless-ton.test.ts`.

GitHub Actions run #217 passed all validation, test, type-check, build, Telegram Serverless access, bundle and deployment jobs. Its test suite reported 235 passed, 0 failed and 5 skipped. It deployed the provider-spacing and TonCenter fallback changes to snapshot revision 13; the static app and production Neon health/auth smoke tests passed (HTTP 200 / invalid initData 401).

GitHub Actions run #452 (`51245003997`) passed every job: validation, unit/integration tests, type-check, rollback build, Vite build, Telegram CLI access, Neon Function bundle, isolated Neon B2B/TON smoke, Telegram Serverless deploy, hosted static asset smoke and production Neon health/auth-negative smoke. The TON primitive smoke now passes its Merkle, Ed25519, validator-set parsing and block-signature checks; it explicitly reports `validatorSetAuthenticated: false`, `finalityVerified: false`, and `creditAuthorized: false`. Production health returned HTTP 200 with `databaseReady: true`; invalid initData returned HTTP 401. The deployment advanced the Telegram Serverless snapshot to revision 86 and installed the B2B and TON credit-guard triggers; the credit guard confirms TON ledger writes remain blocked and mainnet credit is disabled.

The post-deploy migration status task reports `backend_mode: neon_fallback`, zero organizations imported into Telegram Serverless SQLite, and two pinned trust-anchor checkpoint records (mainnet seqno 46894135; testnet seqno 58834988). Production organization/customer data therefore remains in Neon and is accessed through the Neon fallback; no customer data was copied into the Telegram Serverless SQLite database.

## Legacy route disposition

All 19 original Next.js API route entries are accounted for:

- User-facing B2B and TON operations have Telegram Serverless equivalents.
- Cookie-session login/logout routes are retired from the Mini App flow; identity comes from Telegram's verified Serverless context.
- The three health/diagnostic routes remain private operational checks and are not exposed as Mini App endpoints.

The original Next.js application and API source remain in the repository as rollback/reference material. Their presence does not mean the production Mini App calls Render.

## Remaining blockers to calling the *entire* project migrated

1. **Go TON proof verifier is not deployed to Telegram Serverless.** The platform runtime here is JavaScript; the repository verifier is Go. It is still an incomplete trust pipeline: it lacks an independently provisioned production checkpoint/verifier identity, a complete live end-to-end cryptographic fixture suite, and an integrated production worker-to-credit path. Rewriting or moving it without preserving its cryptographic guarantees would be unsafe.
2. **Deposits remain observation-only.** Testnet observations are stored as unverified evidence. No observation credits a customer balance. Migration 0024 and its synthetic SQL tests exist only on the isolated Neon test branch. No real testnet or mainnet deposit was credited; mainnet credit, custody and withdrawals remain disabled.
3. **Production write acceptance is not fully repeated against live customer data.** CI has exercised B2B writes and role/tenant boundaries against the isolated Neon test branch; the user has confirmed live B2B pages load. Do not use real customer data or financial transactions as smoke tests.
4. **PR #57 is still open/unmerged.** The migration branch diverges substantially from `main`; do not merge blindly. Reconcile the branch and review conflicts before merge.
5. **BotFather still points to Render.** The current user-tested link is not yet the Telegram Serverless origin; switch only after the cutover gates pass.
6. **Render remains enabled as rollback.** Do not remove the legacy service until the migration's remaining acceptance gates and rollback window are complete.
7. **Automated Neon snapshots are not configured.** A manual snapshot was restored to a separate branch and table counts/schema matched, but the project has only a six-hour history retention window. Establish a reviewed backup schedule before treating backup operations as production-ready.

## Safety boundary

- Do not apply migration 0024 to production.
- Do not grant the app runtime direct proof/deposit/ledger write privileges.
- Do not enable mainnet credit, withdrawals, custody or real-money processing as part of this migration.
- Do not delete the Render rollback service until separately reviewed and approved.
