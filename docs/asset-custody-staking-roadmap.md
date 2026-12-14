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


### Testnet observation persistence implemented in draft PR #36

- `GET /api/ton/testnet-deposits?address=<wallet>` remains a read-only public testnet lookup.
- Authenticated `GET /api/ton/testnet-observations?organizationId=<id>` reads the saved event history under tenant RLS, optionally filtered by normalized address and capped at 100 rows.
- Authenticated `POST /api/ton/testnet-deposits` requires a valid Telegram session, an active server-side session record, same-origin request validation, and owner/admin/accountant membership before it queries and stores events. Each organization can watch at most 50 addresses.
- Migration `0013_persist_ton_testnet_observations.sql` adds tenant-scoped watch-address and observation tables. A fixed-purpose SECURITY DEFINER function is the only runtime write path; the runtime role receives SELECT and EXECUTE, not direct INSERT/UPDATE/DELETE on these tables.
- The database function verifies transaction-local tenant context, validates each event again, stores immutable observation facts, and ignores duplicate network/transaction hashes. CI exercises tenant mismatch rejection, RLS visibility, idempotency, and denial of direct runtime writes.
- Responses remain `observationOnly: true` and `ledgerCredited: false`. The testnet poller now persists per-address pagination cursors and a backfill-complete marker, and records append-only provider recheck outcomes. Provider results remain unverified and do not establish consensus finality. No USDT jetton support, reorg-safe indexer, automatic ledger posting, or customer balance creation exists.
