# TON transaction finality verification design

Status: design gate only. No proof is currently accepted and no observation may be promoted from `unverified`.

## Security objective

Prove that a particular native TON inbound message and its destination-account transaction are included in a shardchain block whose hash is committed by a cryptographically authenticated masterchain block. A TON Center lookup, explorer page, transaction hash, or provider's `ok: true` response is not a proof.

TON's documentation describes basechain transaction proof as: authenticate a trusted masterchain block, validate its block data, extract the relevant shard hash from `shard_hashes`, validate the shardchain block against that hash, and locate the transaction in that block. See [TON proofs overview](https://docs.ton.org/foundations/proofs/overview), [payment processing finality](https://docs.ton.org/applications/payments/overview), and [transaction structure](https://docs.ton.org/foundations/messages/overview).

## Required verification pipeline

1. **Trust anchor.** Start from a pinned, independently distributed trusted masterchain key-block identity/root hash and validator configuration. Never bootstrap trust from the same untrusted RPC response being checked.
2. **Masterchain continuity.** Verify block IDs, predecessor links, key-block transitions, validator-set changes, validator signatures, and the protocol's required signature weight/quorum. Reject gaps, conflicting roots, stale anchors, unsupported protocol versions, and malformed validator data.
3. **Masterchain block.** Parse the supplied Bag of Cells (BoC), recompute the root/file hashes using TON cell rules, validate the block identity and authenticated signatures, and parse the masterchain extra data.
4. **Shard commitment.** Extract the exact workchain/shard/seqno/root hash from the authenticated `shard_hashes` entry. Do not trust a provider's statement that a shard block belongs to a masterchain block.
5. **Shard block proof.** Validate the shard block's BoC/root hash and the Merkle proof path against the exact authenticated shard commitment. A `getShardBlockProof` response is proof material only; the application must verify it locally.
6. **Transaction inclusion.** Verify the Merkle path from the shard block to the account block and exact account transaction. Match account address, transaction hash, logical time, inbound message hash, destination, source, and value. Reject a proof for a different transaction even if the account or block is correct.
7. **Execution semantics.** For native TON deposits, validate the transaction's execution outcome and message semantics. Reject aborted/bounced/failed executions and malformed or ambiguous message structures. Keep jettons out of this verifier; TEP-74 deposits need a separate jetton-wallet proof and notification/trace policy.
8. **Replay and idempotency.** Bind the verified proof to network, account, transaction hash, logical time, message hash, and block ID. Persist the proof digest and verifier version. A unique constraint must make retries idempotent.
9. **Ledger posting.** Only a separate narrowly scoped posting function may convert a verified event into a balanced double-entry ledger transaction. The function must re-check tenant, asset, network, destination ownership, amount, idempotency, and verifier status in one database transaction. Never expose a general-purpose endpoint to mark a row finalized.
10. **Reorg/fault handling.** A proof must remain tied to its authenticated masterchain root. If the trusted-root advancement detects a conflicting or invalid chain, stop posting and raise an operational incident; do not silently rewrite immutable events. Define compensating/reversal entries before mainnet launch.

## Implementation constraints

- Use an audited TON cell/BoC and block parsing implementation; do not write ad-hoc TL-B, Merkle, or signature parsing for money movement.
- Pin exact dependency versions and maintain a test corpus of valid and adversarial BoCs/proofs.
- Verify locally in the application or a separately audited verifier service. The RPC provider only transports candidate data.
- Enforce strict byte, depth, cell-count, proof-size, and CPU/time limits before parsing.
- Test malformed BOCs, wrong root/file hashes, wrong shard, wrong seqno, wrong validator set, invalid/insufficient signatures, missing predecessor/key-block transitions, pruned branches, altered Merkle paths, wrong account/transaction/message hashes, bounced/aborted transactions, replay, and cross-tenant attempts.
- Keep provider reconciliation evidence separate from cryptographic proof records.
- Add an independent security review and a testnet soak period before any mainnet deposit or customer ledger credit.

## Current implementation state

The current observer uses TON Center testnet polling and exact hash + logical-time rechecks. Those are provider-derived facts only. Migration `0016_unverified_ton_observation_finality.sql` deliberately permits only `finality_status = 'unverified'`. Migration `0018_require_verified_proof_for_deposit_credit.sql` adds an immutable proof-record table and deferred constraints requiring an exact proof match before a deposit can be marked credited or a `deposit_credit` ledger transaction can commit. Neither the runtime nor the existing RLS-definer role can insert proof records. The isolated Go verifier now contains proof primitives for bounded BOC/Merkle checks, validator signatures and selection, forward key-block links, durable checkpoint CAS, authenticated shard commitment and transaction inclusion, plus native-TON deposit semantic checks. These are not yet wired into a production proof-ingestion or ledger-posting path. No finality promotion, customer deposit credit, withdrawal, private-key custody, or staking execution is enabled. This is intentional.


## Initial isolated proof primitive

The draft branch now contains `services/ton-proof-verifier`, a Go module pinned to `tonutils-go v1.20.0`. It performs bounded BOC decoding and checks a single Merkle-proof cell against a root hash supplied by a caller. The parser does not trust serialized hashes, limits payloads to 1 MiB and 4,096 cells, and has tests for a valid proof, a wrong trusted root, malformed input, and oversize input.

This is only the low-level Merkle-cell primitive. The root is an input precondition, not authenticated by this module. The masterchain trust anchor, validator signatures and transitions, shard commitment, block parsing, transaction/account inclusion, and deposit semantics remain unimplemented. A passing unit test or this primitive's success must never promote an observation to finalized or allow ledger credit.


## Validator-signature primitives added to the draft

The isolated Go verifier now includes:

- TON block-signature payload construction: `0x706e0bc5 || root_hash || file_hash` (68 bytes).
- TON validator `node_id_short` derivation: SHA256 of `pub.ed25519#4813b4c6 || public_key`.
- Ed25519 verification for each supplied signature.
- Weighted quorum using arbitrary-precision arithmetic and a strict `3 * signed_weight > 2 * total_weight` comparison.
- Fail-closed rejection of duplicate validator IDs/signatures, unknown signers, mismatched derived node IDs, malformed keys, and tampered signatures.

The encodings are grounded in the TON trustless-interaction reference and TON core implementation. This still does not make the component a light client: no verified key-block bootstrap, validator-set extraction from ConfigParam 34, epoch transition validation, masterchain continuity, or authenticated trusted root persistence is present. The caller-supplied validator set is not trusted by virtue of passing this function. Do not wire this into deposit-credit authorization yet.

## ConfigParam 34 parsing primitive

The isolated Go verifier parses the extended `validators_ext#12` structure and validates descriptor encodings, dictionary shape, non-zero weights, total-weight consistency, and the validator-set time interval. A separate `ParseMainchainValidators` helper consumes both ConfigParam 28 (Catchain) and ConfigParam 34, checks the target block identity and active time interval, and delegates validator selection—including Catchain V2 masterchain shuffling—to the pinned `tonutils-go` implementation. It derives the selected validators' canonical TON node IDs locally. Tests cover selection and malformed/inactive inputs.

The structural parser's raw dictionary order is not sufficient to identify the signing set when Catchain shuffling is enabled; only the Catchain-aware selector should be used to prepare a candidate signing set. Neither helper authenticates the config cells or target block. Key-block inclusion, validator-set transition authorization, masterchain continuity, and trusted checkpoint persistence remain unimplemented. These helpers must not be used to authorize deposit credit.


## Pinned key-block checkpoint and forward link

The verifier now has a typed operator-pinned `TrustedCheckpoint` bound to an explicit network and masterchain block identity. The checkpoint validator checks structure and network binding only; it cannot establish that the configured hashes are canonical. Operators must provision the checkpoint out of band after authenticating the network zero-state or a key block. The checkpoint must never be sourced from the same HTTP provider that supplies candidate proofs.

A forward-link wrapper calls the pinned `tonutils-go` `CheckForwardBlockProof` implementation. It verifies the destination is a key block and checks its weighted signatures using ConfigParam 28/34 proven under the source block. Each accepted key block must become the next persisted checkpoint. A missing, invalid, or non-advancing link fails closed.

The draft now also contains a coordinator that consumes an ordered batch of links from a durable checkpoint-store interface, requires exact source-to-previous-target continuity, verifies every link before writing, and uses an atomic compare-and-swap to persist only the final checkpoint. Failed verification, discontinuities, and concurrent checkpoint changes leave state unchanged. Unit tests cover the coordinator's ordering and atomicity using an injected test verifier; they do not prove TON cryptography.

Still missing: a reviewed canonical checkpoint ceremony and network-specific pins, proof acquisition, fork/rollback/fork-choice handling, real network fixtures for successful and adversarial transitions, full shard-to-masterchain and account-block path verification, inbound message/destination/amount/aborted/bounced semantic checks, replay protection, and audited transaction-inclusion-to-credit wiring. The PostgreSQL adapter supplies persistence only; it does not close any of these verification gaps. No deposit can be credited by this verifier today.


## Transaction inclusion primitive

`services/ton-proof-verifier/transaction_inclusion.go` wraps the pinned `tonutils-go` `ton.CheckTransactionProof` function and requires a 32-byte transaction hash, non-zero logical time, 32-byte account hash, and a parsed `ShardAccountBlocks` dictionary. It rejects missing or malformed inputs and reports non-inclusion distinctly. The dictionary must come from a shard block whose block root and shard-to-masterchain commitment have already been authenticated. The wrapper does not establish that prerequisite, parse or authenticate a provider response, check inbound message destination/value, or promote finality. Unit tests cover malformed inputs and absent transactions; real proof fixtures remain required.


## Durable TON checkpoint persistence

Migration `0019_ton_keyblock_checkpoint_store.sql` adds a per-network masterchain checkpoint table. Its table owner and verifier caller are separate NOLOGIN roles. The verifier receives only fixed-purpose SECURITY DEFINER functions for reading the checkpoint and compare-and-swap advancement; it has no direct table access. The ordinary runtime and existing RLS definer have no checkpoint access.

The initial checkpoint is deliberately not auto-created. An operator must provision a trusted mainchain zero-state/key-block identity out of band after independent authentication. A dedicated database login must be provisioned separately and granted membership in `bankster_ton_verifier`; application credentials must not be reused. The Go `PostgresCheckpointStore` adapter uses the fixed-purpose SQL functions. This supplies durable storage and atomic CAS, not proof validation, fork choice, or deposit authorization.


Operational provisioning steps and role-separation checks are in [ton-verifier-checkpoint-operations.md](ton-verifier-checkpoint-operations.md). The runbook intentionally leaves initial trust-anchor seeding and dedicated database credentials to an operator.


## Inbound native-TON deposit semantics gate

`deposit_semantics.go` checks an already authenticated `tlb.Transaction` against an explicitly configured standard destination and minimum nanoTON amount. It rejects account/workchain mismatches, missing or non-internal inbound messages, wrong destination, bounced messages, insufficient value, non-ordinary transaction descriptions, aborted transactions, bounce phases, and failed action phases. This is a fail-closed semantic primitive only: the caller must first verify masterchain continuity, shard inclusion, and exact transaction inclusion. It does not create verified-proof records, call the ledger, or permit customer crediting.


## Authenticated shard-to-masterchain transaction inclusion

`authenticated_shard_transaction.go` now composes the pinned `tonutils-go` proof primitives for the shard boundary. Given a masterchain block that the caller has already authenticated from the persisted operator checkpoint, it verifies the two-root masterchain shard-state proof with `ton.CheckShardInMasterProofForAccount`, requiring the exact workchain, shard, seqno, root hash and file hash to be committed for the destination account. It then verifies the shard block root proof, checks the parsed block header identity against the requested shard block, parses `ShardAccountBlocks` as a proof, and verifies the exact transaction hash, logical time and account hash with `ton.CheckTransactionProof`.

The helper accepts parsed cell objects; transport-layer BoC size/cell/depth limits must be applied before constructing them. It does not authenticate the masterchain block or its validator chain, prove that the selected masterchain block is the appropriate canonical/finalized reference, resolve forks, inspect transaction semantics, implement replay protection, or write a proof record/ledger entry. A real network fixture suite and full adversarial proof corpus remain required before any credit path can be enabled.


## Proof-bound inbound deposit pipeline

`deposit_proof_pipeline.go` composes the inclusion and semantic checks. It serializes the supplied `tlb.Transaction` back to its canonical TON cell, derives the transaction hash locally, checks the supplied logical time and account address against the configured destination, verifies shard inclusion against the already-authenticated masterchain commitment, and only then evaluates native-TON inbound semantics. This prevents a caller from supplying one transaction's proof identity alongside a different parsed transaction. It still returns only validation success/error: there is no ledger authorization token, verified-proof insertion, balance update, or public credit endpoint.


The transaction inclusion wrapper also rejects nil augmented-dictionary backing data and independently checks that the account block's embedded 256-bit address matches the dictionary key before accepting the transaction proof. This is an additional consistency check around the pinned library verifier.


## TON Center masterchain signature adapter and block identity binding

`toncenter_signatures.go` adapts TON Center v2 `getMasterchainBlockSignatures` responses into the pinned `tonutils-go` signature-set type. It requires the provider response's complete block identity and root/file hashes to match the requested masterchain key block, verifies the target block proof and exact header identity locally, derives validator-set hash and Catchain sequence from the parsed key-block header rather than provider metadata, checks each supplied 32-byte validator key derives the supplied 32-byte node ID, and rejects malformed/duplicate signatures. The resulting signature set is then passed to `ton.CheckForwardBlockProof`, which checks it against ConfigParam 28/34 proven under the source block. `keyblock_chain.go` now also binds both source and target proofs to the complete masterchain header identity and requires both to be key blocks. The provider only transports candidate signature bytes; it does not establish trust.
