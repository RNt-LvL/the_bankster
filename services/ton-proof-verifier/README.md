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
