# TON testnet checkpoint: dual-review approval procedure

The checkpoint is a trust anchor. Matching two public global-config URLs is not authentication. The worker now refuses to use the database checkpoint unless it matches the current official testnet \`validator.init_block\` **and** a signed approval bundle validates against two distinct Ed25519 public keys pinned in deployment configuration.

## What the two signatures mean

Two independently identified reviewers attest to the same canonical payload containing:
- network and complete masterchain block identity (workchain, shard, seqno, root hash, file hash);
- HTTPS URI of the evidence package;
- SHA-256 digest of the evidence package;
- observation time, authentication method, and an explicit independence statement.

The signature domain is \`THE_BANKSTER_TON_CHECKPOINT_APPROVAL_V1\`. Both signatures cover every field above. Any change to the checkpoint or evidence metadata invalidates both signatures.

The public keys are **not** accepted from the bundle. They must be provisioned independently as repository/environment variables:
- \`TON_CHECKPOINT_REVIEWER_ONE_ID\`
- \`TON_CHECKPOINT_REVIEWER_ONE_PUBKEY_HEX\`
- \`TON_CHECKPOINT_REVIEWER_TWO_ID\`
- \`TON_CHECKPOINT_REVIEWER_TWO_PUBKEY_HEX\`

The IDs must differ, the public keys must differ, and exactly two signatures are required. The private keys must remain with the reviewers and must never be added to GitHub, CI, chat, or the database.

## Authenticated TON source found for the current testnet init_block

A strong primary-source provenance record was located in the official `ton-blockchain/ton-blockchain.github.io` repository:

- PR [#24, “Update testnet init_block”](https://github.com/ton-blockchain/ton-blockchain.github.io/pull/24) was merged into the official repository on 2026-05-27 by `EmelyanenkoK`; GitHub reports the PR author `sonofmom` as a repository `MEMBER`.
- The merge commit is [`2e2565db2b57756ac56a0e0dd058e1fc4b6a1204`](https://github.com/ton-blockchain/ton-blockchain.github.io/commit/2e2565db2b57756ac56a0e0dd058e1fc4b6a1204). GitHub's commit API reports its PGP signature as `verified: true`, reason `valid`.
- The file `testnet-global.config.json` at that exact signed commit contains:
  - workchain `-1`
  - shard `-9223372036854775808`
  - seqno `58834988`
  - root hash (base64) `jHEWFMBqUT4CbdFFby8Bo7W0EvWpn/GwUOI+mxAyMdk=`
  - file hash (base64) `iYwlpFmaM76gtELoDsOHdGHqrIJLSX67vGcPfQd5Jdc=`
- The current official `main` version of that file was fetched and its `validator.init_block` is byte-for-byte identical in all five identity fields.
- A full GitHub compare from the signed commit to current official `main` was preserved in `docs/evidence/ton-testnet-init-block/official-mainline-comparison.json`. It covers 15 subsequent commits. In the complete file diff, `testnet-global.config.json` changes only liteserver endpoint records; its `validator.init_block` is unchanged. Other files changed separately, including DHT/global config, collator lists, and registry-voting configuration. The comparison record includes commit IDs, GitHub signature-verification status for each commit, changed-file summaries, and the exact patch for `testnet-global.config.json`. This demonstrates continuity of the init_block fields in the observed mainline diff, but does not make the unsigned current config itself a separately authenticated trust root.

This is materially stronger than mirror agreement: it provides a GitHub-verified maintainer signature on the official config change, a separately authenticated maintainer merge event, and continuity to the current config. It is the candidate primary-source evidence package for the Bankster reviewers. Preserve the raw file at the signed commit, the commit API response including the verification object, PR #24 metadata, the later diffs, and the current-file comparison in the immutable evidence package. GitHub's `verified` flag is an assertion by GitHub; reviewers must independently confirm the signing identity/key fingerprint and official-repository context before approving.

## Evidence package requirements

Before either reviewer signs, assemble an immutable evidence package and publish it at a stable HTTPS URI. Include:
1. exact zero-state/init-block identity and both 32-byte hashes;
2. original artifact bytes and SHA-256 digest;
3. origin, retrieval method, retrieval timestamp, and chain of custody;
4. proof of origin authenticity (for example, a verifiable signature whose signing key is independently anchored, or an independently operated trusted validator/consensus source);
5. the validation commands and their raw outputs;
6. reviewer-specific notes showing that the two reviewers used separate trust paths.

A pair of mirrors, matching TLS endpoints, a public API response, or a hash copied from an untrusted provider is not sufficient. If the source's signing key or validator trust root cannot itself be authenticated, stop: the evidence is not adequate.

## Review and signing

Each reviewer independently retrieves the evidence package, checks its digest, authenticates the source through their separate trust path, and confirms that the complete block identity matches the currently published \`validator.init_block\`. Reviewers must not share private keys or sign on behalf of each other.

The starter template is `docs/evidence/ton-testnet-init-block/checkpoint-approval-bundle.template.json`. It pins the evidence-manifest SHA-256 `3069c54adfc1f3d8bdf3867e68634925f22cfcafd21ea02cf32f05385a524279` and the exact init_block hashes. Its timestamp and reviewer statements are deliberately invalid placeholders; it is not deployable.

The bundle is a JSON document with version 1 and the fields represented by \`CheckpointApprovalBundle\` in \`checkpoint_approval.go\`. Each reviewer signs the exact bytes returned by \`CheckpointApprovalPayload\`; the signature is standard base64 Ed25519. The signed bundle is committed as:

\`config/ton-testnet-checkpoint-approvals.json\`

Do not create a bundle with placeholder hashes, synthetic test keys, or signatures from one person under two identities. Unit-test keys are only test fixtures and must never be used for deployment.

## Provisioning order

1. Obtain and independently authenticate the checkpoint evidence.
2. Have two different reviewers sign the same payload.
3. Pin their two public keys and reviewer IDs in the protected GitHub environment/repository variables using an independently reviewed administrative process.
4. Commit the completed signed bundle. CI and the worker validate its signatures and exact checkpoint binding.
5. Only after all evidence and signatures pass review, provision the exact same checkpoint into the restricted database store using the operator-only procedure in [ton-verifier-checkpoint-operations.md](ton-verifier-checkpoint-operations.md).
6. Run the monitor and confirm it verifies the current masterchain head from the pinned checkpoint.

The monitor fails closed if the bundle, either public key, either signature, or the exact checkpoint match is absent or invalid. The database seeding operation remains a separate operator action and is never performed by the worker.

## Limits

The verifier cryptographically enforces two distinct signatures and binds them to an evidence digest and exact checkpoint. It cannot determine whether human reviewers actually followed independent procedures, nor can it manufacture an authenticated TON origin. Those facts depend on the independently anchored evidence package and protected reviewer-key provisioning. No initial checkpoint is approved merely by merging this code.


## Preserved upstream evidence artifacts

The exact signed-commit config, current official config, GitHub commit-verification response, merged PR #24 metadata, evidence manifest, and SHA-256 checksums are preserved in [docs/evidence/ton-testnet-init-block/](evidence/ton-testnet-init-block/README.md). The package is committed on this PR branch and is available at the corresponding GitHub file URLs. The shard value in the manifest is encoded as a decimal string so JavaScript/JSON consumers do not silently round the signed 64-bit integer. Verify the raw artifacts with `sha256sum -c SHA256SUMS` before independent review.

## Explicit workflow arming gate

The scheduled monitor job is skipped unless all of the following repository variables are set: `TON_VERIFIER_ENABLED=true`, `TON_CHECKPOINT_APPROVAL_BUNDLE_READY=true`, and both reviewer IDs/public-key hex values are present. It also checks that the committed approval bundle file exists and is non-empty before starting the Go worker. Keep `TON_CHECKPOINT_APPROVAL_BUNDLE_READY` unset (or not `true`) until the exact signed bundle has two valid independent approvals and both distinct public keys are pinned out-of-band. This prevents a configured-but-unprovisioned monitor from running every schedule interval.


## Reviewer-free alternative under investigation (not enabled)

A second path is being evaluated for the case where Bankster cannot recruit two independent reviewers. It is **not** equivalent to two-person review and must not be described as such.

The current TON documentation exposes a more specific testnet configuration-authority model than the generic signed-external-message description above:

- [TON blockchain configuration](https://docs.ton.org/foundations/config) states that configuration is part of a particular masterchain state and that testnet configuration changes can be authorized by a public key stored in the configuration contract.
- The same current reference lists negative configuration slots with testnet-specific authority data: `-10000` (testnet slot controlled by a TON Config Parameter Ownership NFT), `-1` (address of the testnet NFT collection representing ownership of configuration slots), `-999` (master public key authorizing configuration-contract actions), and `-1003` (additional public keys authorizing configuration-contract actions). These slots are implementation-specific and are not guaranteed to exist at every block.
- The official API documents historical configuration reads by masterchain `seqno` (for example, `getConfigAll` / `getConfigParam`), but an API response alone is not a cryptographic proof.

A reviewer-free *single-root* profile could only be considered after all of the following are implemented and independently reproducible:

1. Verify the OpenPGP signature of the exact official TON config-repository commit locally, using a pinned signing-key fingerprint. Do not treat GitHub's `verified: true` field or HTTPS as the cryptographic verification itself.
2. Bind the signed commit to the exact `validator.init_block` tuple already recorded in the evidence manifest.
3. Obtain the masterchain state/config at the corresponding historical block and verify its block/state proofs from the signed block identity, rather than trusting a JSON response from one API provider.
4. Decode and inspect the historical `-1`, `-10000`, `-999`, and `-1003` values and the relevant config-contract/NFT account states. Establish which authority controlled the testnet configuration at that block, and verify any ownership/key rotations through authenticated on-chain transactions and state transitions.
5. Verify the relevant config update message/signature and prove that the resulting config contained the exact init-block identity. Check the authority history both before and after the signed repository commit; a current owner/key does not prove who controlled it historically.
6. Add fixtures and negative tests for missing historical slots, malformed cells, unproven account state, key rotation gaps, wrong NFT owner, wrong config contract, and mismatched init-block fields.

If this chain verifies, the resulting policy would be explicitly named something like `official-ton-single-root`: it trusts one authenticated TON repository signing identity plus the TON chain proof rooted in the signed block. It would **not** claim two independent human approvals, and it would carry a documented single-authority compromise risk. Enabling it for deposit finality or production would require a separate explicit risk decision.

**Current status:** this investigation has identified the relevant TON authority slots, but has not yet retrieved and cryptographically verified the historical masterchain/config-contract/NFT proof for the target block. Therefore the existing two-signature gate remains mandatory; no checkpoint is approved or seeded by this research.


### Source-code inspection result and an important boundary

The TON core repository's current `crypto/smartcont/config-code.fc` provides a concrete implementation reference:

- `recv_external` verifies ordinary external-message signatures against the `public_key` stored in the config contract data, before accepting and executing the action.
- Action `0x50624b21` changes that stored master public key.
- The proposal path treats parameter `-999` as appointing or deposing the dictator/master public key.
- The contract stores the configuration dictionary, sequence number, master public key, and proposal dictionary in its persistent data.

This supports the general model that a config-contract key can authorize signed configuration changes and that key rotation is stateful. It does **not** yet prove that this exact source revision/code hash was deployed to TON testnet at the target checkpoint. Nor does this file implement the `-10000` NFT-controlled testnet extension slot: that slot is documented separately as implementation-specific. We must identify and verify the actual testnet contract code hash and the relevant NFT/ownership contract implementation at the historical block before relying on either path.

Accordingly, do not treat the current `config-code.fc` source, a current testnet config dump, or a present-day NFT owner as proof of historical authority. The proof must connect the signed init-block evidence to a masterchain state whose block/state root is authenticated, then verify the config account code/data and every relevant authority transition at that historical state. A proof gap or a code-hash mismatch is a hard failure.
