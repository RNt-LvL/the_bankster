# Telegram Serverless — current migration state

Last verified: 2026-12-23 09:05 UTC  
Repository: `RNt-LvL/the_bankster`  
Migration branch: `migration/telegram-serverless`  
Latest code commit: `6a1cd823ae42266b005a7b2a6c3cac3ebb2feafb`  
PR: [#57](https://github.com/RNt-LvL/the_bankster/pull/57) — open, not merged

This file is the current source of truth. Older stage documents are historical and may contain stale deployment, BotFather, or data-routing information.

## Live application and cutover

- The Mini App target is `https://app8830868593.tgcloud.ai/`; the user has manually updated BotFather's Main Mini App and menu-button URL to this target. Do not change BotFather settings without the user's explicit approval.
- The previous Render deployment remains available as rollback: `https://bankster-cdn.onrender.com`. Do not remove it during this migration.
- Latest static Mini App workflow run `51290344946` completed successfully: validation, build, access, isolated Neon smoke, and production static deploy all passed. The hosted app returned HTTP 200; its JS/CSS assets, TON Connect manifest and icon were fetched successfully.
- A public fetch of the app shell currently displays the personal Accounts screen in demo/empty state. A public fetch is not a Telegram launch and does not prove signed Telegram identity, live account data, or Business Workspace loading.
- Russian-network reachability has not been independently verified.

## Deployed backend and data routing

- Production Neon project: `rough-smoke-39343281`; primary branch: `br-little-pond-bg08380j`.
- Neon Function `banksterapi`: Node.js 24, 2048 MiB, platform-reported concurrency 128. Latest backend workflow run `51290345031` completed successfully; its deployment sync reported 58 modules at Telegram Serverless snapshot revision 99 and no additional module delta to push.
- Production health endpoint returned HTTP 200 with `databaseConfigured: true` and `databaseReady: true`. An invalid Telegram initData probe returned HTTP 401.
- Production secrets `BANKSTER_DATABASE_URL` and `TELEGRAM_BOT_TOKEN` are configured as write-only Neon Function secrets.
- Runtime backend mode is `neon_fallback`. In this mode every B2B read and write is routed to Neon, even when a legacy Telegram SQLite migration marker says an organization was previously imported. SQLite B2B routing is used only in explicit `sqlite_only` mode.
- Business Workspace bootstrap no longer automatically invokes the SQLite migration-import endpoint. The import endpoint remains separately allowlisted, but the normal workspace load does not copy organization data into SQLite.
- The production migration status task still sees one legacy completed migration marker. It also reports the existing production organization/customer data in Neon; the marker does not override Neon routing.
- Latest workflow production smoke reported one organization, one customer, one membership, one invitation/audit record and zero invoices in the inspected tables. These are counts only; no customer records, balances or payment data were modified by this migration work.
- Production health and negative-auth tests do not establish that a real Telegram-signed request has completed successfully from inside the Mini App. That remains an acceptance gate.
- Migration 0024 (testnet deposit credit) has not been applied to production. Mainnet credit, custody and withdrawals remain disabled.

## Latest automated verification

GitHub Actions run `51290344946` (static Mini App):
- Static app build and output/assets validation passed.
- Telegram Serverless access check passed.
- Isolated Neon B2B/TON smoke passed.
- Production static deployment and hosted asset smoke passed.
- Production Neon health returned HTTP 200 and invalid initData returned HTTP 401.

GitHub Actions run `51290345031` (Telegram Serverless backend):
- Build and deployment job completed successfully.
- Telegram Serverless sync found 58 modules at revision 99 and reported no additional module changes to deploy.

The latest static deployment smoke also confirmed:
- B2B SQLite trigger smoke: owner/invitation membership, ownership transfer, customer/invoice guards and audit events.
- Neon import parity test passed in isolated smoke data; smoke data was cleaned up.
- TON observation smoke remained observation-only: zero ledger transactions/deposits, finality unverified, credit guards active.
- TON proof primitive smoke passed cell hash, Merkle proof root, Ed25519, validator node ID, validator-set parsing and block-signature quorum primitives. It explicitly reported `validatorSetAuthenticated: false`, `finalityVerified: false`, and `creditAuthorized: false`.
- Production migration status reported `backend_mode: neon_fallback`; the legacy SQLite marker is present, but B2B routes now ignore it in this mode.

## Remaining blockers to calling the entire migration complete

1. **Real Telegram session acceptance:** no confirmed successful signed-initData request from the user's live Telegram launch to the new target, followed by verified Telegram profile and Business Workspace data loading from Neon.
2. **Russian-network reachability:** not independently checked from a Russian IP/network.
3. **TON proof trust pipeline:** the Go verifier is not deployed to Telegram Serverless. Production checkpoint/verifier identity, authenticated validator-set trust, end-to-end cryptographic fixtures and a reviewed worker integration remain incomplete. Do not weaken cryptographic guarantees to force deployment.
4. **Deposits and financial operations:** TON deposits remain observation-only; observations do not credit balances. Mainnet credit, custody and withdrawals remain disabled. Do not apply migration 0024 or enable monetary flows as part of this migration.
5. **Production write acceptance:** CI writes and tenant/role boundaries are tested against isolated Neon data. Do not use real customer records or financial transactions as smoke tests.
6. **Branch integration:** PR #57 remains open/unmerged and the migration branch diverges substantially from `main`; reconcile and review conflicts before merging.
7. **Rollback and backups:** retain Render during the rollback window. Automated Neon snapshot scheduling still needs a reviewed production backup plan.

## Safety boundary

- Do not modify customer data, balances, invoices or payment records as a smoke test.
- Do not apply migration 0024 to production.
- Do not grant the app runtime direct proof/deposit/ledger write privileges.
- Do not enable mainnet credit, withdrawals, custody or real-money processing as part of this migration.
- Do not change BotFather settings or delete the Render rollback service without separate explicit approval.
