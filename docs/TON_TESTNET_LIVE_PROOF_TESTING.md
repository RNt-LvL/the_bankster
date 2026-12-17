# Live TON testnet proof integration tests

The Go package contains two layers of proof tests:

1. Deterministic unit tests construct synthetic TON cells and mocked account histories. These test rejection paths and invariants without network access.
2. Live integration tests connect to public TON testnet liteservers and verify an actual current masterchain proof and a real historical inbound transaction against an independently pinned testnet init block.

## Trust anchor used only by the test

The live test pins the exact testnet `validator.init_block` identity from the raw `testnet-global.config.json` at TON's PGP-verified repository commit:

- Commit: https://github.com/ton-blockchain/ton-blockchain.github.io/commit/2e2565db2b57756ac56a0e0dd058e1fc4b6a1204
- Raw config: https://raw.githubusercontent.com/ton-blockchain/ton-blockchain.github.io/2e2565db2b57756ac56a0e0dd058e1fc4b6a1204/testnet-global.config.json
- The block identity in the source is workchain `-1`, shard `-9223372036854775808`, seqno `58834988`, with root/file hashes pinned in the test source.

This is a test fixture for live proof verification. It is not a Bankster operator approval and is not loaded into either Neon branch.

## Real deposit transaction fixture

The default destination is the testnet address example published in the official TON docs deep-links guide:

https://github.com/ton-blockchain/docs/blob/main/content/onboarding/wallet-apps/deep-links.mdx

The live test fetches the latest account state and transaction page with proof checking enabled, discovers an actual inbound internal transfer from that page, then asks the verifier to independently confirm the exact transaction from the proved account-history anchor. The explorer example supplies only a public address; it is not used as transaction proof.

To use another active testnet address, set `TON_TESTNET_LIVE_DESTINATION`. To test a specific transaction instead of discovering one, set both `TON_TESTNET_LIVE_TX_HASH` and `TON_TESTNET_LIVE_TX_LT`; optionally set `TON_TESTNET_LIVE_MIN_NANO` (defaults to 1).

## Run locally

```sh
cd services/ton-proof-verifier
BANKSTER_TON_TESTNET_LIVE_PROOF=1 go test -count=1 -run '^TestLiveTONTestnet' -v .
```

The CI job `ton-testnet-live-proof` runs the combined live test on every PR/push. Proof RPCs use bounded per-attempt timeouts and retry across liteservers; the overall test has a bounded timeout and no API key or database credentials.

## Reorg and duplicate protection

- The deterministic reorg regression test simulates a candidate that was seen on a fork but is absent from the account history anchored at the current authenticated masterchain state; the verifier must return `ErrProvedDepositNotFound`.
- Database integration tests prove that duplicate observations are inserted once, with a second identical write returning zero inserted rows.
- Deposit credit remains impossible through the application runtime: verified-proof writes and ledger writes are denied, and deferred database constraints require an exact matching proof before any credited status.

## Safety boundary

These tests never connect to Neon, never write a checkpoint, never create a verified-proof record, and never post a ledger entry. They validate proof verification only. The two independent Bankster reviewer signatures and deployment-pinned reviewer keys remain a separate mandatory operational gate before the checkpoint monitor can start.

## Recorded live CI proof result

Run [#49958514296](https://github.com/RNt-LvL/the_bankster/actions/runs/49958514296) passed on 2026-12-17:
- Authenticated testnet masterchain head seqno: `104769080`.
- Inbound transaction hash: `154af7f701e6ac20b12b84a40c723b57824cb6ea07014de059738af7754d924a`.
- Transaction logical time: `116739557000002`.
- Verified inbound amount: `2700000000` nanotons (2.7 TON).

This is a proof-verification result only. The test did not write a Bankster observation, verified-proof row, checkpoint, or ledger entry and did not credit the deposit.
