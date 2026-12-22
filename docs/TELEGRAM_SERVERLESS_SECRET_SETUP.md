# Stage 2 secret provisioning runbook

The isolated Neon Function already has:

- `BANKSTER_DATABASE_URL`: scoped `bankster_runtime_login` connection for the test branch.
- `TELEGRAM_BOT_TOKEN`: a synthetic placeholder, not the Bankster bot token.
- `TELEGRAM_TEST_BOT_TOKEN`: synthetic CI token used for signed test initData.
- `BANKSTER_ALLOW_TEST_INITDATA=true` and `BANKSTER_TEST_BRANCH_ID=br-gentle-salad-bgd000mg`: test-only fallback gate, enabled only on the isolated branch.

The test-only value lets CI create signed fake Telegram initData and verify the backend's HMAC boundary. It cannot authenticate real Telegram Mini App users.

## Replace the test token with the real BotFather token

1. Confirm the Neon branch `br-gentle-salad-bgd000mg` is approved for testing. It contains synthetic Stage 2 fixtures; do not copy it to a live user-facing path.
2. Open Neon project `rough-smoke-39343281`.
3. Select branch `br-gentle-salad-bgd000mg`.
4. Open Functions → `banksterapi` → Environment / Secrets.
5. Replace the existing write-only `TELEGRAM_BOT_TOKEN` value with the Bankster bot's real Bot API token from BotFather.
6. Save/redeploy the function if the Console requires it.

Do not paste the token into ChatGPT, GitHub source, a workflow file, the Mini App, Telegram Serverless modules or artifacts. Do not replace `BANKSTER_DATABASE_URL`.

## After replacing the token

- Run the invalid-initData probe (must return 401) and a real Telegram Mini App request (must authenticate).
- Targeted-deploy the B2B/TON endpoint modules from `tgcloud/endpoints/`, `tgcloud/lib/bankster-api.js`, and `tgcloud/tasks/syncTonTestnetObservations.js`. Do not run a full project mirror.
- Verify that the platform context ID equals the independently verified Neon identity.
- Observe task continuation with real signed initData and complete positive provider-match reconciliation testing.
- Keep production Neon, Render, BotFather Mini App URL and ledger crediting unchanged until a separate rollout approval.

The Stage 2 isolated backend route tests passed using the synthetic token. They do not prove the real bot token is configured or that the Telegram Serverless adapter has been deployed.
