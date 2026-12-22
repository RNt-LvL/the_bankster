# Stage 2 secret provisioning runbook

This is the only external credential still required to run authenticated Telegram end-to-end tests on the isolated migration branch, after its data has been approved for testing.

## Confirm test-branch data classification first

The Neon test branch may be a snapshot of another branch. Before enabling real Telegram identity verification, confirm it contains only approved test data, or create a fresh isolated branch with synthetic fixtures. Do not expose copied production data to live bot users merely to run an end-to-end test.

## Add the Telegram Bot API token to the test function

1. Open Neon project `rough-smoke-39343281`.
2. Select the isolated test branch `br-gentle-salad-bgd000mg`.
3. Open Functions → `banksterapi` → Environment / Secrets.
4. Add a write-only secret named `TELEGRAM_BOT_TOKEN` with the Bot API token for the Bankster bot from BotFather.
5. Save/redeploy the function if the Console requires it.

Do not paste the token into ChatGPT, GitHub source, a workflow file, the Mini App, or Telegram Serverless modules. Do not replace `BANKSTER_DATABASE_URL`; that secret already contains the scoped NOBYPASSRLS test-branch login.

## After provisioning

- Deploy the dedicated Telegram Serverless endpoint modules from `tgcloud/endpoints/` and `tgcloud/lib/bankster-api.js` using the targeted CLI push (never a full project mirror).
- Run a real Telegram Mini App request and verify that the platform context ID equals the independently verified initData ID.
- Run the B2B/TON test-branch end-to-end suite, including cross-tenant denial, role boundaries, invitation replay/expiry, atomic audit writes, ownership transfer, observation idempotency and background task continuation.
- Keep production Neon, Render, BotFather Mini App URL and ledger crediting unchanged until a separate rollout approval.

The Neon Function currently fails closed with 503 for authenticated calls while `TELEGRAM_BOT_TOKEN` is absent. This is intentional.
