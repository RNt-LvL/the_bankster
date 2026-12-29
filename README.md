# THE BANKSTER

Minimalist black-and-white B2C / B2B dashboard prototype for TON. It reads account data from the user's connected wallet and supports user-approved native TON transfers through TON Connect. It never custody-holds funds or wallet keys and is not a production financial service.

## Current functionality

- Responsive B2C and B2B dashboard views.
- TON Connect wallet connection; wallet keys remain in the user's wallet.
- Read-only TON account balance and recent transaction activity through a server API route.
- Non-custodial native TON transfers from the connected wallet: recipient and amount are validated locally, a fee reserve is retained, and the wallet must display and approve the transaction. The app never receives private keys.
- Connect a TON wallet to display and copy its public receive address, verified TON/USDT balances, and recent on-chain activity; native TON sends require explicit approval in the connected wallet.
- Read-only USDT jetton balance lookup using the configured official TON USDT master contract.
- USD market-price lookup for TON and USDT when the external price provider is available.
- Wallet data is cleared when the connected address changes or disconnects.
- B2B customers and draft invoices load from a tenant-scoped PostgreSQL API; owners/admins can edit customers and delete only customers without invoices. Draft invoices support optional due dates stored as PostgreSQL DATE values and included in CSV exports. Invoice managers can atomically void draft invoices, with audit events recorded in the same transaction.
- Organization audit log displays the latest 100 customer, invoice, and team events without exposing customer PII; it supports category filters and secure CSV export.
- Team screen lists organization members and roles; owners/admins can change roles and remove eligible non-owner members under server-side permission checks. Existing invoices, customer creator references, and audit history are retained when a member is removed.
- Owners/admins can create, list, and revoke active one-time Telegram team invitations for permitted roles; owners can atomically transfer organization ownership to an existing member, with the previous owner becoming an admin and the change recorded in the audit log; the Team screen shows role, creation/expiry dates, and invitation status. Invitees accept from their own authenticated Mini App session. Invitation codes are shared manually and shown once.
- Members can switch between organizations they belong to; the organization list and every selected workspace are resolved and validated against server-side Telegram membership.
- Dynamic TON Connect manifest served by the application.

## Not connected / not production-ready

- Fiat withdrawals, fiat deposits, and fiat on/off ramps.
- Custodial asset storage, customer deposit acceptance/crediting, private-key management, withdrawals from platform-controlled wallets, and staking execution/rewards.
- Sending assets other than TON (including USDT jetton transfers).
- Payment processing, settlement, payment-volume reporting, fiat rails, card payments, exchange functionality, or company treasury.
- Customer deletion is blocked while any invoice references the customer; removing a member preserves historical records and audit attribution.
- PostgreSQL row-level security (RLS) is enabled and forced on the seven tenant tables in the current preview database, with 16 tenant policies. The Render application connects through the restricted `bankster_runtime_login` role without `BYPASSRLS`; tenant isolation was validated using that exact runtime role, including zero visible tenant rows without organization context and scoped visibility with transaction-local organization context. Migrations `0006` and `0007` establish the fixed-purpose bootstrap functions and tenant policies; migration `0008` adds tenant-scoped delete policies while preserving creator and audit attribution; migration `0009` adds a fixed-purpose SECURITY DEFINER ownership-transfer function that only the restricted runtime role can execute. CI tests the transfer through that runtime role and verifies that direct ownership updates remain denied. Re-run the role/ownership preflight and validate the actual runtime login before applying these migrations in any new environment.
- Authenticated B2B routes require a server-only PostgreSQL connection and migrations `0001`–`0010`. Migrations `0011`–`0020` are now included in `main` and provide asset-ledger groundwork, testnet-only observation, proof-gated deposit-credit constraints, a restricted TON checkpoint store, and removal of direct asset-table write privileges from the application login. Migrations `0011`–`0019` were applied to the connected Neon `production` branch on 2026-12-14 after an isolated migration test; migration `0020` was subsequently applied and its privilege test passed on `production`. The asset-ledger and TON testnet-observation tables are present with forced row-level security. The runtime login can read permitted testnet observations but cannot directly write observations or proof records, read verifier checkpoints, or insert verified proofs. The ledger and deposit tables remain empty; testnet observations remain unverified and are never credited. Applying these migrations does not enable custody, real deposits, withdrawals, or staking. `BANKSTER_DATABASE_URL` is preferred by the application and should point to the restricted runtime login; `DATABASE_URL` is retained as a fallback/recovery connection. The current Render preview is configured with the restricted runtime role and the RLS rollout has been validated. For a new environment, do not apply migrations `0006`/`0007` until the migration owner, restricted runtime role, grants, and RLS behavior have been verified; apply `0008` only after `0007`, then apply `0009_secure_ownership_transfer.sql` and `0010_invoice_due_dates.sql`; run `db/tests/ownership_transfer.sql` with the restricted runtime role available.
- KYC/AML workflows, compliance review, production monitoring, and independent security audit.

Wallet balances and history are read-only account data. Receive displays the public address; native TON send requests are prepared client-side and submitted only through TON Connect after explicit approval in the user's wallet. The app never sees or stores wallet keys. USDT jetton transfers, fiat withdrawals, payment processing, and settlement remain unavailable. B2B operational analytics are calculated from the selected organization's PostgreSQL customer and invoice records; draft invoice values are not payments or revenue, and no payment processor is connected. External API prices and indexed account data may be delayed, rate-limited, or unavailable. The account route uses public TonAPI by default and can use TON Center when `TONCENTER_API_KEY` is configured. Uncached TON account requests pass a bounded process-local admission limiter and return HTTP 429 with `Retry-After` when its burst budget is exhausted. Outbound account-provider requests are serialized and rate-limited per provider host in each application process to reduce upstream HTTP 429 responses. Both controls are process-local safeguards, not distributed or edge-level rate limits; cached account responses do not consume the inbound budget. TON price lookup tries Coinbase, then CoinGecko and Kraken; USDT price lookup tries CoinGecko, then Coinbase and Kraken. Only TON and the recognized TON USDT jetton are currently supported by the account endpoint.

**Never enter or share a seed phrase or private key with this application or anyone assisting with it.**

## B2B data foundation

The PostgreSQL migrations define users linked to an external auth subject, organizations, organization memberships (owner/admin/accountant/viewer), tenant-scoped customers and draft invoices, and an organization audit log. Composite keys prevent an invoice from referencing a customer in another organization. Customer email uniqueness is scoped to each organization. A deferred constraint trigger ensures each organization has exactly one `owner` membership and that it matches `organizations.owner_user_id`, including during atomic ownership transfers. The deferred owner constraint locks the organization row before validating membership consistency, serializing concurrent owner changes. PostgreSQL integration checks in `db/tests/b2b_invariants.sql` cover owner creation, duplicate-owner rejection, owner-removal rejection, atomic transfer, and cross-organization invoice rejection; CI runs these against a disposable PostgreSQL 16 service.

The application now exposes authenticated B2B routes backed by the PostgreSQL adapter. On first authenticated access, it transactionally creates an internal user, a default organization, and the matching owner membership. Customer and invoice reads/writes resolve the signed Telegram session, map it to the internal user, check membership and role for the requested organization, and execute parameterized tenant-scoped SQL. The database is never exposed to the browser. The adapter uses the `postgres` Node.js driver with a small server-side pool and disables prepared statements for compatibility with pooled PostgreSQL endpoints. The current preview uses a Neon Free PostgreSQL database and a restricted Render runtime login. `BANKSTER_DATABASE_URL` takes precedence over the fallback `DATABASE_URL`; both must remain server-only and must never be exposed to the browser. `lib/organization-authz.ts` provides a tested server-side authorization boundary: it maps a verified Telegram session to the internal app user via the `telegram:<id>` auth subject, then loads the role for the requested organization from a repository lookup keyed by both organization and user. The policy grants viewers read-only access, accountants invoice access, admins customer/invoice/member management, and only owners ownership transfer. `lib/b2b-data.ts` adds a tenant-scoped service contract for customer and invoice reads/writes. It re-checks membership and role for every operation, derives the internal actor ID from the verified session, rejects client-supplied tenant/user fields, validates customer fields and exact decimal invoice amounts, and keeps invoices in draft state. Tests cover role-specific access, tenant scoping, malformed inputs, and safe handling of missing customer / duplicate-email conflicts. The service contract is implemented by `lib/postgres-b2b-repository.ts`; `lib/b2b-db.ts` creates the server-only PostgreSQL connection, preferring `BANKSTER_DATABASE_URL` and falling back to `DATABASE_URL`. API endpoints are `/api/b2b/workspace`, `/api/b2b/customers`, `/api/b2b/invoices`, `/api/b2b/audit`, `/api/b2b/members`, `/api/b2b/invitations`, and `/api/b2b/invitations/accept`. Audit reads and member reads require organization membership. Member role updates and removals use same-origin requests, derive the actor from the verified Telegram session, prevent self/owner changes, limit admin permissions, and record audit events in the same PostgreSQL transaction. Customer deletion is tenant-scoped and permitted only when no invoice references the customer; creator/audit attribution remains attached to internal users after membership removal. Customer/invoice operations are tenant-scoped and parameterized. The workspace endpoint creates a default organization for the verified Telegram identity in a single transaction. Organization invitations use random 256-bit one-time tokens; only SHA-256 digests are stored in PostgreSQL. Owners and admins can create invitations for roles they are allowed to grant (admins cannot invite another admin); invitations expire after seven days and are accepted only by an authenticated Telegram session. Existing members cannot consume an invitation, and membership creation, invitation consumption, and the acceptance audit event occur in one transaction. The raw invitation code is returned once to the inviter for manual sharing; no email/SMS/bot delivery integration is configured. The preview's PostgreSQL runtime role and tenant RLS policies have been verified. This remains a prototype: use test data only until remaining operational, legal, compliance, and independent security-review gates are addressed. The database must not be exposed directly to the browser. Invoice records remain drafts; no payment or settlement state is implemented.

## Asset ledger and future staking foundation (merged into main; not production custody)

Migration `0011_asset_custody_staking_foundation.sql` adds tenant-scoped records for asset accounts, ledger transactions and entries, observed deposits, public receive addresses, and staking positions. Migration `0012_immutable_balanced_asset_ledger.sql` adds deferred database-level balance checks for every asset/network pair and makes ledger transactions and entries immutable; corrections must be recorded as reversal transactions. Amounts are stored as integer atomic units. Application validation helpers reject malformed amounts and invalid staking lifecycle dates.

TON finality implementation gate: TON's payment guidance says a shardchain transaction is final only after a masterchain block references the corresponding shardchain state. A future verifier must start from a trusted masterchain block root hash, validate the masterchain block, extract the relevant shard hash, validate the shardchain block against it, and prove the exact account transaction from that block. Merely querying an indexer or TON Center by transaction hash is not this proof. The verifier must also pin/advance trusted masterchain roots safely and reject malformed, stale, or mismatched proof material. The merged TON verifier foundation adds signature/validator-set and forward key-block primitives, an ordered checkpoint coordinator, and a durable checkpoint adapter, but real cryptographic fixtures and full shard-to-masterchain/account/message verification remain launch gates. Until the complete independent verifier and adversarial tests exist, all provider observations stay `unverified` and cannot credit a customer ledger.

Migration `0018_require_verified_proof_for_deposit_credit.sql` adds a separate immutable proof-record table and deferred database guards: a deposit cannot become `credited` without a matching verified TON proof, and a `deposit_credit` ledger transaction cannot commit without that credited deposit and proof. Neither `bankster_runtime` nor the existing `bankster_rls_definer` can insert or mutate proof records. Migration `0019_ton_keyblock_checkpoint_store.sql` now adds separate NOLOGIN checkpoint-owner and verifier roles, a forced-RLS durable masterchain checkpoint table, and fixed-purpose load/CAS functions; the Go adapter uses a separately provisioned verifier login. The initial checkpoint must be operator-seeded from an independently authenticated trust anchor. A complete proof-ingestion worker and transaction-semantic verifier still do not exist, so the guard deliberately blocks all deposit credits.\n\nThis is database and validation groundwork only. Provider-derived TON observations are permanently labelled `unverified`; migration `0016_unverified_ton_observation_finality.sql` enforces that status in PostgreSQL, and the runtime cannot promote an observation to finalized. Migration `0017_ton_testnet_observation_checks.sql` adds tenant-scoped, append-only records for future provider reconciliation outcomes (`provider_seen`, `provider_not_found`, `provider_unavailable`). These are provider reports only, not cryptographic inclusion proofs, and cannot change finality. The authenticated `/api/ton/testnet-observations/check` endpoint records an append-only `provider_seen` result only when the exact transaction hash and logical time are returned; an empty/non-matching response is explicitly inconclusive (not a reorg verdict), while provider failures are recorded as unavailable. TON finality requires checking inclusion through the masterchain; the current TON Center v2 polling path does not provide that proof. The application runtime has read-only access to these tables under forced RLS. No production chain indexer, complete proof-ingestion worker, deposit-credit endpoint, withdrawal workflow, custody-key generation/signing, or staking execution is enabled. A transfer seen on-chain is only an observation; it is not a customer balance. Public receive addresses may be recorded, but this migration does not generate or assign them. No seed phrases or private keys may be stored in PostgreSQL, environment variables, logs, or support tooling.

Do not apply migrations 0011 or 0012 to the live database as part of this draft. Before real custody, the project still needs a jurisdiction-specific legal operating model, independent review of key custody and recovery, chain finality/reorg handling, verified token contracts, immutable balanced posting procedures, reconciliation, withdrawal approvals, and operational incident controls. Staking must remain disabled until a protocol is selected and slashing, unbonding, and reward accounting are reviewed. Use testnet or non-custodial wallet flows for development; do not solicit or accept customer funds.

## Zero-budget operating model

The prototype is designed to run without paid APIs, a paid database, or paid add-ons. TON account data uses public read-only providers by default; optional API keys are not required to start. Market prices use public provider endpoints and may be rate-limited. B2B records are designed for a free persistent PostgreSQL database; the database is not provisioned automatically by this repository. The current preview uses a free hosting tier, which may sleep when idle and is subject to the host's free-tier limits; do not enable paid resources or services for this project without explicit approval.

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

The application has public/read-only TON data dependencies. Missing credentials or upstream outages may limit data availability; they do not enable payment functionality. `BANKSTER_DATABASE_URL` is preferred for the restricted B2B runtime login; `DATABASE_URL` is the fallback/recovery connection. Both must remain server-only (never use a `NEXT_PUBLIC_` prefix).

## Enable persistent B2B storage (zero budget)

The application supports a standard PostgreSQL connection. A current zero-cost option is the [Neon Free plan](https://console.neon.tech/app/projects). Create a project on the **Free** plan only; do not select a paid plan or enable paid usage. Free compute can sleep while idle, but PostgreSQL storage persists.

1. Create a PostgreSQL project in Neon and copy its pooled connection string (the hostname usually contains `-pooler`). Keep it private.
2. For a new deployment, configure `BANKSTER_DATABASE_URL` with the restricted runtime login connection string, keep `DATABASE_URL` as a separate fallback/recovery connection, and set server-only `TELEGRAM_BOT_TOKEN` plus a random `AUTH_SESSION_SECRET` (at least 32 UTF-8 bytes). The existing preview is already configured; do not overwrite its environment variables as part of routine code changes.
3. In the Neon SQL Editor, run these repository migrations **in order**:
   - `db/migrations/0001_b2b_foundation.sql`
   - `db/migrations/0002_enforce_organization_owner.sql`
   - `db/migrations/0003_organization_invitations.sql`
   - `db/migrations/0004_revocable_telegram_sessions.sql`
   - `db/migrations/0005_telegram_initdata_replay_protection.sql`
   - For a new environment only: apply `0006_rls_bootstrap_functions.sql` and `0007_enable_tenant_rls.sql` after completing `db/diagnostics/rls_preflight.sql`, provisioning the dedicated migration owner and restricted runtime login, and validating the exact grants/ownership plan. Then apply `0008_tenant_scoped_deletes.sql` and run `db/tests/rls_delete_policies.sql`. Verify tenant isolation using the restricted runtime login before exposing the app. Do not rerun the RLS rollout as part of routine deployment.
4. Save the Render environment changes and wait for the existing Free service to redeploy. Open the app inside the configured Telegram Mini App. After a valid Telegram sign-in, `GET /api/b2b/workspace` provisions the first organization and owner membership automatically.
5. Verify that `/api/b2b/workspace` returns an organization ID, add a test customer, reload the Mini App, and confirm the record remains.

Never paste the database connection string, bot token, or session secret into chat, GitHub source files, or a `NEXT_PUBLIC_` variable. The Neon Free production branch was in `ready` state during the latest infrastructure check. Free-plan quotas can still pause database operations when limits are reached; check the Neon project status before diagnosing an application write failure. Do not enable paid billing for this project.

## TON Connect and Telegram

The TON Connect manifest is served dynamically at `/tonconnect-manifest.json` and derives its application URL from the current origin.

To use the app as a Telegram Mini App:

1. Create a bot with Telegram's official BotFather.
2. Deploy the application to an HTTPS host.
3. Configure the Mini App URL / menu button in BotFather.
4. Open and test the app in Telegram clients on iOS, Android, and Desktop.

Telegram Mini App identity is validated server-side. `lib/telegram-auth.ts` verifies Telegram's HMAC and five-minute freshness window. `lib/telegram-session.ts` creates a short-lived HMAC-signed token containing a random session ID; PostgreSQL migrations `0004_revocable_telegram_sessions.sql` and `0005_telegram_initdata_replay_protection.sql` store revocable session records and one-time Telegram initData signature hashes. Login consumes the validated initData signature atomically before persisting a session and issuing the Secure, HttpOnly, SameSite=Lax cookie. Protected B2B routes, the session endpoint and workspace/invitation routes check the server-side session record; logout revokes that record before clearing the cookie. Replayed initData signatures are rejected, and authenticated requests fail closed if PostgreSQL is unavailable. The official Telegram Mini App SDK is loaded by the root layout; inside Telegram the dashboard submits `initData`, checks the session, and offers a sign-out control. Configure server-only `TELEGRAM_BOT_TOKEN`, `BANKSTER_DATABASE_URL` (preferred restricted runtime login), `DATABASE_URL` (fallback/recovery), and a random `AUTH_SESSION_SECRET` of at least 32 UTF-8 bytes. Do not prefix either secret with `NEXT_PUBLIC_`, trust client-provided Telegram user IDs, or expose secrets to the browser.

## Security requirements before launch

- Keep signing and private keys in the user's wallet; never request or store seed phrases/private keys.
- Validate all upstream API responses, handle rate limits, and communicate stale/unavailable data clearly.
- Verify token master addresses against authoritative sources; never trust a token ticker alone.
- Before treating native TON transfers as production-ready, complete end-to-end testing across supported wallets and clients for approval, fees, rejection, expiry, network switching, and on-chain confirmation/history. The current UI reports wallet acceptance, not final settlement.
- Verify edge-level rate limiting, security headers, dependency scanning, and security monitoring in the deployment environment; the current TON API limiter is process-local defense-in-depth, not a distributed edge control.
- Verify that the Render proxy overwrites/normalizes `X-Forwarded-Host` and `X-Forwarded-Proto` before relying on them in same-origin checks.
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

The current `main` branch contains the B2B workspace, Telegram authentication with revocable sessions and replay protection, organization membership and invitations, tenant-scoped customer and draft-invoice APIs, customer editing/deletion, member role management/removal, audit filtering/export, and PostgreSQL RLS. Recent changes include [PR #21](https://github.com/RNt-LvL/the_bankster/pull/21) (selected organization heading) and [PR #22](https://github.com/RNt-LvL/the_bankster/pull/22) (organization-backed operational analytics). The preview is deployed on Render Free and uses Neon Free PostgreSQL. CI runs application tests, lint, production build, migration checks, and RLS migration-role assertions. A successful CI run and live deploy do not replace end-to-end Telegram-client testing, independent security review, or production-readiness checks.

A successful build/CI run does not replace live wallet testing, security review, or production readiness checks.


### TON testnet deposit observer and persistence

The merged asset-ledger foundation provides `GET /api/ton/testnet-deposits?address=<wallet>` for read-only inspection and an authenticated `POST /api/ton/testnet-deposits` sync path. The POST requires a valid Telegram session, an active server-side session record, same-origin request validation, and owner/admin/accountant membership in the supplied organization. It queries TON Center testnet and persists only native TON inbound observation facts through narrowly scoped SECURITY DEFINER database functions. Each organization is limited to 50 watched addresses; watch addresses and immutable observation rows are tenant-isolated by RLS, and repeated transaction hashes are ignored. Authenticated `GET /api/ton/testnet-observations?organizationId=<id>` returns the tenant's stored observation history (optionally filtered by `address` and capped at 100 rows). Responses remain explicitly marked `observationOnly: true` and `ledgerCredited: false`. No asset account, customer balance, ledger entry, withdrawal, custody key, or staking action is created. Migrations `0014_ton_testnet_pagination_cursor.sql` and `0015_ton_testnet_backfill_completion.sql` store a tenant-scoped TON Center `lt` + `hash` cursor and a durable historical-backfill completion marker per watched address. Each authenticated sync reads one page of up to 100 chain transactions, persists inbound observations and advances the cursor in one database transaction. A short page marks the current history edge; later syncs poll only the newest page and do not restart the historical backfill. This is bounded page-by-page testnet history backfill, not a production chain indexer: no chain finality/reorg policy, archival-history guarantee, USDT jetton support, or automatic ledger posting is implemented. It must not be used to represent mainnet deposits or proof of customer funds.

The B2B workspace now includes a localized **Deposits** view for syncing a public TON testnet address and reviewing the organization's saved observations. The view is explicitly marked testnet-only and observation-only. It does not display these transfers as customer balances. Each sync reads up to 100 TON testnet transactions and the UI indicates whether an older page remains; repeat syncs to continue the bounded historical backfill. Do not use it as a production deposit monitor.


## Current Serverless deployment status (2026-12-23)

The Bankster Telegram Mini App is served as a static site from the existing Telegram Serverless project at `https://app8830868593.tgcloud.ai/`. The production B2B API is the Neon Function `banksterapi` on branch `br-little-pond-bg08380j`; the app's Telegram Serverless modules use the production branch URL. The legacy Render web service and static backup are retained for rollback and must not be removed until production feature parity and recovery are accepted.

The deployed Serverless surface includes the Mini App, Telegram-authenticated B2B endpoints, TON account reads, testnet observation endpoints, and queued TON history/market-price tasks. Production health and negative-authentication smoke checks pass. The user has confirmed that the Mini App opens inside Telegram and that the Business/organization pages load. The full B2B mutation matrix has passed against the isolated Neon test branch; production writes still require a controlled end-to-end check using real Telegram identity and reversible test records.

**TON payments are not enabled.** Testnet observations are evidence only and do not credit balances. The Go proof-verifier package passes unit tests and static analysis but is not yet a deployed worker or complete light client. The production TON checkpoint table is unseeded, no production proof-to-ledger writer is installed, and mainnet credit remains disabled. Do not apply migration `0024_atomic_testnet_deposit_credit.sql` to production.

The `talentsignal-ai/` directory is a separate static HR-tech portfolio prototype deployed through its own GitHub Pages workflow; it is not part of the Bankster Telegram backend.
