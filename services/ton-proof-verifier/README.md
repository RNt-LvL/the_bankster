# TON proof verifier component

This module is an isolated, fail-closed primitive for validating a TON Merkle-proof cell against a root hash that has already been authenticated by a separate trust layer.

## Current scope

- Strict base64 decoding.
- 1 MiB maximum BOC payload.
- 4,096-cell parser limit.
- Recompute/validate serialized cell hashes rather than trusting serialized hashes.
- Require exactly one BOC root.
- Verify the Merkle proof against a caller-supplied 32-byte root hash.
- Unit tests cover a valid proof, a mismatched root, malformed inputs, and size limits.

Dependency: `github.com/xssnick/tonutils-go v1.20.0`.

## Explicitly not implemented

This module does **not** authenticate the supplied root hash or verify masterchain signatures, validator-set transitions, masterchain continuity, shard commitments, shard-block proofs, account-block paths, transaction inclusion, inbound message semantics, bounced/aborted status, replay protection, or customer deposit amounts.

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

`validator_set.go` parses the extended `validators_ext#12` TL-B form used by the current validator set in ConfigParam 34. It checks the dictionary size and contiguous indices, descriptor/public-key constructors, non-zero weights, the active time interval, and the aggregate weight. It derives each TON validator node ID from the public key and returns only the first `main` validators for masterchain signature checks.

The parser deliberately rejects the older `validators#11` constructor instead of guessing its layout. Most importantly, parsing is not authentication: the input cell must come from a masterchain state whose block and proof chain have already been independently verified. The parser does not fetch config data from a provider or establish that trust chain.
