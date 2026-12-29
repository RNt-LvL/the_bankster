# Telegram Serverless production cutover runbook

This is the gated sequence for moving the live Bankster Mini App. The existing Bankster bot is retained; do not create a second bot. Do not change BotFather until every earlier gate has passed.

## Current state (2026-12-23)

- Static Vite Mini App is published at https://app8830868593.tgcloud.ai/.
- The existing Telegram Serverless project is now configured to call production Neon branch `br-little-pond-bg08380j` through `tgcloud/lib/backend-config.js`.
- B2B endpoint wrappers, TON testnet observation endpoints, shared authorization/backend libraries and `syncTonTestnetObservations` task were deployed to that same Telegram Serverless project.
- Production Neon Function `banksterapi` deployment 14 is active on Node.js 24 (verified 2026-12-23). Neon confirms `BANKSTER_DATABASE_URL` and `TELEGRAM_BOT_TOKEN` secret keys exist. Secret values are write-only.
- Production health smoke passed (HTTP 200, database ready). Invalid initData returned HTTP 401, proving the verifier is configured but not proving the real bot token is correct.
- Production DB received the narrow prerequisite grant from migration 0008 and migrations 0021–0023. Catalog checks confirmed the member-role procedure, customer UPDATE policy and invitation attribution constraints.
- The scoped runtime login has only the required customer UPDATE column grants and no direct INSERT privilege on asset deposits, ledger transactions, ledger entries or verified proofs. A zero-context RLS probe returned no organizations, customers, invoices or deposits.
- GitHub Actions run 452 (`51245003997`) passed validation, automated tests, bundle creation, Telegram CLI access, isolated Neon B2B/TON smoke, Telegram Serverless deployment, hosted static asset smoke and production Neon health/auth-negative smoke. The deployed Telegram Serverless snapshot is revision 86 (58 modules); production health returned HTTP 200 / database ready and invalid initData returned HTTP 401.
- TON testnet endpoints remain observation-only. The proof verifier is not connected to a production credit path; mainnet credit, withdrawals and wallet signing remain disabled.
- The user opened the existing BotFather link inside Telegram and confirmed the interface is visible, but that link still targets `https://bankster-cdn.onrender.com`. This does not verify the Telegram Serverless target or its real Telegram-signed initData path. The Telegram Serverless origin `https://app8830868593.tgcloud.ai/` must be tested before cutover.
- A fresh fetch of both the Render and Telegram Serverless origins shows the same initial personal-finance screen in `DEMO MODE`. The user has not yet switched to B2B mode to confirm the authenticated organization workspace.
- BotFather currently points to the Render URL `https://bankster-cdn.onrender.com`; it has not been switched to Telegram Serverless. Keep Render available for rollback.
- Neon account policy prevented disabling compute autosuspend; no zero-cold-start guarantee is made.

## Gate A — real Telegram identity and live app check (pending)

1. Open the existing Bankster Mini App from the existing bot inside Telegram (not in a normal browser).
2. Confirm the Telegram profile is shown and the Business workspace loads the expected real organizations and data.
3. Exercise safe read routes: organizations, workspace, customers, invoices, members and audit.
4. Verify invalid, stale, duplicate and modified initData is rejected. Verify cross-organization reads and writes remain denied.
5. If any authenticated call returns 401/503, stop rollout and check the production `TELEGRAM_BOT_TOKEN` secret in Neon. Never send the token in chat.

## Gate B — production route verification (pending)

All endpoint modules are deployed, but real-session checks are still required:
- B2B organizations/workspace, customers CRUD, invoices, members/roles, audit, invitations, invitation acceptance and ownership transfer.
- Tenant isolation, role boundaries, invitation replay rejection and audit trail.
- TON testnet observation/read/check routes and background sync task lock/retry behavior.
- Do not use real financial transactions as smoke tests. Keep TON observations unverified and do not credit the ledger.

## Gate C — production schema and access (completed)

- Migration 0008 prerequisite grants only UPDATE on `business_customers(name,email,updated_at)` to `bankster_runtime`.
- Migrations 0021–0023 are applied and catalog-verified.
- Runtime login remains LOGIN + NOBYPASSRLS; no direct INSERT on deposits, ledger transactions, ledger entries or verified proofs.
- Zero-context RLS probe returns zero tenant rows.

## Gate D — TON proof and payment readiness (not complete; outside this cutover)

- The Go verifier must have an independently authenticated operator checkpoint, dedicated verifier login and real testnet liteserver proof fixtures.
- Connect proof verification to a fixed-purpose credit function only after exact transaction, destination, amount, account history, inclusion and replay identity are independently verified.
- Exercise duplicate delivery, conflicting proof, wrong network, wrong destination, amount mismatch, finality/reorg and cross-organization attacks.
- Keep mainnet credit, withdrawals, wallet signing and all real-money operations disabled until a separately reviewed verifier and rollout approval exist.

## Gate E — BotFather URL switch (last; pending)

Only after Gates A and B pass and the production static URL is confirmed:
1. Confirm production Neon and static Mini App are healthy.
2. Confirm rollback URL and existing Render/Next.js app remain available.
3. In BotFather, change the existing bot's Mini App URL to the published Serverless URL only if the current URL is not already that URL.
4. Open the Mini App from the existing bot and run the post-switch smoke checklist.
5. Keep the old URL and backend ready for rollback until the observation window is complete.

The BotFather setting is an action in the bot owner's Telegram/BotFather session. It still points to the Render URL and must only be changed after Gates A and B pass.
