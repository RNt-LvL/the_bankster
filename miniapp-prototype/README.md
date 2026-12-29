# Bankster Mini App prototype

This is an isolated static front-end proof of the Telegram Serverless identity bridge. It does not replace the current Next.js application and is not wired into deployment yet.

## What it verifies

- Loads the official Telegram Mini Apps script.
- Calls the existing `getTelegramProfile` Telegram Serverless endpoint.
- Renders only the allow-listed profile returned by the endpoint.
- Does not trust `initDataUnsafe`, accept a user ID from the browser, or expose financial actions.

## Local preview

Serve this directory with any static file server and open it inside a Telegram Mini App session after the endpoint is deployed. Outside Telegram, it deliberately shows a session-unavailable state.

## Before hosting

Review the complete migration plan and explicitly configure the `static.source` entry in `tgcloud.jsonc`. Do not run `tgcloud push` until the full local module set has been reconciled with the deployed bot: a full push mirrors local modules and can remove cloud modules absent from this checkout.

This prototype is not a production-ready Bankster migration. It has no wallet, balances, B2B workflows, TON operations, or database access.
