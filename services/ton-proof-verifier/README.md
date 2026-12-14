# TON proof verifier component

This module is an isolated, fail-closed primitive for validating a TON Merkle-proof cell against a root hash that has already been authenticated by a separate trust layer.

## Current scope

## Bounded provider BOC decoding

`proof.go` exposes `DecodeSingleRootProofBOC` for transport adapters that receive TON Center's base64-encoded proof cells. It strictly decodes standard base64, rejects empty and oversized payloads before parsing, limits the BOC to 4,096 cells, and requires exactly one root. It does not authenticate that root or establish any block/transaction relationship; callers must pass the returned cell to the appropriate proof verifier with an independently authenticated commitment. Keep raw HTTP response limits in the transport layer as well: per-cell limits do not bound the total JSON response.


- Strict base64 decoding.
- 1 MiB maximum BOC payload.
- 4,096-cell parser limit.
- Recompute/validate serialized cell hashes rather than trusting serialized hashes.
- Require exactly one BOC root.
- Verify the Merkle proof against a caller-supplied 32-byte root hash.
- Unit tests cover a valid proof, a mismatched root, malformed inputs, and size limits.

Dependency: `github.com/xssnick/tonutils-go v1.20.0`.

## Explicitly not implemented

This module does **not** authenticate the supplied root hash or verify masterchain signatures, validator-set transitions, masterchain continuity, shard commitments, shard-block proofs, account-block paths, inbound message semantics, bounced/aborted status, replay protection, or customer deposit amounts. `transaction_inclusion.go` adds a narrow wrapper around `ton.CheckTransactionProof` which checks the exact transaction hash + logical time + account hash against a caller-supplied `ShardAccountBlocks` dictionary. The caller must parse that dictionary from a shard block already authenticated against a trusted masterchain commitment. The wrapper does not authenticate the block or its shard-to-masterchain path.

A caller must not interpret a successful result as transaction finality or permission to credit a deposit. The Bankster database continues to reject all deposit credits until the complete proof pipeline and a separately scoped proof writer have been reviewed and tested.

The function contract requires the caller to supply a root hash that has already been authenticated independently. Never take that hash from the same untrusted provider response as the proof.

## Weighted validator-signature primitive

`validators.go` adds Ed25519 verification for a caller-supplied validator set and exact message. It rejects duplicate validator IDs, duplicate signatures, unknown signers, malformed keys/signatures, and invalid signatures. It sums validator weights using arbitrary-precision integers and requires a strict supermajority (`signed_weight * 3 > total_weight * 2`), so exactly two thirds is rejected.

The caller must derive the 32-byte validator IDs and public keys from a key block whose provenance has already been authenticated. The caller must also construct the exact TON block-signature payload (including TON's required domain prefix and block root/file hashes). This primitive intentionally does not parse a TON key block, derive validator IDs, construct the signing payload, verify a key-block transition, or sync masterchain history.

Tests cover exact-threshold rejection, weighted quorum, duplicate and unknown signers, duplicate validator IDs, and tampered signatures. A successful result is not standalone proof of a canonical TON block and must not unlock deposit credit.

## TON-specific signing inputs

`ton_signing.go` now builds the canonical 68-byte block-signature payload from the `0x706e0bc5` domain tag, the 32-byte root hash, and the 32-byte serialized file hash. It also derives `node_id_short` as SHA256 of the TL-serialized `pub.ed25519#4813b4c6` constructor plus the 32-byte public key. Validator records are rejected if their supplied ID does not match the derived ID.

These encodings follow the TON trustless-interaction reference and TON core implementation. They are still primitives: the authenticated source of the validator public keys and weights, key-block transitions, and masterchain history are not implemented here.

## ConfigParam 34 validator-set parser

`validator_set.go` parses the extended `validators_ext#12` TL-B form used by the current validator set in ConfigParam 34. It checks the dictionary size and contiguous indices, descriptor/public-key constructors, non-zero weights, the active time interval, and the aggregate weight. It derives each TON validator node ID from the public key and returns the complete raw validator set. `validator_selection.go` separately applies ConfigParam 28 Catchain rules and `ton.GetMainValidators` to derive the masterchain signing subset for a target block, including Catchain V2 selection. The complete raw set is retained because selection depends on the target block and Catchain configuration.

The parser deliberately rejects the older `validators#11` constructor instead of guessing its layout. Most importantly, parsing is not authentication: the input cell must come from a masterchain state whose block and proof chain have already been independently verified. The parser does not fetch config data from a provider or establish that trust chain.


## Pinned checkpoint and forward key-block links

`keyblock_chain.go` adds a typed `TrustedCheckpoint` which is bound to an explicit network and validates masterchain block identity/hash shape. The checkpoint is an operator trust decision: provision it out of band after authenticating the zero-state or key block. Never accept it from the proof provider or an unauthenticated API response.

`VerifyForwardKeyBlockLink` wraps `ton.CheckForwardBlockProof` from the pinned `tonutils-go` version. It validates a forward proof from a trusted source block to a later key block, checks the destination key-block flag and verifies its weighted signatures using ConfigParam 28/34 from the source proof. The caller must persist each accepted key block as the next checkpoint and fail closed on any missing or invalid link.

`keyblock_sync.go` adds a coordinator over an injected durable checkpoint store. It loads the operator-pinned checkpoint, requires every supplied link to begin at the exact previously accepted block, verifies the entire ordered batch, and performs one atomic compare-and-swap to persist only the final checkpoint. Failed proofs, discontinuities, and concurrent checkpoint changes leave the stored checkpoint unchanged. The storage interface deliberately has no default in-memory or provider-backed production implementation; a real deployment must supply a durable transactional store with exact network/seqno/root/file-hash CAS semantics.

This is still not a complete light client: there is no built-in canonical zero-state hash, concrete durable checkpoint-store adapter, proof fetcher, multi-provider strategy, rollback/fork-choice policy, or integration with deposit credit. Coordinator unit tests use an injected verifier to test ordering and atomicity; they are not cryptographic proof fixtures. End-to-end cryptographic fixtures for a real network key-block transition remain a launch gate.


## Durable PostgreSQL checkpoint adapter

`postgres_checkpoint_store.go` implements the coordinator's checkpoint interface through two fixed-purpose database functions. Migration `0019_ton_keyblock_checkpoint_store.sql` creates a forced-RLS checkpoint table owned by a dedicated NOLOGIN role. A separate NOLOGIN verifier role receives EXECUTE on load/compare-and-swap functions only; it receives no direct table privileges. The normal application runtime and existing RLS definer cannot read or change the checkpoint.

The operator must provision the initial network-specific checkpoint out of band after authenticating the network's zero-state or key block. The migration intentionally does not seed a checkpoint and the verifier function cannot create one. Production connection credentials and membership in `bankster_ton_verifier` must be provisioned separately; never reuse the app's DATABASE_URL. A successful CAS only persists the last verified block; it does not itself verify proofs or implement fork choice.


Operational checkpoint provisioning is documented in [ton-verifier-checkpoint-operations.md](../../docs/ton-verifier-checkpoint-operations.md). The runbook requires an independently authenticated operator seed and a separate verifier database login; it does not enable deposits or a running worker.


`deposit_semantics.go` adds a fail-closed policy check for an already authenticated native-TON transaction: the account hash and workchain must match the configured standard destination; the inbound message must be internal, directed to that exact address, non-bounced, and meet a positive minimum amount; the transaction must be ordinary, not aborted, without bounce phase, and without failed action phase. This is only a semantic gate. It is not connected to the ledger and must run only after independently authenticated block and transaction inclusion proofs.


## Authenticated shard-to-masterchain transaction inclusion

`authenticated_shard_transaction.go` now composes the pinned `tonutils-go` proof primitives for the shard boundary. Given a masterchain block that the caller has already authenticated from the persisted operator checkpoint, it verifies the two-root masterchain shard-state proof with `ton.CheckShardInMasterProofForAccount`, requiring the exact workchain, shard, seqno, root hash and file hash to be committed for the destination account. It then verifies the shard block root proof, checks the parsed block header identity against the requested shard block, parses `ShardAccountBlocks` as a proof, and verifies the exact transaction hash, logical time and account hash with `ton.CheckTransactionProof`.

The helper accepts parsed cell objects; transport-layer BoC size/cell/depth limits must be applied before constructing them. It does not authenticate the masterchain block or its validator chain, prove that the selected masterchain block is the appropriate canonical/finalized reference, resolve forks, inspect transaction semantics, implement replay protection, or write a proof record/ledger entry. A real network fixture suite and full adversarial proof corpus remain required before any credit path can be enabled.


## Proof-checked testnet account-history verifier

`liteserver_deposit_verification.go` adds a narrow end-to-end verification path using the TON native liteserver protocol rather than trusting an indexed HTTP transaction record. Its constructor always creates `tonutils-go` with `ProofCheckPolicySecure` and sets the operator-pinned `ton-testnet` masterchain checkpoint as the trust anchor. The caller supplies the liteserver connection pool; the checkpoint must be authenticated independently and must not be copied from the provider being queried.

For each requested transaction, the verifier:
1. obtains the current masterchain block and verifies its proof chain from the pinned checkpoint;
2. requests the destination account state at that exact masterchain block, letting tonutils-go verify the shard/state proof;
3. starts from the transaction hash and logical time authenticated in that account state;
4. pages backwards through the account transaction history, requiring the SDK to verify the transaction hash chain and checking page cursor continuity;
5. binds the exact requested hash + logical time + account, then applies the native-TON inbound semantic checks.

The scan is capped at 2,000 transactions and uses a sticky liteserver context for the complete verification. The result is a `VerifiedTONDepositObservation` for testnet only. It is not a ledger authorization, it does not persist proof records, it does not post customer balances, and it is not wired to a public deposit-credit endpoint. The application still treats observed deposits as uncredited until a separately reviewed proof-writer, replay protection, finality/reorg policy, and audited ledger integration exist.

Unit tests exercise exact transaction matching, backwards pagination, hash-chain discontinuity, malformed anchors, and wrong-network rejection. They test orchestration logic with a fake history source; they are not substitutes for adversarial fixtures from a live TON testnet liteserver.

## Proof-bound inbound deposit pipeline

`deposit_proof_pipeline.go` composes the inclusion and semantic checks. It serializes the supplied `tlb.Transaction` back to its canonical TON cell, derives the transaction hash locally, checks the supplied logical time and account address against the configured destination, verifies shard inclusion against the already-authenticated masterchain commitment, and only then evaluates native-TON inbound semantics. This prevents a caller from supplying one transaction's proof identity alongside a different parsed transaction. It still returns only validation success/error: there is no ledger authorization token, verified-proof insertion, balance update, or public credit endpoint.


The transaction inclusion wrapper also rejects nil augmented-dictionary backing data and independently checks that the account block's embedded 256-bit address matches the dictionary key before accepting the transaction proof. This is an additional consistency check around the pinned library verifier.


## TON Center masterchain signature adapter and block identity binding

`toncenter_signatures.go` adapts TON Center v2 `getMasterchainBlockSignatures` responses into the pinned `tonutils-go` signature-set type. It requires the provider response's complete block identity and root/file hashes to match the requested masterchain key block, verifies the target block proof and exact header identity locally, derives validator-set hash and Catchain sequence from the parsed key-block header rather than provider metadata, checks each supplied 32-byte validator key derives the supplied 32-byte node ID, and rejects malformed/duplicate signatures. The resulting signature set is then passed to `ton.CheckForwardBlockProof`, which checks it against ConfigParam 28/34 proven under the source block. `keyblock_chain.go` now also binds both source and target proofs to the complete masterchain header identity and requires both to be key blocks. The provider only transports candidate signature bytes; it does not establish trust.



## TON Center backward masterchain proof adapter

`toncenter_backward_proof.go` adapts TON Center v2 `mc_proof` links to the pinned `ton.CheckBackwardBlockProof` verifier. `VerifyToncenterBackwardBlockLink` checks a link whose `from` identity exactly matches an independently authenticated masterchain block and cryptographically evaluates the supplied `to_key_block` flag, including valid non-key intermediate destinations. `VerifyToncenterBackwardKeyBlockLink` is the stricter key-block-only wrapper; the persisted checkpoint walk uses this wrapper and therefore cannot advance its key-block checkpoint to a non-key block. `VerifyToncenterBackwardProofFromAuthenticatedBlock` walks a mixed-key-status chain from a separately authenticated masterchain block, enforcing exact link continuity and the requested terminal block. Its starting block must be authenticated independently (never inferred from the same untrusted response), and this general walk does not update the persisted key-block checkpoint. The ordered key-block walk requires every link to start at the previously verified destination and terminates at the explicitly requested older block.

**Trust direction matters:** never start a backward walk from the provider's `mc_id` merely because the response contains it. The initial `from` must already be trusted (for example, an operator-pinned checkpoint). This adapter does not authenticate a provider-supplied starting block, does not verify forward progress from an older checkpoint to a newer provider block, and does not make the returned shard block final by itself. The API response's masterchain ID helper checks identity only. A complete deposit flow still needs an authenticated masterchain reference, the shard-state commitment, shard block proof, account-block transaction inclusion, transaction semantics, replay protection, and audited ledger integration.


The same adapter exposes `ValidateToncenterShardBlockProofEnvelope` for the parsed TON Center v2 `getShardBlockProof` response. It bounds shard and masterchain proof-link counts, requires all proof cells and complete 32-byte root/file hashes, and binds the response's shard `from` identity to the exact requested shard block. This is only a transport-envelope gate: TON Center's `mc_id` remains untrusted, parsed cells still need bounded BOC decoding at the transport boundary, and every proof must still be passed through the authenticated masterchain/key-block and shard-commitment verifiers. Passing this check does not establish finality or authorize deposits.


## Standalone checkpoint monitor worker (observation-only)

The cmd/checkpoint-monitor command is the first standalone process for the verifier. It is intentionally limited to proving that the operator-provisioned testnet trust anchor can authenticate the current masterchain head:

1. Requires TON_VERIFIER_DATABASE_URL and a dedicated database login that is a member of bankster_ton_verifier. The application runtime login is not suitable.
2. Loads (but never inserts or changes) the ton-testnet checkpoint through the restricted SECURITY DEFINER function.
3. Fetches the official TON testnet global config and requires an exact match with validator.init_block (workchain, shard, seqno, root hash, and file hash).
4. Connects to the liteservers listed in that config and constructs ProofCheckedLiteClient with the stored checkpoint.
5. Polls the current masterchain head every 30 seconds through tonutils-go's secure proof-check policy. It independently re-verifies every advancing head from the immutable operator-pinned checkpoint (including a guard against lower sequence numbers or conflicting hashes), then verifies the returned block header against that head's root hash and rejects timestamps older than five minutes or more than 30 seconds in the future.

Required environment:
- TON_VERIFIER_DATABASE_URL: PostgreSQL URL with TLS (sslmode=require or sslmode=verify-full), supplied through the worker's secret manager.
- TON_VERIFIER_NETWORK: optional; if set, must be ton-testnet.

Run locally from this module with go run ./cmd/checkpoint-monitor. The worker exits non-zero on missing credentials, unavailable/unseeded checkpoint, config mismatch, database-role failure, liteserver connection failure, or initial proof failure. It never seeds a checkpoint, writes deposit observations, writes verified proofs, or credits a ledger.

This is a real proof-checked checkpoint monitor, not yet a deposit watcher. It does not discover deposit candidates or process account histories. Those remain separate work; do not deploy it as a customer deposit service or enable crediting.

### One-shot testnet deposit verification harness

Set TON_VERIFY_ONCE=true and provide TON_VERIFY_DESTINATION (standard TON address), TON_VERIFY_TX_HASH (64 hex characters), TON_VERIFY_TX_LT (positive logical time), and TON_VERIFY_MIN_NANO (positive nanotons integer). The worker first performs the same TLS database connection, checkpoint-to-global-config match, and secure liteserver bootstrap; it then checks that exact candidate using VerifyIncomingTONDeposit and exits. A successful result is logged as an observation with ledger_credited=false. No database rows are written. Missing, malformed, absent, or semantically invalid candidates fail closed. Use only a testnet transaction and never treat this output as a customer balance or credit authorization.

### Zero-compute-service scheduled execution

Render does not offer free background workers; its free compute instances are limited to web services, Postgres, and Key Value. The repository therefore includes .github/workflows/ton-checkpoint-monitor.yml as a no-extra-hosting alternative for this public repository. It runs one proof-checked checkpoint/head poll every five minutes via GitHub Actions and exits; it is not an always-on daemon and scheduled runs can be delayed. GitHub scheduled workflows run only from the default branch, so this schedule becomes active only after this PR is merged. GitHub also requires the workflow file to exist on the default branch before workflow_dispatch events are accepted; after this PR is merged, an administrator can use the Actions UI and select the default `main` branch to run. The job explicitly refuses to receive the database secret on any other branch, because manual dispatch must not execute arbitrary branch code with production credentials.

To enable it, an administrator must add repository variable TON_VERIFIER_ENABLED=true and repository secret TON_VERIFIER_DATABASE_URL. The secret must be a dedicated PostgreSQL login with membership in bankster_ton_verifier and TLS enabled; never use the web app runtime DATABASE_URL. The worker still exits until an operator has independently provisioned the initial testnet checkpoint matching validator.init_block. For a manual exact-candidate test, run the workflow with verify_deposit=true and supply the destination, transaction hash, logical time, and minimum nanotons. This path remains observation-only and never credits balances.
