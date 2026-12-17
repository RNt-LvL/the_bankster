# TON testnet init_block evidence package

Preserved exact public source artifacts for independent review.

## Upstream provenance
- Official repository: https://github.com/ton-blockchain/ton-blockchain.github.io
- Merged PR: https://github.com/ton-blockchain/ton-blockchain.github.io/pull/24
- Signed commit: https://github.com/ton-blockchain/ton-blockchain.github.io/commit/2e2565db2b57756ac56a0e0dd058e1fc4b6a1204
- Commit API response: https://api.github.com/repos/ton-blockchain/ton-blockchain.github.io/commits/2e2565db2b57756ac56a0e0dd058e1fc4b6a1204
- Source config: https://raw.githubusercontent.com/ton-blockchain/ton-blockchain.github.io/2e2565db2b57756ac56a0e0dd058e1fc4b6a1204/testnet-global.config.json
- Current config: https://raw.githubusercontent.com/ton-blockchain/ton-blockchain.github.io/main/testnet-global.config.json
- Mainline comparison: `official-mainline-comparison.json` (15 commits from the signed init_block commit to current main)

GitHub reports the signed commit as `verified=true`, reason `valid`. The PR metadata records the merge event and repository context. Exact config bytes from the signed commit and current main are stored here. See `SHA256SUMS`.

## Exact init_block identity

```json
{
  "workchain": -1,
  "shard": "-9223372036854775808",
  "seqno": 58834988,
  "root_hash": "jHEWFMBqUT4CbdFFby8Bo7W0EvWpn/GwUOI+mxAyMdk=",
  "file_hash": "iYwlpFmaM76gtELoDsOHdGHqrIJLSX67vGcPfQd5Jdc="
}
```

All five identity fields match between the preserved signed-commit config and current official main config. The 64-bit shard value is represented as a decimal string in this manifest to avoid IEEE-754 precision loss; compare it to the raw JSON integer.

## Reproduce artifact checks

```sh
sha256sum -c SHA256SUMS
```

Then independently authenticate the signing-key fingerprint and official repository context, inspect the PR merge event, and compare the five init_block fields.

## Limits and safety
This is not a Bankster approval bundle. GitHub's verified flag alone is not an independent trust root. Reviewers must authenticate signer identity/key fingerprint and repository context through separate trust paths. No Bankster reviewer signatures are included. No database checkpoint is seeded, no deposit is credited, and no production system is changed by this package.

## Bankster approval bundle template

`checkpoint-approval-bundle.template.json` binds the exact checkpoint identity to the SHA-256 digest of `evidence-manifest.json`:

`3069c54adfc1f3d8bdf3867e68634925f22cfcafd21ea02cf32f05385a524279`

The template intentionally contains invalid `observed_at` and reviewer-method placeholders and an empty approvals array. It is **not a valid approval bundle** and must not be copied to the workflow's production bundle path unchanged.

After both reviewers complete their independent review, agree on the exact shared RFC3339 observation timestamp, authentication-method statement, and independence statement. Both must sign the exact same unsigned payload. Keep private keys offline. The first reviewer signs the filled bundle; the second reviewer signs the output containing the first approval. The resulting signed bundle is a separate artifact and should be committed only after both signatures and deployment-pinned public keys are independently verified.
