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
