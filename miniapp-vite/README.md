# Bankster static Mini App

This Vite entry builds the existing Bankster React UI as a static Telegram Mini App. It reuses the current screen implementation, styles, TON Connect provider and public assets without Next.js runtime/server components.

## Commands

From the repository root:

```sh
npm install --prefix miniapp-vite
npm run build --prefix miniapp-vite
```

The build output is written to repository-root `dist/`, configured as the Telegram Serverless static source in `tgcloud.jsonc`.

## Runtime contract

- Telegram identity is read only from the `getTelegramProfile` Serverless endpoint.
- TON account reads use `getTonAccount`.
- B2B and testnet API calls use the fixed `banksterApi` Serverless bridge contract from `lib/serverless-api.ts`.
- The matching `banksterApi` server endpoint and its authorization/database implementation are a later backend-migration step. Until then those screens remain visible but data operations fail closed; no Next.js API or cookie-session fallback is used by this static build.
- The Vite build is not deployed and BotFather is not switched by this project configuration alone.

The legacy Next.js app remains in the repository as a rollback/reference target.
