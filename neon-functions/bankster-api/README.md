# Bankster Neon API — Stage 2 vertical slice

This function is deployed only to the isolated Neon test branch:

- Project: `rough-smoke-39343281`
- Branch: `br-gentle-salad-bgd000mg`
- Slug: `banksterapi`
- URL: `https://br-gentle-salad-bgd000mg-banksterapi.compute.c-9.eu-central-1.aws.neon.tech`
- Runtime: Node.js 24
- Current deployed version: see Neon Functions for the active deployment.

## Implemented route

`POST /v1/organizations`

Request body: `{ "initData": "<raw Telegram.WebApp.initData>" }`

The function:
1. Independently verifies Telegram's signed initData using `TELEGRAM_BOT_TOKEN` stored as a Neon Function secret.
2. Rejects duplicate parameters, malformed signatures, expired auth_date, excessive future skew and malformed user objects.
3. Uses only the user ID from the verified signed payload.
4. Connects using `BANKSTER_DATABASE_URL`, a dedicated test-branch login inherited from the non-login `bankster_runtime` role. It does not use the owner URL.
5. Calls the fixed-purpose `public.list_telegram_user_organizations(bigint)` function and returns only the user's memberships.
6. Returns authenticated responses with `Cache-Control: no-store`.

The Mini App Serverless adapter additionally compares the returned Telegram ID with platform-verified `ctx.initData.user.id`. Thus both trust boundaries must agree.

## Test branch role setup

The existing test branch had a `bankster_runtime_login` role, which is LOGIN + NOBYPASSRLS and inherits the narrowly granted `bankster_runtime` role. A scoped connection string for that role is stored only as the Neon Function secret `BANKSTER_DATABASE_URL`; it is not in Git or the browser bundle.

The test branch owner was granted `SET TRUE, INHERIT FALSE` membership in `bankster_runtime` during an initial permission probe. The function itself does not use the owner connection; it uses the scoped login secret. Production roles and grants were not changed.

## Secret still required

`TELEGRAM_BOT_TOKEN` is intentionally not set in the test function yet. It must be provisioned from BotFather into the Neon Function's write-only secret environment. Do not put it in this repository, Telegram Mini App JavaScript, or `TGCLOUD_TOKEN`. Until provisioned, the identity route fails closed with HTTP 503.

## Not yet implemented

Only organization discovery is implemented in this function. Customers, invoices, members, invitations, audit, workspace bootstrap, ownership transfer, TON observation persistence and deposit/ledger operations are not ported. They must use the same verified identity boundary, re-check organization membership/role inside the transaction, set `app.current_organization_id` transaction-locally, and preserve atomicity.

The function has been deployed to the isolated test branch. A live end-to-end Telegram-authenticated organization query is not yet validated because the bot token secret is not provisioned. Do not deploy the Telegram adapter or change the Mini App's production route until that test passes.
