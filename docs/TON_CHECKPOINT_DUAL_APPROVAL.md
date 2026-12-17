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

## Database capability split

Migration `0021_split_ton_checkpoint_reader_advancer_roles.sql` separates checkpoint read from trust-anchor advancement:

- `bankster_ton_checkpoint_reader` can execute only `load_ton_keyblock_checkpoint`.
- `bankster_ton_checkpoint_advancer` can execute only the compare-and-swap advance function.
- The existing `bankster_ton_verifier_login` is moved from the legacy combined verifier role to the read-only reader role. It cannot advance the trust anchor.
- No login is granted the advancer role by this migration. A future key-block synchronization process must receive a separate credential, reviewed and provisioned explicitly; if it needs to load and advance, that credential must be granted both narrow roles.
- The application runtime and RLS-definer roles retain no checkpoint function or table access.

The checkpoint store's `Load` method assumes the reader role; `CompareAndSwap` assumes the advancer role. The current monitor uses only `Load`.
