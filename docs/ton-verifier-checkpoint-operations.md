# TON verifier checkpoint provisioning runbook

This is an operator-only procedure. Do not run it with the ordinary Bankster application database identity.

## Preconditions

- Before any seed operation, complete [TON checkpoint dual approval](TON_CHECKPOINT_DUAL_APPROVAL.md), verify the two Ed25519 signatures against independently pinned reviewer public keys, and retain the evidence package. A matching public config alone is not sufficient.

- Use a dedicated verifier database login, separate from the web application's database login.
- The verifier login must be a non-superuser, non-owner role with no BYPASSRLS, no CREATEROLE, and no inherited application roles.
- Obtain and independently authenticate the initial TON masterchain zero-state/key-block checkpoint using a trusted process. Do not copy hashes from the same HTTP provider that will later supply proofs.
- Start with ton-testnet. Do not enable mainnet processing based only on a testnet rehearsal.
- The migration 0019_ton_keyblock_checkpoint_store.sql must already be applied.

## Authenticated official config provenance (verified 2026-12-17)

The current testnet `validator.init_block` is anchored to official repository commit [2e2565db2b57756ac56a0e0dd058e1fc4b6a1204](https://github.com/ton-blockchain/ton-blockchain.github.io/commit/2e2565db2b57756ac56a0e0dd058e1fc4b6a1204), introduced by merged [PR #24](https://github.com/ton-blockchain/ton-blockchain.github.io/pull/24). GitHub reports the commit's PGP signature as valid; PR author `sonofmom` is associated as a repository member, and a different member `EmelyanenkoK` merged the PR. The current official config still contains the exact same `validator.init_block`. The later unsigned config commit changes only liteserver endpoints, not the validator block identity. See [TON checkpoint dual approval](TON_CHECKPOINT_DUAL_APPROVAL.md) for the full evidence chain and reviewer requirements.

This provides an authenticated upstream provenance candidate, but it does not replace Bankster's two independent reviewer signatures. Do not seed until the evidence package is preserved, both Bankster signatures validate against independently pinned keys, and all fields match.

## Public testnet config cross-check (observed 2026-12-14)

The following two published config locations were checked during development:

- `https://ton.org/testnet-global.config.json`
- `https://ton-blockchain.github.io/testnet-global.config.json`

At that observation time, both exposed the same `validator.init_block` identity:

- workchain: `-1`
- shard: `-9223372036854775808`
- seqno: `58834988`
- root hash (base64): `jHEWFMBqUT4CbdFFby8Bo7W0EvWpn/GwUOI+mxAyMdk=`
- file hash (base64): `iYwlpFmaM76gtELoDsOHdGHqrIJLSX67vGcPfQd5Jdc=`
- root hash (hex): `8c711614c06a513e026dd1456f2f01a3b5b412f5a99ff1b050e23e9b103231d9`
- file hash (hex): `898c25a4599a33bea0b442e80ec3877461eaac824b497ebbbc670f7d077925d7`

This is a reproducible consistency observation, **not an authenticated trust-anchor decision**. The two URLs may distribute the same upstream configuration, so agreement between them is not independent cryptographic authentication. The values are time-sensitive and must be fetched and checked again at provisioning time. Do not seed the database from this documentation. An operator must authenticate the selected init block/zero-state through a separate trusted procedure and preserve evidence of that procedure before running the SQL below.

## Provision the initial checkpoint

Replace every placeholder with the independently authenticated value. Hashes are exactly 32 bytes encoded as 64 lowercase hexadecimal characters. Never use example or fabricated hashes.

Run as a database migration/operator identity that is authorized to grant the NOLOGIN owner role:

```sql
BEGIN;
GRANT bankster_ton_checkpoint_owner TO CURRENT_USER WITH SET TRUE, INHERIT TRUE;
SET ROLE bankster_ton_checkpoint_owner;

INSERT INTO public.ton_keyblock_checkpoints (
  network, workchain, shard, masterchain_seqno, root_hash, file_hash
) VALUES (
  'ton-testnet',
  -1,
  -9223372036854775808,
  <AUTHENTICATED_MASTERCHAIN_SEQNO>,
  decode('<64_HEX_ROOT_HASH>', 'hex'),
  decode('<64_HEX_FILE_HASH>', 'hex')
);

RESET ROLE;
REVOKE bankster_ton_checkpoint_owner FROM CURRENT_USER;
COMMIT;
```

The unique network key makes seeding non-repeatable. If a checkpoint already exists, stop and investigate; do not overwrite it to make an error disappear.

## Grant the dedicated verifier login

After creating a separate database login through the database provider's secure credential workflow, grant only the verifier capability:

```sql
GRANT bankster_ton_verifier TO <DEDICATED_VERIFIER_LOGIN> WITH SET TRUE, INHERIT FALSE;
```

The verifier process must explicitly SET ROLE bankster_ton_verifier on its database connection. Do not grant this role to bankster_runtime, bankster_rls_definer, or the web application login. Do not put credentials in source control, logs, PR comments, or chat.

## Verify before enabling any worker

- Confirm the verifier login cannot SELECT/INSERT/UPDATE/DELETE public.ton_keyblock_checkpoints directly.
- Confirm it can call only the fixed-purpose load and compare-and-swap functions.
- Confirm the application database login has no checkpoint table or function privileges.
- Exercise a stale-CAS conflict and confirm the worker stops rather than trying a last-write-wins update.
- Keep deposit credit disabled. A stored checkpoint is not a transaction inclusion proof, finality decision, or permission to credit funds.

This runbook provisions infrastructure only. It does not configure a running worker, provide credentials, verify a checkpoint, or enable customer deposits.

## Proof latency and scheduled monitor bounds

Live CI verified a current testnet masterchain head and real inbound transaction from the signed init_block. Proof-chain retrieval can take several minutes, and individual liteserver requests may stall. The proof client therefore retries RPCs across configured liteservers with a 15-second per-attempt timeout.

- The one-shot masterchain check and one-shot deposit proof each use a five-minute context.
- The GitHub Actions monitor job has an eight-minute job timeout.
- The scheduled poll is every ten minutes, leaving room for a slow proof run without queuing a new run every five minutes.
- A manual exact-deposit verification does not perform a separate masterchain check first; the deposit verifier performs the authenticated head check once and reuses it internally.

These longer bounds affect proof verification only. The monitor remains fail-closed, does not advance the checkpoint with its read-only login, and does not credit deposits.

## Explicit workflow arming gate

The scheduled monitor job is skipped unless all of the following repository variables are set: `TON_VERIFIER_ENABLED=true`, `TON_CHECKPOINT_APPROVAL_BUNDLE_READY=true`, and both reviewer IDs/public-key hex values are present. It also checks that the committed approval bundle file exists and is non-empty before starting the Go worker. Keep `TON_CHECKPOINT_APPROVAL_BUNDLE_READY` unset (or not `true`) until the exact signed bundle has two valid independent approvals and both distinct public keys are pinned out-of-band. This prevents a configured-but-unprovisioned monitor from running every schedule interval.
