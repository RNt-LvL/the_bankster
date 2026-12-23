# Telegram Serverless migration — current verified status (2026-12-23)

This section supersedes earlier status statements below where they conflict. It records only work verified in the current production Telegram Serverless deployment and current Neon production branch.

## Deployed and verified

- Repository: `RNt-LvL/the_bankster`, branch `migration/telegram-serverless`.
- Telegram Mini App: `https://app8830868593.tgcloud.ai/`.
- Latest verified Telegram Serverless snapshot: revision **65**.
- SQLite schema audit passed: **20 required tables** and **21 required triggers** present.
- The recurring `ton-testnet-observation-sweep` schedule is configured.
- The B2B local SQLite repository and write handlers are deployed. Reads/writes for an organization are served locally only after its migration marker is complete; migrated organizations fail closed instead of silently falling back to stale Neon data. Tenant writes are serialized with a per-organization cache lock. Soft-deleted memberships are excluded from local reads and still count as migrated for fail-closed routing.
- The owner-only Neon export endpoint is deployed in production Neon Function `banksterapi` (deployment **11**). Health returned `databaseReady: true`; invalid Telegram initData returned HTTP 401. The endpoint exports only the owner's organization and related B2B/asset rows; it does not export Telegram sessions or replay tokens.
- The owner workspace automatically attempts the one-time import on load and also exposes a manual retry. The importer is resumable/idempotent, uses a digest marker, verifies imported rows and per-table counts, and uses an import lock.
- A production-runtime import smoke test passed with **14 synthetic rows**, row parity, idempotent re-run, and cleanup. This is a fixture test, **not** the user's production data import.
- TON observation smoke passed in Telegram Serverless: provider adapter, bounded continuation/requeue, and provider re-check. Observations remain explicitly `unverified`; no ledger entries, deposits, or verified proofs were created.
- TON crypto primitive smoke passed in Telegram V8: BOC cell hashing, Merkle-proof committed-root comparison, Ed25519 verification, validator node-id derivation, and block-signature payload encoding.
- Four TON credit guards are installed. Smoke tests confirmed that credited deposits and TON ledger insert/update attempts are rejected until verifier integration. `mainnetCreditEnabled` remains false.
- The test branch Neon live smoke and the production Neon Function health/auth probes passed in the latest successful deployment workflow.

## Still not complete — do not cut over or disable rollback

1. **Real Neon → Telegram SQLite import has not run.** The latest production `checkBanksterMigrationStatus` reports zero imported organizations and zero completed imports. The production Neon B2B source currently contains one app user, one organization, one membership, one customer, zero invoices, one audit event, and one invitation. Asset/TON source tables are empty. No production row contents were copied into GitHub or this document.
2. **B2B cutover is not complete.** The real owner import must run from the Mini App with Telegram's verified initData. After that, verify the production row counts/digest and exercise reads and writes. Until then, Neon fallback remains for the not-yet-imported organization.
3. **TON cryptographic verification is not complete.** The JS modules currently verify cell hashes, a Merkle proof's committed root, validator-set ConfigParam 34 structure, and Ed25519 signatures against a supplied validator set. They do not yet establish an authenticated masterchain trust chain, authenticate validator-set transitions, parse and validate the full masterchain block-proof chain, establish fork choice/finality, or bind a deposit to a verified transaction-inclusion proof under a trusted checkpoint.
4. **Replay protection is partial.** Observation/deposit uniqueness and ledger idempotency constraints exist, but no verified TON deposit can be credited. The credit guards intentionally block all TON deposit-credit and TON ledger writes.
5. **Full testnet deposit-to-ledger cycle is not enabled.** Observation and provider re-check work; credit is deliberately blocked pending the complete light-client/finality verifier and authenticated checkpoint.
6. **Neon Function is still a dependency** for the one-time export and for any organization not yet imported. Remove the runtime fallback/export only after the real import, parity checks, and acceptance tests.
7. **Render remains active as rollback.** Do not disable/delete the Render preview or CDN until the data import, B2B cutover, TON verification, and testnet acceptance checks are complete.

## Required next gate

Open the Bankster Mini App in Telegram using the owner account and let the B2B workspace's one-time import complete (or use its “IMPORT LEGACY DATA” retry). Then run `checkBanksterMigrationStatus`, compare the imported counts/digest with Neon, and exercise the B2B workspace. Do not send initData or bot tokens in chat. The import action sends the verified initData directly from the Mini App to the owner-scoped export route.

# Telegram Serverless migration progress

Date: 2026-12-23  
Branch: `migration/telegram-serverless`  
PR: [#57 — WIP Telegram Serverless migration](https://github.com/RNt-LvL/the_bankster/pull/57)

## Stage 1 — static Mini App

**Status: deployed**

- Existing Bankster React UI, styles, TON Connect provider and public assets are built with Vite into a static SPA.
- Mini App is hosted at https://app8830868593.tgcloud.ai/.
- Browser code no longer depends on Next.js API routes or Bankster cookie-session login.
- Verified Telegram profile and read-only TON account endpoints are deployed.
- The quote-refresh task is in the targeted deployed module set.
- CI validates the static output and smoke-tests the hosted app.
- Existing Next.js/Render app remains available as rollback.

## Stage 2 — backend implemented and isolated E2E-tested; Telegram cutover pending

### Deployment configuration change (2026-12-23)

- Extracted the Neon Function URL from `bankster-api-core.js` into `tgcloud/lib/backend-config.js`.
- The current migration source is explicitly pinned to the isolated test branch `br-gentle-salad-bgd000mg`; a unit test checks the environment marker, branch ID and HTTPS host.
- Telegram Serverless projects are one-bot projects and do not expose Node.js `process.env` in runtime modules. Production must therefore be deployed as a separately linked Telegram Serverless project/bot with a separately reviewed backend config and separate CLI access credentials. No production URL has been inserted and no endpoint modules have been pushed.

### Neon Function vertical slice

- Neon Function `banksterapi`, deployment 27, is active on isolated test branch `br-gentle-salad-bgd000mg`, Node.js 24.
- `BANKSTER_DATABASE_URL` is a Neon Function secret containing a scoped `bankster_runtime_login` connection (LOGIN + NOBYPASSRLS, inherits `bankster_runtime`).
- The function independently verifies Telegram WebApp initData, checks auth-date freshness, rejects duplicate parameters and compares the signed user ID with the platform identity returned by the Telegram adapter.
- Health smoke executes `SELECT 1` through the scoped DB connection. Latest response: HTTP 200, `databaseReady: true`, build version 5.
- The isolated test branch currently has synthetic CI credentials in `TELEGRAM_BOT_TOKEN` and `TELEGRAM_TEST_BOT_TOKEN`, with `BANKSTER_ALLOW_TEST_INITDATA=true` and `BANKSTER_TEST_BRANCH_ID=br-gentle-salad-bgd000mg`. This test fallback is gated to the isolated branch. The real BotFather token is still not configured.

### B2B and TON routes

- Neon Function implements organizations, workspace GET/bootstrap POST, customers CRUD, invoices GET/create/void, members GET/role change/removal, audit JSON/CSV, invitations list/create/revoke/accept, ownership transfer, and TON testnet deposit observations/read/check routes.
- GitHub Actions run #173 (`51196173967`) passed the live isolated route smoke using signed synthetic Telegram identities. It covered tenant membership, role boundaries (owner/admin/accountant/viewer), CRUD, audit JSON/CSV, invitation acceptance/replay rejection, ownership transfer, and testnet observation persistence/read/check paths.
- The adapter rejects a successful Neon response if its verified Telegram user ID differs from the platform-verified `ctx.initData.user.id`.
- Testnet routes store unverified observations only; no testnet or mainnet ledger crediting was moved.

### Test-branch database hardening

Applied only to the isolated test branch (not production):
- `0021_atomic_member_role_updates.sql`: role changes use a fixed-purpose SECURITY DEFINER function.
- `0022_customer_update_rls_policy.sql`: adds tenant-scoped customer UPDATE policy; narrow column grants remain.
- `0023_preserve_invitation_attribution.sql`: invitation history references `app_users`, so accepted members can be removed without violating invitation FKs.
- RLS probes with the scoped login returned no tenant rows without tenant context. The repeatable synthetic fixture seed is in `tests/neon-live-fixture.sql` and is scoped to the isolated branch.

### Telegram Serverless endpoint modules and tasks

- Dedicated endpoint modules exist for all B2B routes and TON testnet routes, using `tgcloud/lib/bankster-api.js` to call Neon and compare the two identity sources.
- Those B2B/TON modules are **not deployed**. The real BotFather token is not configured in the Neon Function; the current secret is a synthetic CI-only value.
- `syncTonTestnetObservations` is refactored into a pure helper with unit tests for lock collisions, page continuation, cleanup and bounded retries. It is **not deployed**.
- `refreshTonMarketPrices` is included in the targeted deployed module set.
- The targeted Telegram push deliberately excludes unverified B2B/TON endpoints and the backfill task until real Telegram auth is configured.

### Static Mini App follow-up fix (2026-12-23)

- Fixed audit CSV export to call the Telegram Serverless bridge and download the returned CSV blob. The previous browser navigation to `/api/b2b/audit` would have requested a non-existent static-host route instead of invoking the Serverless endpoint.
- CI run #51201615077 passed after the change: unit suite, TypeScript, Next.js rollback build, Vite static build and output verification.

## Validation

- GitHub Actions run #173 (`51196173967`) passed: syntax checks, complete test suite, TypeScript, Next.js rollback build, Vite build, Telegram CLI access check, targeted static deployment, hosted Mini App smoke, Neon health/DB smoke and isolated B2B/TON live route smoke.
- GitHub Actions run #136 (`51192615678`) passed the backfill task unit tests.
- Run #141 (`51193172666`) passed the platform/Neon identity comparison tests.
- No actual Telegram user's initData has yet been tested end-to-end through the Telegram Serverless adapter because the real BotFather token is not provisioned.

## Remaining Stage 2 work

1. Replace the synthetic `TELEGRAM_BOT_TOKEN` secret in the isolated Neon Function with the real Bankster BotFather token.
2. Targeted-deploy the B2B/TON Telegram endpoint modules and `syncTonTestnetObservations` task.
3. Verify a real Mini App request through Telegram Serverless and compare platform identity with Neon-verified identity.
4. Observe backfill task continuation with real Telegram-signed initData and test positive provider reconciliation.
5. Only after a separate rollout approval: plan production DB migration, BotFather URL change and production cutover.

## Safety / non-actions

- No production Neon schema, data, role, grant, policy, key or credential was changed.
- No production Render service, BotFather Mini App URL, production Mini App cutover, payment/deposit write path or ledger crediting was changed.
- No Neon production branch migration or Telegram Serverless DB schema migration was run.
- No full `tgcloud push` mirror was run.
- PR #57 remains draft/open and unmerged.

## Stage 3 — Neon access and tenant isolation

**Status: isolated test branch validated; production cutover pending**

### Read-only production schema audit

- Production branch `br-little-pond-bg08380j` already contains the core B2B/asset tables, forced RLS on the inspected tenant and ledger tables, and the checkpoint/proof schema from earlier migrations.
- The production `bankster_runtime_login` is LOGIN + INHERIT + NOBYPASSRLS and has no direct INSERT privilege on deposits, ledger transactions or verified proofs.
- The production `bankster_ton_verifier` and checkpoint-owner roles are NOLOGIN, NOBYPASSRLS and have no direct DML on deposits, ledger or proofs.
- Production `business_customers` currently has no tenant-scoped UPDATE policy; migration `0022_customer_update_rls_policy.sql` adds it on the isolated branch. Migrations 0021–0024 have not been applied to production.
- A read-only query as `bankster_runtime_login` with no tenant context returned zero rows for organizations, memberships, customers, invoices, asset accounts and deposits, confirming the production RLS default-deny behavior.
- This was a schema/role/policy metadata inspection and zero-row RLS probe only. No production rows or schema were changed.
- Do not apply 0021–0024 before the old-app compatibility window and real Telegram backend cutover are planned; applying them early could alter behavior of the still-live legacy app.


- The Neon Function uses a dedicated `bankster_runtime_login` connection secret, with a NOBYPASSRLS read/write role that inherits the narrowly scoped `bankster_runtime` grants.
- The function independently validates Telegram initData and binds the resulting Telegram ID to the platform-verified Serverless identity before any route operation.
- RLS, membership checks and PostgreSQL transactions were exercised on the isolated test branch, including cross-organization denial.
- Migrations 0021–0024 have only been applied to the isolated test branch. Production RLS/schema/roles/grants remain unchanged.

## Stage 4 — TON and payments

**Status: read-only TON deployed; testnet proof-credit SQL boundary tested; verifier integration pending**

- Read-only TON balance/history is available through the deployed `getTonAccount` endpoint; quote refresh runs in a Serverless Task.
- Testnet observation endpoints are implemented but not deployed; observations remain unverified and never credit the ledger.
- Added test-branch migration `0024_atomic_testnet_deposit_credit.sql`, with a NOLOGIN proof-owner role and an EXECUTE-only verifier boundary. Its function is hard-coded to `ton-testnet` and atomically records proof, ledger entries and deposit status using an idempotency key.
- `db/tests/verified_testnet_deposit_credit.sql` passed on the isolated Neon test branch: first credit, duplicate delivery, mismatched replay, wrong receive address, fractional amount, balanced entries and no direct verifier table writes.
- The Go TON proof verifier remains testnet-only for end-to-end account-history checks. It is not connected to the SQL credit function; there is no verifier login or pinned checkpoint provisioned, and no real chain deposit was credited. Mainnet credit remains impossible.

## Stage 5 — cutover

**Status: static site published; BotFather and production cutover intentionally pending**

- Hosted Vite Mini App URL: https://app8830868593.tgcloud.ai/.
- CI run #173 (`51196173967`) passed validation, builds, CLI access, static deployment and hosted-app smoke.
- The BotFather Mini App URL has not been changed. No production Neon migration, production payment operation or production switch has been performed.
- Real Telegram end-to-end auth is still blocked on provisioning the real BotFather token as a write-only Neon Function secret; the synthetic token remains isolated to the test branch.


## Production cutover runbook

The ordered gates for real Telegram identity, targeted backend deployment, production Neon migration, TON verifier readiness and the final BotFather switch are documented in [TELEGRAM_SERVERLESS_PRODUCTION_CUTOVER.md](TELEGRAM_SERVERLESS_PRODUCTION_CUTOVER.md). BotFather remains the final manual action and has not been changed.


## Stage 6 — production-schema shadow API (2026-12-23)

**Status: deployed and database health verified; Telegram auth intentionally not enabled**

- Created Neon branch `bankster-serverless-shadow` (`br-lively-math-bgrzu6ln`) as a child snapshot of production branch `br-little-pond-bg08380j`. Production remains unchanged.
- Deployed the same `banksterapi` Node.js 24 function bundle used by the isolated Stage 2 tests. Shadow deployment 1 is active.
- Configured only the branch-scoped `BANKSTER_DATABASE_URL` using `bankster_runtime_login`; no Telegram bot token or test-only auth fallback was added.
- Health endpoint returned HTTP 200 with `databaseConfigured: true` and `databaseReady: true`.
- A direct RLS probe as `bankster_runtime_login` returned zero visible organizations, customers and invoices without tenant context.
- This shadow function is not connected to Telegram Serverless and cannot authenticate real Telegram initData until the real BotFather token is provisioned as a Neon Function secret. Do not route production traffic to this shadow branch yet.


### Stage 6 follow-up — Telegram secret provisioned (2026-12-23)

- The shadow Neon Function deployment was updated to include the write-only secret key `TELEGRAM_BOT_TOKEN`, alongside `BANKSTER_DATABASE_URL`.
- Neon confirms the secret key is present in the active deployment. Secret values are not readable through the deployment API, so this confirms configuration presence, not that the value is correct or belongs to the active Bankster bot.
- The shadow health endpoint still reports the database ready. This does not test Telegram initData authentication.
- A live request signed by the active bot has not yet been submitted directly to the shadow function, so real Telegram authentication remains unverified.
- The active Telegram Serverless app's `tgcloud/lib/backend-config.js` still points at the isolated test branch `br-gentle-salad-bgd000mg`. No app endpoint routing change has been deployed.
- Attempted to disable Neon autosuspend for the shadow compute using `suspend_timeout_seconds: -1`; Neon rejected the change because this account does not permit modifying the suspend interval. Current compute autoscaling remains 0.25–1 CU with the account's existing suspend policy.
- No production BotFather URL, production Neon branch, or legacy Render service was changed.


## Stage 7 — production-branch Neon Function bootstrap (2026-12-23)

**Status: deployed; database health verified; Telegram secret still required**

- Created Neon Function `banksterapi` on the existing production branch `br-little-pond-bg08380j`, using Node.js 24 and the production branch's least-privilege `bankster_runtime_login` connection.
- Active deployment 1 completed successfully. The health endpoint returned `ok: true`, `databaseConfigured: true`, and `databaseReady: true`.
- The production function currently has only `BANKSTER_DATABASE_URL`. It does not yet have `TELEGRAM_BOT_TOKEN`, so authenticated B2B/TON requests are not enabled.
- No production schema migration or data mutation was performed. Existing legacy Render service and BotFather URL remain unchanged.
- The production function is not yet referenced by the deployed Mini App; no user traffic has been routed to it.
- A first attempt to set concurrency was rejected because concurrency is not available as a configurable parameter on this Neon project; deployment completed with the platform-reported concurrency setting.


## Stage 8 — production database and existing Telegram Serverless cutover (2026-12-23)

**Status: production API routes deployed; real-user authentication and Mini App verification pending**

- The existing production Neon Function `banksterapi` is active on branch `br-little-pond-bg08380j`, deployment 2, Node.js 24. Neon confirms both `BANKSTER_DATABASE_URL` and `TELEGRAM_BOT_TOKEN` secret keys are configured. Secret values remain write-only.
- Production `/health` returned HTTP 200 with `databaseReady: true`. A malformed initData probe returned HTTP 401 (not 503), confirming the verifier is configured; this does not prove that the configured token is the correct BotFather token.
- Applied production migration logic `0021_atomic_member_role_updates`, `0022_customer_update_rls_policy`, and `0023_preserve_invitation_attribution`; catalog checks confirmed the procedure, policy and new invitation constraints.
- Applied the narrow prerequisite grant from `0008_b2b_customer_update_grant.sql` for UPDATE on `business_customers(name,email,updated_at)`. Verified those exact column grants and re-ran the RLS probe as `bankster_runtime_login`; without tenant context it still sees zero organizations, customers, invoices and deposits.
- Updated `tgcloud/lib/backend-config.js` to point the existing Telegram Serverless project to production Neon; no second bot or new Telegram project was created.
- GitHub Actions run #189 (`51212589324`) passed validation, all 229 automated tests (223 pass, 5 skipped), Neon function bundle build, Telegram CLI access, static deployment and production health/auth-negative smoke checks.
- Deployed the static Mini App and B2B/TON-testnet endpoint modules, shared authorization/backend libraries and the TON testnet observation sync task to the existing Telegram Serverless project. The hosted Mini App and its asset smoke checks passed.
- TON testnet routes remain observation-only; no mainnet or ledger credit path was enabled.
- Real signed initData from the user's Telegram session has not yet been verified end-to-end against the production function. The user must open the existing Mini App inside Telegram and confirm the Business workspace loads; then verify safe read routes and controlled writes.
- BotFather Mini App URL and legacy Render service have not been changed. Keep Render available for rollback until the live Telegram check and feature parity checks pass.
- Neon did not permit disabling compute autosuspend for this account; zero cold starts cannot be guaranteed.


## Stage 9 — live Telegram confirmation and production task correction (2026-12-23)

**Status: Mini App and core API are live on Serverless; TON proof verification and full payment settlement remain incomplete.**

### Confirmed in production
- The user opened the configured Mini App inside Telegram and confirmed that the app loads and the Business/organization pages work. This is the first user-confirmed real Telegram session check; it is stronger than an anonymous browser smoke test, but it does not prove every route or mutation.
- Production Neon Function `banksterapi` is active on `br-little-pond-bg08380j`, deployment 3, Node.js 24. Neon reports `BANKSTER_DATABASE_URL` and `TELEGRAM_BOT_TOKEN` secret keys present. Secret values remain write-only.
- The production health endpoint returned HTTP 200 with `databaseReady: true`; malformed Telegram initData returned HTTP 401.
- The existing Telegram Serverless project is serving the static Mini App and the B2B/TON endpoint modules. GitHub Actions run #192 (`51218142591`, commit `7db921301becd1829b9ef5937af61301153323e2`) passed all four jobs. Its deployment log fetched the TGCloud snapshot as revision 8 (25 modules), reported no remaining file changes to deploy, and passed hosted Mini App plus production Neon health/auth-negative smoke checks.
- Fixed `tgcloud/lib/ton-testnet-sync-task.js` to take its API base URL from `BANKSTER_BACKEND.baseUrl`, rather than a hard-coded test-branch URL. Added a regression test asserting the configured production URL and excluding the test branch ID. Run #192 passed the full test/build/deploy workflow.
- Render remains available as rollback; it has not been deleted or disabled.

### Still not complete — do not describe the whole project as fully migrated
- The Go TON proof verifier is not deployed as a production Serverless verifier. Its README explicitly states that it is not a complete light client: trust-chain/fork-choice and canonical-finality handling, real proof fixtures, an operator-pinned checkpoint and production verifier credentials remain missing.
- The Go verifier is not wired to the fixed-purpose SQL deposit-credit function. No real testnet deposit has been credited from a cryptographically verified chain proof. Mainnet credit, withdrawals and wallet signing remain disabled.
- Migration `0024_atomic_testnet_deposit_credit.sql` remains isolated to the test branch and must not be applied to production as part of this cutover.
- Run #192 proves build/test/deployment and endpoint health, not production end-to-end coverage of every B2B write, invitation, ownership transfer or TON proof route. Those need controlled feature-by-feature verification with real Telegram identity and safe test records.
- The TON observation sync task is deployed as a TGCloud task module and uses the production backend URL. This is an event-driven queued task; no Neon Function trigger is configured on the production branch.
- PR #57 remains open/draft and must not be merged blindly while its branch history diverges from `main`.

### Safe next gates
1. Complete a production-safe route matrix for B2B reads and writes using real Telegram identity and reversible test records; never test financial credit against a real balance.
2. Finish and independently validate the TON light-client/proof pipeline, provision its separate least-privilege verifier identity and trusted checkpoint, and run real testnet proof fixtures end to end.
3. Only after those gates, review the production testnet credit path separately. Keep mainnet credit disabled.
4. Keep Render as rollback until feature parity, operational monitoring and recovery have been accepted.


## Stage 10 — verifier CI, isolated route smoke and production security audit (2026-12-23)

**Status: CI and isolated B2B smoke passed; production verifier remains intentionally unarmed.**

- Added the Go verifier to the migration workflow. Its module is now pinned to Go 1.26.0 with committed `go.mod` and `go.sum`; CI enforces `go mod tidy -diff`, runs `go test ./...` and `go vet ./...`. These passed in run #225 (`51222427454`).
- The same run passed the existing Node suite (235 passed, 5 skipped), type-check, Next.js reference build, Vite Mini App build, Telegram CLI access check, static hosting smoke and production Neon health/auth-negative smoke.
- Added a live smoke against the isolated Neon test branch. Run #225 passed all B2B authentication/tenant/CRUD, invitation acceptance/replay rejection, audit JSON/CSV, ownership transfer, role restrictions, and TON observation route checks. It used the synthetic test identity and test database; it is not a production write test.
- TGCloud task modules are deployed. Unit tests cover bounded retries/backoff, duplicate-task locking, continuation, cache cleanup and enqueue failure. The task path is event-driven from the endpoint; no Neon cron/function triggers are configured. A real queue execution/continuation under the user's production Telegram identity has not yet been observed.
- Production catalog audit: only `banksterapi` is deployed on Node.js 24. No Go verifier service/function is deployed. The production `bankster_ton_verifier_login` exists, is a LOGIN role, is a member of `bankster_ton_verifier`, and has no direct checkpoint-table privileges; the fixed-purpose checkpoint load/CAS functions are executable by that role. The ordinary runtime login is not a member and cannot read the checkpoint.
- The production `ton_keyblock_checkpoints` table currently has no rows. No production `credit_verified_ton_testnet_deposit` or mainnet credit function exists. Do not seed a checkpoint using an unverified provider value; the initial checkpoint is an operator trust decision requiring independent authentication.
- Render inventory still contains the legacy preview web service and static backup; both remain untouched for rollback.

### Remaining release blockers
1. Production B2B writes and membership/invitation/ownership mutations still need a controlled test using real Telegram initData and reversible test records. The user has confirmed live app loading and B2B pages, while the full write matrix has only been exercised on the isolated test branch.
2. Build and deploy a runnable verifier worker on an approved serverless runtime. The current Go package is a library, not a deployable service, and TGCloud/Neon Function deployment currently exposes JavaScript/Node.js runtimes, not native Go execution.
3. Independently authenticate and provision the initial TON testnet checkpoint; then add real testnet liteserver proof fixtures, fork/reorg/finality and replay adversarial tests, and observe a production-safe verifier run.
4. Only after independent verifier review, design the narrow proof-writer handoff to a testnet-only ledger-credit boundary. Keep production credit absent and mainnet credit disabled until explicit approval.
5. Exercise the live TGCloud task queue and failure recovery with a safe test job, then retain Render until operational parity and rollback acceptance are documented.



## Stage 11 — JavaScript TON deposit policy gate (2026-12-23)

**Status: first fail-closed policy layer committed; cryptographic verifier port is not complete.**

- Added `tgcloud/lib/ton-deposit-policy.js`, a JavaScript/V8-compatible policy gate for a normalized TON testnet observation. It checks network binding, required proof-context metadata shape, account/destination/hash/LT identity, internal non-bounced inbound message semantics, ordinary/non-aborted transaction semantics, and exact integer nano-TON minimums.
- Added `tests/ton-deposit-policy.test.mjs` for positive behavior and negative cases (wrong network, indexer-only verification method, identity mismatch, malformed anchor, external/bounced/wrong-destination message, aborted/bounced/failed action, malformed or insufficient amount, and invalid policy).
- The helper always returns `creditAuthorized: false`. It does not parse BOCs, verify masterchain signatures or validator transitions, authenticate shard commitments, prove transaction inclusion, resolve forks/finality, persist checkpoints, or write to the ledger. Its metadata is not itself a cryptographic trust token; raw provider JSON must never be treated as verified input.
- GitHub Actions run #228 (`51223890881`) passed all workflow jobs: Go verifier tidy/tests/vet, Node test suite (including the new TON policy tests), syntax/type/build checks, isolated Neon B2B/TON smoke, Telegram CLI access, Serverless module push, hosted Mini App smoke and production Neon health/auth-negative smoke. The standalone policy module is included in the deployed TGCloud module set but is not called by any endpoint.
- No production endpoint imports or invokes this helper. The CI pipeline uploaded the standalone module to the existing TGCloud project; it is dormant until a separately reviewed verifier adapter imports it. No Neon schema, secret, checkpoint or ledger state was changed.
- The full Go liteserver verifier still has no equivalent JavaScript trust-chain implementation. TON proof cryptography must be ported or provided by a reviewed JS-compatible implementation before this gate can be connected to any credit path. Production and mainnet credit remain disabled.

### Next implementation gates

1. Establish whether the TGCloud module build can bundle a pinned, reviewed TON JavaScript cell/proof implementation without unsupported native/runtime dependencies.
2. Port bounded BOC decoding, canonical cell hashing, Merkle proof checks, validator signature quorum and authenticated masterchain checkpoint progression; compare results against Go test vectors.
3. Add shard commitment, shard block, account-block transaction inclusion and account-history chain verification with real testnet fixtures.
4. Implement durable checkpoint CAS against the dedicated verifier SQL functions using a least-privilege verifier identity; provision the initial checkpoint only after independent operator authentication.
5. Keep proof validation and ledger authorization separate; do not enable deposit credit until independent review and adversarial replay/reorg/finality tests pass.



## Stage 12 — TON Ed25519 signature primitives in JavaScript (2026-12-23)

**Status: primitive port committed; not yet an authenticated masterchain verifier.**

- Added `tgcloud/lib/ton-validator-signatures.js`, implemented using Web Crypto and plain JavaScript only. This matches Telegram Serverless's documented runtime constraint: modules run in isolated V8 and cannot import npm packages or use a filesystem.
- Ported the canonical 68-byte TON block-signature message, `node_id_short = SHA256(pub.ed25519 constructor || public key)`, Ed25519 signature verification, duplicate/unknown signer rejection, key-to-ID binding, bounded validator count, uint64 per-validator weights, and strict supermajority arithmetic using BigInt.
- Added deterministic-shape unit tests for message construction, node ID derivation, valid weighted quorum, exactly-two-thirds rejection, below-threshold rejection, duplicate IDs/signatures, unknown signers, malformed keys/weights and tampering. The test suite is included in CI.
- This module only verifies signatures against a supplied validator set. It does not authenticate that set, parse ConfigParam 28/34, select the correct Catchain validator subset, parse/verify key-block BOCs, verify forward/backward masterchain transitions, or persist a checkpoint. Do not feed it provider-supplied validators and do not treat its result as proof of canonical/finalized TON state.
- The module is included in the deployed TGCloud module set. GitHub Actions run #230 (`51224352525`) passed all workflow jobs, including the new Ed25519 tests, Go verifier checks, isolated Neon smoke, Serverless module push, hosted Mini App smoke and production Neon health/auth-negative smoke. No production endpoint imports it, no checkpoint is seeded, and no deposit credit path is connected.

### Runtime constraint confirmed

Telegram's official Serverless documentation states that runtime modules can access only the platform SDK and project modules; there are no npm packages or filesystem access. Consequently, the TON verifier must be self-contained JavaScript under `tgcloud/` and use Web Crypto / platform `fetch`, rather than importing `tonutils-go`, `@ton/core`, or other packages at runtime.



## Stage 13 — Bounded TON BOC parser in JavaScript (2026-12-23)

**Status: decoder deployed; proof verification is still incomplete.**

- Added `tgcloud/lib/ton-boc.js`, a self-contained decoder for standard single-root TON BOCs. It enforces a 1 MiB input limit, a 4,096-cell limit, bounded integer parsing, strict base64 including canonical pad bits, cell descriptor and top-up parsing, forward-reference bounds, one-root/no-absent-cell rules, and CRC32C when present.
- Added tests for ordinary-cell decoding, malformed/oversized base64, bad magic, non-canonical pad bits, multiple roots, truncated payloads and valid/invalid CRC32C.
- CI run #236 (`51225172308`) passed all workflow jobs, including the TON tests, Go verifier checks, isolated Neon smoke, Serverless module deployment, hosted Mini App smoke and production Neon health/auth-negative smoke. The updated BOC parser is included in the deployed TGCloud module set.
- This is only a bounded BOC transport decoder. It does not compute TON cell representation hashes/depths, validate exotic-cell semantics, verify Merkle proofs, authenticate masterchain blocks or validator-set transitions, prove shard inclusion, or establish finality. No endpoint invokes it for deposit credit.

## Architecture blocker — Neon Function still handles application routes

The current `tgcloud/lib/bankster-api-core.js` still sends B2B and TON API requests to the production Neon Function at `/v1/b2b/dispatch`. Therefore the Mini App and Telegram endpoints are deployed on Telegram Serverless, but not all application compute has been moved there yet. The Neon Function remains a separate application runtime.

Read-only inspection confirmed that the Neon Data API is currently disabled on both the production branch and the isolated test branch. Telegram Serverless modules can use only the platform SDK and project modules at runtime (no npm packages or filesystem), so the current `pg`-based Neon Function cannot simply be imported into TGCloud. The next migration phase must replace that function boundary with a reviewed HTTP database-access design while preserving PostgreSQL transactions and tenant isolation. Production Data API must not be enabled with default grants or without a tested JWT/RLS design.


## Stage 4 — production Telegram SQLite B2B runtime and Neon export bridge (2026-12-23)

**Status: Telegram modules deployed and database smoke-tested; production data import is owner-triggered and not yet confirmed.**

- Telegram Serverless production snapshot revision 29 contains 39 modules, including the B2B SQLite repository and write paths, TON testnet SQLite observation paths, and the migration importer.
- The deployed SQLite schema is verified: 19 required tables, 14 required B2B triggers, no missing tables or triggers. The additive schema was already in sync at deployment time.
- Production tasks ran successfully:
  - TON observation uniqueness is now tenant-scoped: `organization_id + network + transaction_hash`.
  - 14 B2B audit/integrity triggers installed.
  - SQLite trigger smoke passed: owner membership, invitation acceptance, ownership transfer, customer/invoice delete guard and audit events.
  - Database verification returned `ok: true`, schema version 4.
- The B2B Mini App owner flow now attempts an idempotent import on workspace load. It calls a Neon export route restricted to the signed-in organization owner; the importer writes parent rows first, verifies each imported row and per-table counts, records a SHA-256 digest and marks the migration complete only after parity checks. It does not export Telegram auth sessions or initData replay records.
- Neon export access is limited to SELECT. Migration `0025_runtime_asset_export_select.sql` grants the runtime role read access to six asset tables whose forced RLS policies remain enabled; applied to both the isolated test branch and production. No ledger write privilege was added.
- The Neon Function export route is deployed to production as deployment 6. The same export route passed the isolated live smoke in GitHub Actions run #284.
- Production source row counts at the last read-only audit: app_users 1, organizations 1, memberships 1, customers 1, invoices 0, audit events 1, invitations 1. Asset accounts, ledger entries/transactions, TON observations/checks/proofs/deposits/watch addresses and TON key-block checkpoints are all empty.
- The production data itself has **not yet been imported into Telegram SQLite in a verified owner session**. The first owner opening the deployed Mini App should trigger the import automatically; the result must then be checked in the Telegram SQLite migration marker/counts before treating the data cutover as complete.
- The Mini App and Telegram modules were deployed by run #284; hosted static smoke, production Neon health (HTTP 200 / databaseReady true) and invalid-initData rejection (HTTP 401) passed.

## Stage 5 — TON observations in Telegram SQLite

**Status: observation-only runtime deployed; cryptographic deposit verification and crediting remain disabled.**

- Testnet incoming observations are now fetched and stored directly in Telegram SQLite. The observation table uses tenant-scoped deduplication and exact atomic amount strings.
- Long-history continuation is queued as a Telegram Serverless task. The task re-checks the Telegram user’s current organization membership and role before writing more observations.
- Provider rechecks are stored as provider observations only. They are not cryptographic inclusion proofs; finality remains `unverified`, and the code never credits a ledger balance.
- Tests cover provider parsing, cursor paging, idempotent observation insertion and background continuation.
- The Go verifier package contains key-block link verification, operator-pinned checkpoint/CAS interfaces, validator-signature quorum checks and proof-checked account-history routines. It is not yet integrated into the Telegram V8 runtime. The runtime still lacks a completed, independently bootstrapped and exercised masterchain trust chain and a complete JS verifier path.
- No authenticated TON checkpoint is provisioned in production; the production checkpoint table is empty. Do not enable testnet or mainnet ledger credits until the verifier is ported/integrated, independent checkpoint bootstrap and fork/conflict handling are established, and positive/negative proof vectors pass end-to-end.

## Remaining cutover gates

1. Confirm the production owner-triggered Neon -> Telegram SQLite import has run; compare imported counts and digest/parity for the real organization.
2. Run live Mini App B2B read/write and invitation flows against the imported Telegram SQLite organization; keep Neon read-only as rollback until this is accepted.
3. Finish and integrate TON masterchain/key-block trust, validator transitions, Merkle/account inclusion, finality and replay protection entirely in the Telegram runtime; then run the complete testnet deposit cycle. Ledger credit remains disabled until this passes.
4. Remove Neon Function fallback only after all production B2B/TON routes are served locally and parity is demonstrated.
5. Keep Render and Neon available for rollback until the production cutover is verified. Render has not been disabled.


## Stage 6 — runtime hardening and parity-gated cutover (2026-12-23)

**Status: Telegram runtime revision 64 is deployed and its deterministic smoke suite passed; the real owner data import and SQLite-only switch are still pending.**

- Successful Telegram deployment in GitHub Actions run #372: snapshot revision 64, 50 modules. The deployed schema is version 5 with 20 required tables. The database contains 17 B2B integrity/audit triggers and 4 TON credit guards (21 distinct triggers).
- The tenant-scoped TON observation unique index is present; the old global (network, transaction_hash) index is absent.
- The Telegram V8 smoke tasks passed:
  - B2B SQLite create/update/invitation/ownership/audit and integrity checks.
  - Synthetic Neon export/import, per-row and per-table parity checks, and idempotent retry.
  - TON testnet provider adapter, one stored observation and background continuation preparation. No deposit or ledger transaction was created; finality stayed unverified.
  - TON BOC/Merkle-root and ConfigParam 34 validator-set parsing primitives.
  - Four TON credit guards: credited deposit insert/update and direct TON ledger-entry insert/update are rejected. mainnetCreditEnabled remains false.
  - Database verification: 20 required tables, all required triggers present; production health returned HTTP 200 and invalid Telegram initData returned HTTP 401.
- Production Neon Function is now deployment 10. The isolated test branch deployment 35 passed the live B2B/TON API smoke. The export bridge remains owner-authorized and read-only; it is retained only for the pre-cutover import/rollback phase.
- A parity-gated activateBanksterSQLiteOnly task is now present. It requires the expected Neon organization count and an explicit ENABLE_SQLITE_ONLY confirmation; it checks per-organization row counts, source digests, owner membership, app-user parity and TON safety before setting bankster_runtime_config.backend_mode = 'sqlite_only'. It has not been run.
- In sqlite_only mode, the Telegram API is designed to fail closed rather than fall back to Neon. New workspaces are created directly in Telegram SQLite. Tests cover no-Neon fallback and local workspace creation.
- **Real production data is still not imported.** The last successful status check reported zero imported organizations. The production Neon audit still shows one organization, one owner membership, one customer, one audit event, one invitation and no invoices; all asset/TON tables remain empty. The owner must open the deployed Mini App once so its signed Telegram session can perform the real import. The cutover task must not be run before that import and parity check.
- TON cryptographic verification is still incomplete: the JavaScript work so far covers cell hashes, Merkle proof root commitments and ConfigParam 34 parsing only. It does not yet authenticate the masterchain/key-block chain, validator-set transitions/catchain selection, account inclusion, finality/fork choice or replay protection. Official mainnet/testnet init-block trust anchors are now pinned from the official global configs; no forward key-block chain has yet been verified from those anchors, so TON credit remains blocked.
- Render remains available as rollback and has not been disabled.



## Stage 7 — official TON trust anchors and production export bridge (2026-12-23)

- Successful Telegram deployment in Actions run #419: snapshot revision 76, 54 modules. Schema v6 verified 20 tables, 21 distinct triggers and the two checkpoint-provenance columns. The mainnet and testnet trust-anchor rows are present and pass database verification.
- The pinned anchors are the official global-config init blocks (mainnet seqno 46,894,135; testnet seqno 58,834,988), with their source URLs and provenance stored in SQLite. They are operator-pinned HTTPS trust roots, not cryptographic proof of later blocks. The pin task is separately available and is not part of routine automatic deployment.
- Latest runtime status: backend mode remains `neon_fallback`; imported organizations 0; TON observations 0; ledger transactions 0; deposits 0; verified proofs 0; keyblock checkpoints 2. The testnet smoke suite still produces one observation and prepares background continuation without credit; finality remains unverified.
- Production Neon Function deployment 13 contains the canonical owner-ID export check. Isolated test-branch deployment 36 passed the live owner export smoke. The production export is ready for the Mini App's owner-authorized one-time import.
- The parity-gated `activateBanksterSQLiteOnly` task remains unexecuted. Render remains available as rollback.
- Remaining TON work is substantial: authenticate forward/backward masterchain proofs from the pinned checkpoint, validate key-block transitions and validator-set changes, verify weighted signatures over the correct block IDs, prove shard/account/transaction inclusion, establish finality/fork-choice and implement replay protection. Current JS primitives and the Go reference package do not yet form a complete verifier in Telegram V8. TON credit must remain disabled.



## Stage 8 — V8 execution constraint discovered (2026-12-23)

- A minimal WebAssembly module was deployed to Telegram Serverless and executed as a runtime smoke. The runtime rejected instantiation with `CompileError: WebAssembly.instantiate(): Wasm code generation disallowed by embedder`.
- The Go verifier therefore cannot be embedded as WASM in Telegram V8. The experimental WASI host and smoke tasks were removed from the deployment workflow; no Go-WASM code remains in the deployed source.
- The Go verifier package remains a reference implementation and CI-tested library, not production Telegram runtime code. Completing the TON verifier requires a pure-JavaScript implementation of the proof parsing, masterchain/key-block chain, validator transitions/signatures and account/transaction inclusion checks.
- No TON credit path was enabled. This limitation is a hard blocker for claiming the full cryptographic verification task complete.

## CI validation update — 2026-12-23

- Isolated CI correction PR #59 passed all three jobs in GitHub Actions run #1957 (PostgreSQL/RLS role checks, TON proof primitive tests, and full build/test/lint job).
- The correction preserves read-only SELECT on permitted asset tables while revoking write privileges from the runtime login; checkpoint and verified-proof tables remain inaccessible to the runtime login.
- This CI run was performed on the isolated feature branch. It is not evidence that production Telegram Serverless modules were deployed or that production B2B data was imported.
