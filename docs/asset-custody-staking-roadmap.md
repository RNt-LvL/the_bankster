## Asset custody and staking roadmap

The asset schema introduced in migrations 0011 and 0012 is groundwork only. It is not a custody service and does not authorize the company to receive or safeguard customer assets.

### Current boundaries

- Connected TON wallets remain user-controlled. THE BANKSTER does not receive wallet seed phrases or private keys.
- The new tables are tenant-scoped and read-only for the application runtime. There are no customer-facing deposit-credit, withdrawal, custody-key, or staking-write endpoints.
- A blockchain transfer observed at a public address is a detected deposit, not a credited customer balance.
- Ledger amounts use integer atomic units. Migration 0012 enforces deferred double-entry balancing per asset/network in PostgreSQL and makes posted ledger rows immutable; corrections must be represented by reversal entries. Future posting APIs must also enforce server-generated idempotency keys.
- Staking positions are accounting records only. No validator, staking contract, yield promise, lock, or reward distribution is activated.

### Future implementation gates

1. Decide and document the legal operating model and jurisdictions before accepting or controlling customer assets.
2. Complete threat modelling and independent review of key generation, signing, recovery, access separation, and incident response before any custodial key exists.
3. Add a chain indexer with finality/reorg handling and independently verified token master contracts.
4. Implement immutable ledger posting procedures, reconciliation, withdrawal approvals, limits, and audit trails.
5. Add staking only after selecting the protocol, understanding slashing/unbonding risks, and validating the full accounting/reconciliation path.

Never store seed phrases or raw private keys in PostgreSQL, application environment variables, logs, or support tooling.


### Testnet observer implemented in draft PR #36

- `GET /api/ton/testnet-deposits?address=<wallet>` queries TON Center testnet and returns up to 20 recent inbound native TON messages whose destination matches the requested wallet.
- The parser validates the address, transaction hash, positive integer nanoTON amount, and exact destination match.
- The response labels itself `observationOnly: true` and `ledgerCredited: false`. Nothing is persisted and no customer balance is created.
- This is a bounded read-only integration probe, not a production chain indexer. It has no durable cursor, webhook, reorg/finality policy, USDT jetton support, or automatic ledger posting.
