# Telegram Serverless production cutover runbook

This is the final gated sequence for moving the live Bankster Mini App. The order is intentional: do not change BotFather until every earlier gate has passed.

## Current state

- Static Vite Mini App is published at https://app8830868593.tgcloud.ai/.

- `tgcloud/lib/backend-config.js` explicitly pins this source branch to the isolated Neon test branch (`br-gentle-salad-bgd000mg`). The URL is configuration, not a credential.
- Telegram Serverless projects are tied to one bot; the runtime does not provide Node.js `process.env` or runtime secret injection. Test and production therefore require separately linked Telegram Serverless projects/bots, each with its own reviewed `backend-config.js` and CLI deployment credentials. Do not repoint the current test project at production by changing a URL in-place.
- Neon Function `banksterapi` deployment 27 is on the isolated test branch only.
- Stage 2 endpoint wrappers and observation-sync task exist in source but are not deployed to Telegram Serverless.
- The isolated Neon Function still uses a synthetic test token. Real Telegram-signed requests have not passed.
- Production Neon has existing forced RLS and a NOBYPASSRLS application login. Migrations 0021–0024 have not been applied to production.
- The testnet-only atomic credit function has only been applied to the isolated branch; it is not connected to the Go verifier. Mainnet credit is disabled.
- BotFather still points to the existing Mini App URL.

## Gate A — real Telegram identity

1. In Neon Console, select project `rough-smoke-39343281`, isolated branch `br-gentle-salad-bgd000mg`, Functions → `banksterapi` → Environment / Secrets.
2. Replace the synthetic `TELEGRAM_BOT_TOKEN` value with the real token for the exact Bankster bot. Never send it in chat, commit it, or put it in a workflow artifact.
3. Keep the test-only variables scoped to this isolated branch. Never copy `BANKSTER_ALLOW_TEST_INITDATA` or `BANKSTER_TEST_BRANCH_ID` into production.
4. Open the published Mini App through Telegram (not a normal browser) and verify that the Serverless platform user ID exactly matches the Neon-verified initData user ID.
5. Verify invalid, stale, duplicate and modified initData is rejected. Verify cross-organization reads and writes remain denied.

## Gate B — deploy and test Stage 2 modules

After Gate A passes, use a targeted Telegram Serverless push of only:
- `dist/`
- `tgcloud/endpoints/banksterApi.js`
- `tgcloud/endpoints/b2b*.js`
- `tgcloud/endpoints/tonTestnet*.js`
- `tgcloud/lib/bankster-api.js`
- `tgcloud/lib/bankster-api-core.js`
- `tgcloud/lib/ton-testnet-sync-task.js`
- `tgcloud/tasks/syncTonTestnetObservations.js`

Do not use a full-project mirror push. Verify all 13 app route dispositions, role boundaries, invitation replay, tenant isolation, task lock/retry behavior and positive TON provider reconciliation with real Telegram-signed initData.

## Gate C — production Neon rollout

1. Compare production schema against the tested isolated branch and run migration preflights.
2. Review legacy app compatibility for migrations 0021–0023 before applying them. The old Render/Next.js app remains the rollback target until the Mini App cutover is complete.
3. Do not apply migration 0024 to production until the proof worker and testnet end-to-end gates pass. It is testnet-only and is not a mainnet credit implementation.
4. Deploy a production Neon Function with a separate least-privilege runtime login and the real BotFather token stored only as a write-only Neon Function secret.
5. Run production read-only smoke tests, RLS zero-context tests, cross-tenant denial tests and route parity tests before allowing any production write path.

## Gate D — TON proof and payment readiness

- The Go verifier must have an independently authenticated operator checkpoint, a dedicated verifier login, and real testnet liteserver proof fixtures.
- Connect proof verification to the fixed-purpose credit function only after the verifier has checked the exact transaction, destination, amount, account history, masterchain/shard inclusion and replay identity.
- Exercise duplicate delivery, conflicting proof, wrong network, wrong destination, amount mismatch, finality/reorg and cross-organization attacks.
- Keep mainnet credit, withdrawals, wallet signing and all real-money operations disabled until a separate reviewed mainnet verifier and rollout approval exist.

## Gate E — BotFather switch (last)

Only after Gates A–D pass:
1. Confirm the production static URL and production Neon backend are healthy.
2. Confirm rollback URL and existing Render/Next.js app are still available.
3. In BotFather, change the Mini App URL to the published production Serverless URL.
4. Open the Mini App from the bot and run the post-switch smoke checklist.
5. Keep the old URL and backend ready for rollback until the observation window is complete.

The BotFather setting itself is a Telegram account action and cannot be changed through the repository or Neon tools. It must be completed in the bot owner's Telegram/BotFather session. No BotFather setting has been changed by this migration work.
