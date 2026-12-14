# TON verifier checkpoint provisioning runbook

This is an operator-only procedure. Do not run it with the ordinary Bankster application database identity.

## Preconditions

- Use a dedicated verifier database login, separate from the web application's database login.
- The verifier login must be a non-superuser, non-owner role with no BYPASSRLS, no CREATEROLE, and no inherited application roles.
- Obtain the initial masterchain trust anchor from `validator.init_block` in the official TON testnet global configuration (`https://ton.org/testnet-global.config.json`). Verify the network, workchain `-1`, all-shard ID, positive seqno, and both 32-byte hashes. Do not use `zero_state` here: the secure `tonutils-go` API's `SetTrustedBlockFromConfig` uses `validator.init_block` as the proof-chain starting point.
- Independently review the official configuration before provisioning. Do not copy a current block hash from the same liteserver that will later supply proofs.
- Start with ton-testnet. Do not enable mainnet processing based only on a testnet rehearsal.
- Migrations 0019_ton_keyblock_checkpoint_store.sql and 0021_allow_ton_zero_state_checkpoint.sql must already be applied.
- A zero-state seed uses masterchain seqno `0`; obtain its root/file hashes from the official TON testnet global configuration (`https://ton.org/testnet-global.config.json`) and independently validate the source before provisioning. Do not use the explorer's current head as a substitute for the genesis trust anchor.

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
  <AUTHENTICATED_INIT_BLOCK_SEQNO>,
  decode('<INIT_BLOCK_ROOT_HASH>', 'hex'),
  decode('<INIT_BLOCK_FILE_HASH>', 'hex')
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