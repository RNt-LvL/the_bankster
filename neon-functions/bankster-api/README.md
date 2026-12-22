# Bankster Neon API — Stage 2 vertical slice

This function is deployed only to the isolated Neon test branch:

- Project: `rough-smoke-39343281`
- Branch: `br-gentle-salad-bgd000mg`
- Slug: `banksterapi`
- URL: `https://br-gentle-salad-bgd000mg-banksterapi.compute.c-9.eu-central-1.aws.neon.tech`
- Runtime: Node.js 24
- Deployment 12 failed because a CommonJS bundle did not export the required default `fetch` handler. The build now packages the original ESM entrypoint and its Node dependencies without bundling, preserving Neon's required `default.fetch` shape.

## Implemented read-only routes

`POST /v1/b2b/dispatch` accepts `{ "initData": "<raw Telegram.WebApp.initData>", "route": "...", "query": { ... } }`.

Implemented route keys: `b2bOrganizations`, `b2bWorkspace`, `b2bCustomers`, `b2bInvoices`, `b2bMembers`, `b2bAudit` (JSON and bounded CSV), `b2bInvitations`, `b2bAcceptInvitation`, `b2bTransferOwnership`, `tonTestnetDeposits` (GET/POST), `tonTestnetObservations` (GET), and `tonTestnetObservationCheck` (POST).

The function:
1. Independently verifies Telegram's signed initData using `TELEGRAM_BOT_TOKEN` stored as a Neon Function secret.
2. Rejects duplicate parameters, malformed signatures, expired auth_date, excessive future skew and malformed user objects.
3. Uses only the user ID from the verified signed payload.
4. Connects using `BANKSTER_DATABASE_URL`, a dedicated test-branch login inherited from the non-login `bankster_runtime` role. It does not use the owner URL.
5. Resolves organization membership through the fixed-purpose `public.list_telegram_user_organizations(bigint)` function before setting tenant context.
6. Reads tenant tables inside a PostgreSQL transaction with `app.current_organization_id` set only after membership verification; existing RLS remains active.
7. Returns authenticated responses with `Cache-Control: no-store` and a verified Telegram ID for the Serverless adapter to compare with `ctx.initData.user.id`.

## Test branch role setup

The existing test branch had a `bankster_runtime_login` role, which is LOGIN + NOBYPASSRLS and inherits the narrowly granted `bankster_runtime` role. A scoped connection string for that role is stored only as the Neon Function secret `BANKSTER_DATABASE_URL`; it is not in Git or the browser bundle.

The test branch owner was granted `SET TRUE, INHERIT FALSE` membership in `bankster_runtime` during an initial permission probe. The function itself does not use the owner connection; it uses the scoped login secret. Production roles and grants were not changed.

## Secret still required

`TELEGRAM_BOT_TOKEN` is intentionally not set in the test function yet. It must be provisioned from BotFather into the Neon Function's write-only secret environment. Do not put it in this repository, Telegram Mini App JavaScript, or `TGCLOUD_TOKEN`. Until provisioned, the identity route fails closed with HTTP 503.

## Not yet implemented

All B2B route methods, including bounded audit CSV export, and the three TON testnet observation routes are implemented in code on the isolated test branch. TON routes only record unverified public-chain observations and provider checks; they never credit the ledger. The Serverless backfill task re-enqueues one page at a time and retries transient provider failures. None of these routes has passed live Telegram end-to-end tests, and the Telegram adapter/task modules are not deployed. Mainnet deposit/ledger crediting is not ported. They must use the same verified identity boundary, re-check organization membership/role inside the transaction, set `app.current_organization_id` transaction-locally, and preserve atomicity.

Deployment 12 failed at runtime load because its CommonJS output did not preserve the required default `fetch` export. The next deployment packages `index.mjs`, the imported ESM modules and `node_modules/pg` directly. Live Telegram-authenticated organization tests remain blocked until `TELEGRAM_BOT_TOKEN` is provisioned as a Neon Function secret. Do not deploy the Telegram adapter or change the Mini App's production route until that test passes.
