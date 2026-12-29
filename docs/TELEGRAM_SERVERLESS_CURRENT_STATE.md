# Telegram Serverless — current migration state

Last verified: 2026-12-29 15:56 Europe/Tallinn  
Repository: `RNt-LvL/the_bankster`  
Migration branch: `migration/telegram-serverless`  
Latest inspected migration branch head: `9effa3d0753b3f1c242efc914a356f824a1ca1de`  
Mainline sync merge commit: `d41b7a5f66a7274b4192c71121211d2781939682`  
Deployment concurrency fix: `7dff57980494597af81861569dde23771948d24b`  
PR: [#57](https://github.com/RNt-LvL/the_bankster/pull/57) — open, draft, not merged; GitHub currently reports mergeable=true. This does not constitute acceptance or authorization to merge.

This file is the current source of truth. Older stage documents are historical and may contain stale deployment, BotFather, or data-routing information.

## Live application and cutover

- Mini App target: `https://app8830868593.tgcloud.ai/`. The owner manually updated BotFather's Main Mini App and menu-button URLs to this target. Do not change BotFather settings without separate explicit approval.
- Previous Render deployment remains available as rollback: `https://bankster-cdn.onrender.com`. Do not remove it during the rollback window.
- Latest completed static deployment run `51307669871` passed validation, access check, isolated Neon smoke, static deployment, hosted app smoke, and production Neon health smoke. The app shell returned HTTP 200 and its assets/manifest/icon checks passed.
- A fresh public fetch shows the personal Accounts shell in demo/empty state. This proves public static hosting only; it is not a Telegram launch and does not prove signed Telegram identity or Business Workspace loading.
- Latest full verification/deployment run `51309441578` completed successfully: Go tests/static analysis, Node tests, TypeScript, Next.js/Vite builds, static output checks, CLI access check, isolated Neon smoke, hosted Mini App smoke, and production Neon health/auth smoke all passed. The static workflow's final `tgcloud fetch` reported snapshot revision 103 and no further module changes to deploy because the preceding backend workflow had already synchronized the same tree.
- Russian-network reachability has not been independently verified.

## Deployed backend and data routing

- Production Neon project: `rough-smoke-39343281`; primary branch: `br-little-pond-bg08380j`.
- Neon Function `banksterapi`: Node.js 24, 2048 MiB, platform-reported concurrency 128. Production health endpoint returns HTTP 200 with `databaseConfigured: true` and `databaseReady: true`. Invalid Telegram initData is rejected with HTTP 401.
- Production secrets `BANKSTER_DATABASE_URL` and `TELEGRAM_BOT_TOKEN` are configured as write-only Neon Function secrets.
- Runtime backend mode is `neon_fallback`. Every B2B read/write routes to Neon regardless of legacy SQLite import markers. SQLite B2B routing is used only in explicit `sqlite_only` mode.
- Business Workspace bootstrap does not copy organization data from Neon into Telegram SQLite.
- The legacy `b2bMigrationImport` endpoint is now a safe no-op in Neon-primary mode (`source: neon_primary`). an automated test asserts it does not call the importer or write to SQLite. The obsolete owner-facing “Retry import” action was removed from the Mini App.
- The Mini App now waits up to six seconds for Telegram's Serverless bridge before declaring it unavailable. Business status text distinguishes missing Telegram login from an unavailable workspace. A visible “Retry connection” action now retries Telegram profile authentication or reloads Business Workspace data, depending on which stage failed. This change is deployed; it still needs confirmation through a real Telegram launch.
- The production migration status task reports one legacy completed SQLite migration marker. That marker does not override Neon routing.
- The latest inspected production counts were one organization, one customer, one membership, one invitation/audit record, and zero invoices. These are counts only; no customer records, balances, or payment data were modified by migration work.

## Deployment serialization

Both the backend workflow and static Mini App workflow can publish to the same Telegram Serverless snapshot. A concurrent publish previously failed when the server revision advanced during upload. The static workflow now shares the backend workflow's repository-wide concurrency group `bankster-telegram-serverless-deploy`, with cancellation disabled, so publications queue instead of racing. The latest run completed successfully without a snapshot conflict.

## Mainline synchronization

The migration branch was synchronized with the current `main` commit `039b6285605623e4335585254217258ef6cdd374` using merge commit `d41b7a5f66a7274b4192c71121211d2781939682`. GitHub now reports PR #57 as mergeable. The PR remains a draft and has not been merged into `main`; production acceptance gates remain open.

## TON proof verification and deposits

- The isolated Go module `services/ton-proof-verifier` is pinned to `tonutils-go v1.20.0`. Its unit tests and `go vet` pass in CI.
- The library includes bounded BOC/Merkle checks, validator-signature and validator-set primitives, checkpoint CAS abstractions, shard/transaction inclusion helpers, and a testnet liteserver proof-checked account-history observer.
- This is not a deployed proof worker or a complete production light client. The trust checkpoint must be operator-authenticated and persisted; the Go verifier is not connected to a running worker, production proof-ingestion endpoint, or ledger posting function.
- Production Neon has the `ton_keyblock_checkpoints` table and the `bankster_ton_verifier` NOLOGIN role. The production migration-status task reports two pinned checkpoints: TON mainnet seqno `46894135` and testnet seqno `58834988`, sourced from the official global network configs. Read-only role inspection confirms the verifier role itself has no login; a dedicated verifier login/worker is not deployed.
- The production `credit_verified_ton_testnet_deposit` function is absent; migration 0024 has not been applied to production. The deployed credit guard smoke confirms `tonLedgerWritesBlocked: true` and `mainnetCreditEnabled: false`.
- TON deposits remain observation-only. The latest production task reported zero observations, zero ledger transactions, zero deposits, and zero verified proofs. No observed transaction is promoted to a credited customer balance. Mainnet credit, custody, withdrawals, and staking execution remain disabled.

## Latest automated verification

Static Mini App workflow run `51307690279`:
- Go dependency pin check, Go unit tests and static analysis passed.
- Node test suite, TypeScript checks, Next.js rollback build, Vite Mini App build, and static output validation passed.
- Access check and isolated Neon B2B/TON observation smoke passed.
- Its deploy job was cancelled while overlapping publications were being resolved; the subsequent completed static deployment run `51307669871` passed all deploy and smoke-test steps.

Telegram Serverless backend workflow run `51307690304`:
- Build and deploy job completed successfully.
- It fetched snapshot revision 102 and reported no additional module changes to deploy because the current modules had already been synchronized by the preceding static workflow.

Static workflow run `51308145967`:
- Introduces the shared workflow-level deployment concurrency lock.
- Go tests/static analysis, Node tests, and TypeScript checks passed at last inspection; final build/deploy steps are pending.

## Remaining acceptance gates

1. **Real Telegram session:** no confirmed successful signed-initData request from the owner's live Telegram launch to the new target, followed by verified Telegram profile and Business Workspace reads from Neon.
2. **Russian-network reachability:** not independently checked from a Russian IP/network.
3. **TON production verifier:** pinned mainnet/testnet checkpoints are present, but a dedicated verifier login, running proof worker, real testnet proof fixtures/soak, proof-record ingestion, and audited ledger integration remain incomplete. Do not weaken cryptographic guarantees to force deployment.
4. **Deposits and financial operations:** TON observations do not credit balances. Do not apply migration 0024 to production or enable mainnet credit, custody, or withdrawals.
5. **Production write acceptance:** CI writes and tenant/role boundaries are tested against isolated Neon data. Do not use real customer records or financial transactions as smoke tests.
6. **Branch integration:** GitHub currently reports PR #57 open, draft, unmerged, and mergeable=true. The migration branch is 812 commits ahead and zero behind `main`; this is not approval to merge. Keep draft until live Telegram, Russian-network, and TON gates are accepted.
7. **Rollback and backups:** retain Render during the rollback window. Neon currently lists one manual production snapshot (`bankster-pre-migration-restore-test-2026-12-23`). Snapshot creation is at the project's current snapshot limit, and the Neon API reports that scheduled backup creation is not enabled for this project. An automatic backup schedule therefore remains unavailable and needs resolution through the Neon project plan/settings or an external backup process. No production restore was performed.

## Safety boundary

- Do not modify customer data, balances, invoices, or payment records as a smoke test.
- Do not apply migration 0024 to production.
- Do not grant the app runtime direct proof/deposit/ledger write privileges.
- Do not enable mainnet credit, withdrawals, custody, or real-money processing as part of this migration.
- Do not change BotFather settings or delete the Render rollback service without separate explicit approval.


## Verification refresh — 2026-12-27 11:35 Europe/Riga

- GitHub PR #57 was re-read: `open`, `draft`, `merged=false`, `mergeable=true`; head `9beb482efb078234b2a7c02723ce8cf36c5b211f`, base `039b6285605623e4335585254217258ef6cdd374`.
- Git compare confirms migration branch `ahead_by=812`, `behind_by=0`; no divergence from current `main` was reported.
- Neon snapshot inventory currently contains one manual snapshot dated 2026-12-23. A new manual snapshot attempt was rejected because the project snapshot limit is exceeded. Setting a daily snapshot schedule was rejected because scheduled backup creation is not enabled for this project. These are platform/project constraints, not evidence that automatic backups are configured.
- No authenticated Telegram launch or signed-initData request was observed during this refresh. Public HTTP availability must not be presented as Telegram login acceptance.

- After correcting the pre-verifier SQL test ordering, Build The Bankster run `52082377174` passed all three jobs: PostgreSQL migration/RLS checks, Node tests, TypeScript/Next build, and TON verifier tests.
- Static Mini App workflow run `52082371816` passed all five jobs: Go/Node/TypeScript/build validation, Telegram CLI access, Neon isolated-branch smoke, deployment, hosted Mini App smoke, and production Neon health/auth smoke. Production health returned `ok=true`, `databaseConfigured=true`, `databaseReady=true`; invalid initData remains rejected by the workflow's HTTP 401 probe.
- New deployment commit `e530c6ad41d1ca2c9802422dfb5fc5a11419718e` is live. PR #57 remains open/draft/unmerged and mergeable.


## Verification refresh — 2026-12-29 15:56 Europe/Tallinn

- Migration branch head is `9effa3d0753b3f1c242efc914a356f824a1ca1de`.
- Build The Bankster workflow run `52517283860` completed successfully on this exact commit. All three jobs passed: `build` (PostgreSQL integration, Node tests, TypeScript/lint, Next.js build), `rls-migration-role` (non-superuser migration/role checks), and `ton-proof-verifier` (Go tests with race detector and `go vet`).
- Telegram Serverless production publishing is now manual-only in `.github/workflows/deploy-telegram-serverless.yml`. It requires `workflow_dispatch`, an explicit `confirm_production_deploy=yes`, and the exact migration branch. Default confirmation is `no`; pushes and PR events cannot publish via this workflow. A Node test guards these conditions.
- Public, unauthenticated fetch of `https://app8830868593.tgcloud.ai/` and the Render rollback origin both succeeded and returned the same personal-finance demo/empty-state shell. This confirms public static reachability only. It does not confirm Telegram initData, a signed-in profile, or Business Workspace reads.
- PR #57 remains open, draft, unmerged, and mergeable. It must remain draft until real Telegram session acceptance, Russian-network reachability verification, and the separate TON verifier/payment gates are complete.
- No production deployment was triggered by this verification refresh. No production database, user balance, or payment record was changed.
