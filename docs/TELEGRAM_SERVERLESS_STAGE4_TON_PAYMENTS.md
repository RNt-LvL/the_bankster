# Stage 4 — TON reads, payment verification and deposit credit

Date: 2026-12-23  
Branch: `migration/telegram-serverless`

## Implemented and verified

- The Vite Mini App reads TON balance and transaction history through the deployed read-only `getTonAccount` Serverless endpoint.
- TON market-price refresh is delegated to the `refreshTonMarketPrices` Serverless Task.
- Testnet chain observations are persisted separately from customer balances. They are explicitly marked unverified and never create ledger entries.
- The Go `services/ton-proof-verifier` package contains proof primitives for BOC parsing, validator signatures, key-block continuity, masterchain/shard inclusion, transaction hash-chain history and native inbound-TON semantics. Its current end-to-end liteserver account-history implementation is testnet-only and returns an observation, not ledger authorization.
- Added test-branch migration `0024_atomic_testnet_deposit_credit.sql`. It creates a dedicated NOLOGIN `bankster_ton_proof_owner`, keeps direct DML away from `bankster_ton_verifier`, and exposes one fixed-purpose SECURITY DEFINER function:
  `credit_verified_ton_testnet_deposit(...)`.
- The function is hard-coded to `ton-testnet`; it checks the account/receive-address mapping, exact transaction identity and proof metadata, records an immutable proof, posts a balanced double-entry ledger transaction, updates the deposit in the same SQL transaction, and uses a deterministic idempotency key.
- The SQL integration test `db/tests/verified_testnet_deposit_credit.sql` passed against the isolated Neon test branch. It exercised first credit, duplicate delivery, mismatched replay rejection, unregistered destination rejection, fractional atomic-amount rejection, balanced ledger entries and absence of direct table-write grants on the verifier role.

## Explicitly not enabled

- No mainnet credit function exists. The testnet credit function has no network parameter and writes only `ton-testnet`.
- The testnet proof-checking Go code is not yet wired to a live liteserver-backed worker that supplies proof fields to the SQL function.
- No verifier login, operator-pinned testnet checkpoint or production verifier credentials have been provisioned.
- No real chain proof fixtures have passed an end-to-end cryptographic test; current Go tests include orchestration mocks and primitive tests.
- No TON deposit credit has been performed with real chain data. The SQL test uses synthetic proof fields in the isolated test branch only.
- Mainnet payment processing, withdrawals, wallet signing and any production ledger mutation remain disabled.

## Next acceptance gates

1. Build and deploy a dedicated verifier worker that obtains TON liteserver data, verifies the full chain from an independently provisioned checkpoint, validates transaction semantics, and calls the fixed-purpose SQL function only after proof verification.
2. Add real testnet proof fixtures and test positive/negative paths end to end, including reorg/finality handling, replay, message-index uniqueness, wrong destination, wrong amount and cross-organization attempts.
3. Provision a separate verifier login with only `SET ROLE bankster_ton_verifier` and EXECUTE on reviewed fixed-purpose functions; never reuse the app runtime login.
4. Only after independent review and successful testnet operation, design a separate mainnet proof/checkpoint/credit path. Do not lift the testnet-only guard by changing a config flag.
5. Keep real-money processing disabled until those gates and the production rollout review are complete.

## Scope of database changes

Migration `0024` has been applied only to isolated Neon test branch `br-gentle-salad-bgd000mg`. No production schema, data, role, grant, checkpoint, proof or ledger row was changed.
