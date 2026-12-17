# Security and production-readiness audit — 2026-12-17

## Scope and method

Read-only review of the GitHub `main` tree, open change requests, current Neon production/test branches, PostgreSQL catalog grants/RLS/roles, Render preview configuration, deploy history, and available Render metrics. No production writes, deployments, branch protection changes, snapshots, or resource upgrades were performed.

This is an engineering readiness review, not an independent penetration test, external audit, or formal compliance attestation.

## Executive status

**Not production-ready for real-money deposits or custody.** The current product is a non-custodial TON wallet/dashboard prototype with B2B customer/invoice workflows. Deposit observations are explicitly unverified; the ledger has no approved proof-ingestion writer; real deposit crediting is disabled.

## 1. TON trust anchor

- The official TON testnet `validator.init_block` source has been preserved on PR #48 under `docs/evidence/ton-testnet-init-block/`.
- The source commit is reported as PGP-verified by GitHub; the complete 15-commit comparison to current official `main` shows only liteserver endpoint changes in `testnet-global.config.json`, with the `validator.init_block` unchanged.
- PR #48 implements two distinct Ed25519 approvals and fails closed unless the bundle and both deployment-pinned public keys are present. The evidence manifest hashes all five raw artifacts, and the approval template pins the exact manifest digest and int64 shard.
- The monitor workflow additionally requires `TON_CHECKPOINT_APPROVAL_BUNDLE_READY=true`, both reviewer IDs/public-key pins, and a non-empty signed bundle before it can run. The proof context is five minutes, the Actions timeout is eight minutes, and the schedule is every ten minutes.
- The Bankster approval bundle and reviewer public-key pins are not yet provisioned. No real Bankster signatures exist in the repository.
- No separate key-block synchronizer/advancer login exists yet. The monitor remains read-only and re-verifies from its stored checkpoint each run; incremental advancement requires a separately reviewed process and credential.
- Production `ton_keyblock_checkpoints` contains zero rows. The test branch contains a synthetic checkpoint fixture (seqno 101, repeated placeholder hashes); it is not the official trust anchor and must never be copied to production.

**Remaining gate:** two independent Bankster reviewers must authenticate the upstream signer/key fingerprint through an independent trust path, inspect the preserved raw evidence, sign the exact payload offline, and have their distinct public keys pinned out-of-band. The monitor must remain disabled/fail-closed until then.

## 2. TON deposit pipeline, duplicate handling, and reorgs

- Existing Go verifier tests use synthetic cells and mocked account histories; the repository had no checked-in real BOC/proof fixture.
- The proof-checked liteserver path binds the candidate to an authenticated masterchain head, proved destination account state, and the account transaction hash chain.
- Observation persistence has a unique `(network, transaction_hash)` constraint and a regression test that confirms a duplicate write inserts zero additional rows.
- Provider reconciliation is explicitly non-consensus evidence. A provider "not found" result is not treated as proof of reorg or non-inclusion.
- Existing observations are append-only and remain `unverified`; the database has no credited status transition until an exact verified proof exists.
- PR #51 adds a live TON testnet proof integration job and a regression for a candidate absent from the current authenticated account history. The first live attempt timed out on one liteserver after 180 seconds while requesting a masterchain proof from seqno 77,554,804 to 104,767,948. Bounded 15-second retries across configured liteservers resolved this. The retry-enabled live test passed in [run #49958514296](https://github.com/RNt-LvL/the_bankster/actions/runs/49958514296): authenticated masterchain seqno `104769080`, real inbound transaction `154af7f701e6ac20b12b84a40c723b57824cb6ea07014de059738af7754d924a`, LT `116739557000002`, amount `2700000000` nanotons. All four PR #51 jobs passed. An earlier setup-only failure caused by a missing `go mod tidy` step was also corrected. This proves live testnet proof verification in CI, but does not write a Bankster proof row or credit a deposit.

**Remaining gate:** persist an auditable raw proof/BOC fixture where available, design a durable append-only canonicality/reorg evidence model, and implement the separately reviewed verifier-to-ledger writer before any deposit credit path exists. The live proof-verification gate itself passed in CI.

## 3. Ledger and deposit credit

Read-only catalog/data checks on Neon production branch `production`:

| Table | Rows |
|---|---:|
| `asset_accounts` | 0 |
| `asset_deposits` | 0 |
| `asset_ledger_transactions` | 0 |
| `asset_ledger_entries` | 0 |
| `asset_chain_observations` | 0 |
| `asset_chain_verified_proofs` | 0 |
| `ton_keyblock_checkpoints` | 0 |

- Ledger transactions/entries have immutable triggers and deferred balance checks per asset/network.
- A credited deposit must reference an immutable verified-proof row matching organization, asset, network, transaction hash, destination, and amount.
- The runtime login has no direct INSERT/UPDATE/DELETE rights on asset/ledger/proof/checkpoint tables.
- The runtime and existing RLS-definer roles cannot insert verified proofs.
- No separately reviewed proof-writer service/role and no approved end-to-end crediting path exists.
- PR #53 adds a rolled-back PostgreSQL integration test for one matching proof-gated deposit and balanced ledger posting, then verifies duplicate deposit identity, proof identity, and organization-scoped ledger idempotency keys are rejected. The test passed in both PostgreSQL CI jobs; the corrected Go role-selection test and all database tests also passed in [run #49959526723](https://github.com/RNt-LvL/the_bankster/actions/runs/49959526723). This validates database constraints only; it does not create a production proof writer or customer credit path.

**Remaining gate:** implement a separately reviewed verifier writer, exact proof-digest persistence, atomic idempotent deposit/ledger posting, and negative tests for duplicates, mismatched proofs, concurrency, and reorgs. Do not enable credits before those tests and independent review pass.

## 4. B2C/B2B user journeys

Current documented capabilities include Telegram authentication, non-custodial TON Connect send, read-only TON/USDT balances/history, B2B customers, draft invoices, team roles/invitations, organization switching, audit log, and ownership transfer.

Known open UI changes:
- PR #42: functional B2C asset filters.
- PR #43: hide navigation entries that still lead to unfinished sections.
- PR #44: regression tests for asset filters.

These PRs are open and unmerged, so they are not in `main` or the deployed preview. The current repository test suite includes unit/API/PostgreSQL integration tests, but no browser-level end-to-end test suite was found in the repository tree.

Intentionally unavailable features remain: fiat rails, card/payment processing, custody, USDT jetton sends, platform-controlled withdrawals, staking execution/rewards, KYC/AML workflows, and payment settlement.

**Remaining gate:** define and automate browser-level acceptance journeys for B2C and each B2B role (owner/admin/accountant/viewer), including tenant switching, invitations, ownership transfer, invoice lifecycle, auth expiry/revocation, wallet connect/disconnect, and provider outages. Decide product scope for intentionally unavailable features before calling the UI complete.

## 5. RLS, roles, authorization, and organization isolation

Read-only catalog checks on both Neon production and test branches found:

- All 18 tenant/asset/checkpoint tables have both RLS enabled and FORCE RLS enabled.
- The catalog policy review found tenant policies consistently scope rows by `organization_id = current_setting('app.current_organization_id')`; `app_users` uses an `EXISTS` membership check. Organization creation and membership insertion are not exposed as direct table writes; they use fixed-purpose functions. Membership deletion policy explicitly excludes owners.
- Asset observation, deposit, proof, ledger, receive-address, watch-address, and staking tables expose SELECT policies only; runtime direct write grants are separately revoked. The checkpoint table has a dedicated owner-only ALL policy.
- PostgreSQL catalog review found 10 SECURITY DEFINER functions in `public`; none are executable by `PUBLIC`, and all 10 have a fixed `search_path` setting.
- `bankster_runtime` is NOLOGIN, NOINHERIT, NOSUPERUSER, and NOBYPASSRLS.
- `bankster_runtime_login` is LOGIN, inherits the restricted runtime role, and is neither superuser nor BYPASSRLS.
- Runtime has no direct write privileges on ledger, deposit, verified-proof, or checkpoint tables.
- Runtime cannot SELECT verified proofs or checkpoints.
- TON checkpoint functions are SECURITY DEFINER-owned by the dedicated checkpoint owner and not executable by the application runtime login.
- The existing `bankster_ton_verifier_login` currently inherits the legacy `bankster_ton_verifier` role, which can execute both checkpoint load and advance functions. The current monitor code only loads the checkpoint, so this is broader than its present need. [PR #53](https://github.com/RNt-LvL/the_bankster/pull/53) splits reader and advancer roles and removes advancement capability from the monitor login. An initial code review caught reversed SET ROLE statements in the Go store. The statements were corrected (`Load` → reader, `CompareAndSwap` → advancer) and a Go regression test now asserts both exact role selections. Corrected head `f4d3ffc70518d5f2c61bd321310391434c73e824` passed all three jobs in [run #49959526723](https://github.com/RNt-LvL/the_bankster/actions/runs/49959526723), including PostgreSQL 16/18 role tests. The migration has not been applied to Neon production, so the live credential remains unchanged until a reviewed rollout.
- The production and test branches expose the same core privilege model.

Two global authentication tables intentionally do not use tenant RLS:
- `telegram_auth_sessions` stores a random session UUID, Telegram user ID, timestamps, and revocation state; the signed bearer token itself is not stored.
- `telegram_initdata_replays` stores only the SHA-256 digest of the Telegram HMAC signature and expiry.
- The runtime role has only the CRUD operations required for session validation/revocation and replay prevention. This is a global-auth exception, not a tenant data table.

Neon project membership inspection returned one project member with admin access. The project is on the Free plan. Static API-route review also found that B2B handlers share a session validator that checks both the signed Telegram session and its active server-side session row; organization actions resolve membership/role from the database rather than trusting client-supplied role fields. Mutating B2B and TON observation routes enforce same-origin checks. TON observation writes and reconciliation checks require an active session and organization membership; public TON read endpoints expose only public chain data.
 
No external penetration test or independent review of GitHub/Render/Neon organization IAM has been performed.

**Remaining gate:** keep automated RLS/role tests in CI, add a scheduled grant-drift check, review all SECURITY DEFINER functions and API route role gates, and commission an independent security review before production use.

## 6. Production readiness, monitoring, recovery, load

Render inspection found only one service: `the-bankster-preview`.
- Free plan, one instance, auto-deploy from `main`.
- No production service/deployment was found.
- PR previews are disabled.
- Render health-check path is `/`, not a dependency-aware readiness endpoint.
- No Render CPU/memory/HTTP metric points were returned for 2026-12-16 to 2026-12-17; deploy history shows the latest successful preview deploy on 2026-12-14.
- No evidence of configured SLO dashboards, alert routing, load-test results, or a recovery drill was found.
- PR #54 adds a dependency-aware `/api/health/ready` endpoint (database round-trip plus required configuration booleans); its CI has passed. It is not yet configured as the Render health-check path and does not replace external alerting or Telegram upstream monitoring.
- PR #48 now gives the proof-checked checkpoint monitor a five-minute proof context, eight-minute Actions timeout, and ten-minute schedule, and requires the explicit `TON_CHECKPOINT_APPROVAL_BUNDLE_READY=true` variable plus both pinned reviewer identities/public keys and a non-empty signed bundle before the job can run. This prevents a configured-but-unapproved monitor from starting.

Neon inspection found:
- Production branch is not protected.
- Project history retention is 21,600 seconds (6 hours).
- No manual snapshots exist and the production branch automatic snapshot schedule is empty.
- Production compute autoscaling is configured from 0.25 to 2 CU; test branch is 0.25 CU.
- No documented RTO/RPO or tested restore procedure was found.

**Remaining gate:** establish backup/PITR policy and verify its plan/cost, protect production branch, define RPO/RTO, run a restore drill into a separate branch, configure dependency-aware health checks and alerting, add structured error/latency monitoring, and run representative load/soak tests. Do not upgrade paid resources without explicit budget approval.

## Prioritized acceptance checklist

- [ ] Obtain two genuine independent TON checkpoint approvals and pin public keys out-of-band.
- [ ] Green live testnet masterchain and inbound deposit proof job; retain proof output and transaction fixture provenance.
- [ ] Add persistent reorg/canonicality evidence and idempotent verifier-to-ledger writer, then adversarially test.
- [ ] Keep production deposit credit disabled until the proof writer and independent review are complete.
- [ ] Merge/release the reviewed UI fixes only after all CI checks pass and explicit release approval.
- [ ] Add browser E2E coverage for B2C and B2B role journeys.
- [ ] Complete external security review and RLS/grant drift monitoring.
- [ ] Define backup retention, RPO/RTO, protected branch policy, monitoring, alerts, load tests, and restore drill.
- [ ] Create a separate production deployment only after all gates above and budget approval.

## Safety statement

No production rows were modified, no checkpoint was provisioned, no deposit was credited, no paid resources were created, and no deployment was triggered during this audit.
