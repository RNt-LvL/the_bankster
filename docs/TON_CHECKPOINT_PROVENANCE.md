# TON testnet checkpoint provenance and approval

## Status

**No authenticated TON testnet bootstrap value is approved by this repository.**
The values recorded in the checkpoint-monitor README are a historical cross-check of two public config URLs. They are not an authenticated trust anchor and MUST NOT be copied into the database.

This procedure defines the evidence required before an operator may provision the initial `ton-testnet` checkpoint. It does not itself authenticate a checkpoint and does not authorize mainnet use or deposit crediting.

## Required evidence package

Keep an immutable, access-controlled record outside the application database containing:

- Network name (`ton-testnet`) and the exact masterchain block identity: workchain, shard, sequence number, 32-byte root hash, and 32-byte file hash.
- The complete source artifact or signed statement from which the values were obtained, not only a URL or screenshot.
- Source publisher/maintainer identity and the cryptographic signature or other independently verifiable authentication material.
- The verification procedure, tool versions, command output, UTC observation time, and SHA-256 digest of every retained artifact.
- The operator who performed verification and a second reviewer who independently checked the artifact, signature, block identity, and hashes.
- A written approval decision tied to the exact artifact digest and exact checkpoint tuple.

## Acceptable authentication

The source must be authenticated independently of the public config endpoint being checked. Examples of acceptable evidence, subject to security review, are:

1. A checkpoint distributed through a trusted, authenticated TON maintainer channel with a verifiable signature whose signing key was already trusted out of band.
2. A checkpoint derived from a separately trusted genesis/zero-state or validator trust-anchor artifact, with a reproducible cryptographic verification chain and independently reviewed key provenance.
3. An organization-controlled, pre-established trust anchor whose custody and change history are documented, provided the method genuinely anchors the TON network identity and is not merely a copy of the same public config.

The following are **not** sufficient on their own:

- Two public config mirrors returning the same `validator.init_block`.
- A value returned by TON Center, an explorer, a public API, or a liteserver without an independently authenticated trust anchor.
- TLS, DNS, a successful HTTP response, or a matching hash copied from an unauthenticated page.
- A value inferred from the current head or selected because it makes the verifier pass.

## TON-specific trust-boundary note

TON's official configuration documentation states that configuration parameters are stored in masterchain state. It also describes the testnet-style external-message update path: the message is signed by a private key corresponding to a public key stored in the configuration smart contract's data; that public key can itself be changed by a message signed by the previous key. See the [TON blockchain configuration documentation](https://docs.ton.org/foundations/config).

This mechanism authenticates authorized configuration changes **relative to an already trusted masterchain state**. It does not, by itself, authenticate a downloaded global-config JSON file or establish the initial masterchain trust anchor: verifying the state and the key ultimately still depends on a previously trusted block identity and key provenance. Therefore, observing a public config file, even one whose `validator.init_block` agrees with another mirror, is not a substitute for the independent bootstrap evidence required above. Do not treat the configuration contract's update-signature mechanism as a signature over the global-config download unless a separate, verifiable signed artifact explicitly provides that binding.

## Approval and provisioning gate

Before provisioning:

1. Fetch the current official testnet config and record its complete artifact digest and `validator.init_block`.
2. Authenticate the independent trust-anchor evidence using a pre-trusted key/channel or the documented cryptographic derivation. Do not bootstrap trust from the artifact being authenticated.
3. Require two-person review. Both reviewers must confirm that the authenticated evidence binds the exact workchain, shard, sequence number, root hash, and file hash to `ton-testnet`.
4. Confirm the authenticated checkpoint exactly matches the current `validator.init_block`. If it does not, stop and investigate; do not substitute a newer block or update the pin automatically.
5. Preserve the evidence package and approval record before running any provisioning SQL. Record the evidence digest and approval identities in the operational change record.
6. Provision only the testnet row through the restricted checkpoint-owner procedure. The application runtime and verifier login must never seed the checkpoint.
7. Run the observation-only checkpoint monitor and confirm proof verification. A successful monitor run is not approval to credit deposits.

If any evidence, signature, key provenance, reviewer approval, or exact-match check is missing, **do not provision**. Keep the checkpoint absent; the monitor must fail closed.

## Runtime invariants

- The checkpoint remains immutable as the initial trust anchor. Later verified key-block progression is a separate proof-checked operation.
- Public config matching is a consistency check after authentication, not authentication itself.
- The worker remains testnet-only and observation-only.
- No checkpoint bootstrap step may write verified deposit proofs, update customer balances, or credit the ledger.
- Mainnet activation requires a separate security review and a distinct authenticated trust-anchor process.

## Current blocker

As of this document, the repository has not established a verifiable, independently authenticated testnet bootstrap artifact and signing-key provenance. Therefore no checkpoint is approved and the database must remain unseeded. This document intentionally does not include a candidate hash or provisioning command.
