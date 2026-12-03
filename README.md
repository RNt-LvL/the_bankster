# THE BANKSTER

Minimalist black-and-white B2C / B2B dashboard prototype for TON. It provides read-only account data plus a non-custodial TON send request through the user's connected wallet. It does not custody funds or provide production financial services.

## Current functionality

- Responsive B2C and B2B dashboard views.
- TON Connect wallet connection; wallet keys remain in the user's wallet.
- Read-only TON account balance and recent transaction activity through a server API route.
- Receive TON: display and copy the connected wallet's public TON address.
- Send TON from the connected wallet through TON Connect, with raw/friendly address checksum checks, exact uint64 nanoTON amount parsing, TON mainnet enforcement, a minimum 0.1 TON fee reserve, and explicit wallet approval.
- Read-only USDT jetton balance lookup using the configured official TON USDT master contract.
- USD market-price lookup for TON and USDT when the external price provider is available.
- Wallet data is cleared when the connected address changes or disconnects.
- B2B overview clearly marks business metrics as not connected instead of displaying fabricated figures.
- Dynamic TON Connect manifest served by the application.

## Not connected / not production-ready

- Fiat withdrawals, fiat deposits, and fiat on/off ramps.
- Sending assets other than TON (including USDT jetton transfers).
- Payment processing, fiat rails, card payments, or exchange functionality.
- B2B invoices, customer records, company accounts, or payment-volume backend.
- Persistent application database, authenticated business backend, and admin panel. The tenant-scoped PostgreSQL schema is in `db/migrations/0001_b2b_foundation.sql`; `0002_enforce_organization_owner.sql` adds a deferred database invariant requiring exactly one owner membership matching each organization's owner. These migrations are not yet provisioned or connected.
- KYC/AML workflows, compliance review, production monitoring, and independent security audit.

TON receive and wallet-approved TON sends are implemented, but they have not yet completed end-to-end testing with multiple real wallets. The wallet performs final validation and requires the user to approve every transfer; blockchain fees apply and confirmed transfers are irreversible. B2B demo metrics are not live financial data. External API prices and indexed account data may be delayed, rate-limited, or unavailable. The account route uses public TonAPI by default and can use TON Center when `TONCENTER_API_KEY` is configured. TON price lookup tries Coinbase, then CoinGecko and Kraken; USDT price lookup tries CoinGecko, then Coinbase and Kraken. Only TON and the recognized TON USDT jetton are currently supported by the account endpoint.

**Never enter or share a seed phrase or private key with this application or anyone assisting with it.**

## B2B data foundation

The PostgreSQL migrations define users linked to an external auth subject, organizations, organization memberships (owner/admin/accountant/viewer), tenant-scoped customers and draft invoices, and an organization audit log. Composite keys prevent an invoice from referencing a customer in another organization. Customer email uniqueness is scoped to each organization. A deferred constraint trigger ensures each organization has exactly one `owner` membership and that it matches `organizations.owner_user_id`, including during atomic ownership transfers. The deferred owner constraint locks the organization row before validating membership consistency, serializing concurrent owner changes. PostgreSQL integration checks in `db/tests/b2b_invariants.sql` cover owner creation, duplicate-owner rejection, owner-removal rejection, atomic transfer, and cross-organization invoice rejection; CI runs these against a disposable PostgreSQL 16 service.

This is still a schema foundation, not a connected database. The application must verify the signed-in identity and organization membership on the server for every read and write before real business data is stored. `lib/organization-authz.ts` provides a tested server-side authorization boundary: it maps a verified Telegram session to the internal app user via the `telegram:<id>` auth subject, then loads the role for the requested organization from a repository lookup keyed by both organization and user. The policy grants viewers read-only access, accountants invoice access, admins customer/invoice/member management, and only owners ownership transfer. `lib/b2b-data.ts` adds a tenant-scoped service contract for customer and invoice reads/writes. It re-checks membership and role for every operation, derives the internal actor ID from the verified session, rejects client-supplied tenant/user fields, validates customer fields and exact decimal invoice amounts, and keeps invoices in draft state. Tests cover role-specific access, tenant scoping, malformed inputs, and safe handling of missing customer / duplicate-email conflicts. The service contract now has `lib/postgres-b2b-repository.ts`, a parameterized PostgreSQL adapter that scopes membership, customer, and invoice queries by organization, preserves numeric invoice amounts as text, maps unique-email conflicts, and rejects cross-organization customer references. Its executor is deliberately injected and has no database-driver dependency. The adapter is covered by query-contract tests, but no PostgreSQL driver, persistent database connection, or B2B API route is configured in the deployed app yet; therefore this adapter is not active endpoint protection and records are not yet persisted by the preview. The database must not be exposed directly to the browser. Invoice records remain drafts; no payment or settlement state is implemented.

## Zero-budget operating model

The prototype is designed to run without paid APIs, a paid database, or paid add-ons. TON account data uses public read-only providers by default; optional API keys are not required to start. Market prices use public provider endpoints and may be rate-limited. B2B demo records stay in the browser and are not backed by a hosted database. The current preview uses a free hosting tier, which may sleep when idle and is subject to the host's free-tier limits; do not enable paid resources or services for this project without explicit approval.

## Run locally

Requirements: Node.js 22+ and npm (the test command uses Node's built-in TypeScript stripping).

```bash
npm ci
cp .env.example .env.local
npm run dev
```

Open http://localhost:3000.

## Environment configuration

Optional API credentials can be supplied in `.env.local`:

- `TONCENTER_API_KEY` — optional TON Center API access; when absent, the account endpoint uses public TonAPI.
- `TONAPI_KEY` — optional TonAPI bearer token for managed API access / higher quotas.
- `COINGECKO_DEMO_API_KEY` — optional CoinGecko Demo API access for market prices.

The application has public/read-only data dependencies. Missing credentials or upstream outages may limit data availability; they do not enable payment functionality.

## TON Connect and Telegram

The TON Connect manifest is served dynamically at `/tonconnect-manifest.json` and derives its application URL from the current origin.

To use the app as a Telegram Mini App:

1. Create a bot with Telegram's official BotFather.
2. Deploy the application to an HTTPS host.
3. Configure the Mini App URL / menu button in BotFather.
4. Open and test the app in Telegram clients on iOS, Android, and Desktop.

Telegram Mini App identity must be validated server-side before any authenticated or user-specific backend functionality is added. `lib/telegram-auth.ts` implements Telegram's HMAC verification and returns a validated minimal user object; `tests/telegram-auth.test.ts` covers tampering, token mismatch, timestamps, malformed payloads, and user validation. `lib/telegram-session.ts` adds a tested stateless HMAC-signed session token with a one-hour default lifetime, strict secret/TTL checks, and Secure, HttpOnly, SameSite=Lax, host-only cookie helpers; `tests/telegram-session.test.ts` cover signing, tampering, expiry, and cookie attributes. The server now exposes `POST /api/auth/telegram` (accepts Telegram `initData` in a same-origin JSON request and sets a signed Secure/HttpOnly session cookie), `GET /api/auth/session` (checks that cookie), and `POST /api/auth/logout` (clears the cookie). The official Telegram Mini App SDK is loaded by the root layout; inside Telegram the dashboard submits `initData`, checks the session, and offers a sign-out control. The login route verifies Telegram HMAC and the five-minute freshness window before issuing a one-hour session. The session identity is not yet linked to a database-backed user or membership repository. Sessions are stateless: logout clears the browser cookie but cannot revoke a copied token before expiry, and initData can be replayed within its freshness window. No persistent session/revocation store, one-time initData replay protection, or DB-backed user/org authorization is active. Configure server-only `TELEGRAM_BOT_TOKEN` and a random `AUTH_SESSION_SECRET` of at least 32 UTF-8 bytes. Do not prefix either variable with `NEXT_PUBLIC_`, trust client-provided Telegram user IDs, or expose either secret to the browser.

## Security requirements before launch

- Keep signing and private keys in the user's wallet; never request or store seed phrases/private keys.
- Validate all upstream API responses, handle rate limits, and communicate stale/unavailable data clearly.
- Verify token master addresses against authoritative sources; never trust a token ticker alone.
- Test wallet-approved transfers with multiple TON mainnet wallets and verify address checksum handling, fees, rejection, expiry, and post-confirmation history before public launch.
- Add authenticated backend controls, rate limiting, secure headers, dependency scanning, and security monitoring.
- Complete independent security, legal, and compliance reviews before offering real-money services.
- Obtain jurisdiction-specific legal advice before offering exchange, custody, fiat on/off ramps, cards, or other regulated financial services.

## Architecture

```text
Browser / Telegram Mini App
  └─ Next.js application
       ├─ B2C / B2B dashboard
       ├─ TON Connect UI
       │    └─ User-controlled TON wallet
       ├─ Dynamic TON Connect manifest
       └─ Read-only account API
            ├─ TonAPI by default (balance, history, and USDT jetton lookup)
            ├─ TON Center when configured (with cross-provider fallback)
            └─ Coinbase / CoinGecko / Kraken (USD price fallbacks)
```

## Current development status

The active development branch is `feat/b2b-b2c-dashboard`. Changes are proposed through pull request #1; do not commit directly to `main`.

A successful build/CI run does not replace live wallet testing, security review, or production readiness checks.
