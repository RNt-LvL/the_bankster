# Custody and staking readiness

Status: architecture and safety requirements only. The current product does not custody customer assets or execute staking.

## Important distinction

A database ledger is not custody. Recording an address, a transaction observation, or a planned staking position does not mean THE BANKSTER controls funds. Custody begins when the platform, its operators, or a contract it controls can hold, move, freeze, or redirect customer assets.

A smart contract or validator pool does not remove custody, security, legal, or operational obligations. Never describe a testnet observer as a bank, deposit account, safeguarded balance, or live staking product.

## Zero-budget development mode

Until the project has the required capital, infrastructure, legal authority, and independent security review:

- Keep all chain integration on TON testnet.
- Let users connect and approve transactions in their own TON Connect wallets; never request or store seed phrases/private keys.
- Use clearly labelled testnet-only simulated staking scenarios. Do not display simulated principal/rewards as customer funds or withdrawable balances.
- Keep provider observations `unverified`; do not credit the ledger.
- Do not accept mainnet deposits into an address controlled by the project.
- Do not advertise yield, guaranteed returns, or a live staking service.
- Keep the ledger schema as accounting groundwork only; no posting path from chain observations exists.

## Future staking models

### User-controlled, non-custodial delegation

The user retains control of the wallet and signs any delegation or staking transaction in their wallet. THE BANKSTER may display public position data and verified network events, but cannot move the user's stake or claim to hold it. This is the lowest-custody product direction, but still requires careful contract/protocol integration, disclosures, and security testing.

### Operator-run nominator pool

TON documentation describes a nominator pool as infrastructure that accepts funds from multiple stakers and runs a validator with their stake. This is not a free database feature: it requires validator/nominator infrastructure, operator key security, monitoring, election/round handling, reward accounting, incident response, and enough capital and operational capacity. See [TON node roles](https://docs.ton.org/nodes/overview).

### Custodial platform balances

If THE BANKSTER receives and controls customer funds, it becomes a custodial financial service. A self-operated model requires jurisdiction-specific legal analysis and authorisation, capital, safeguarding arrangements, KYC/AML and sanctions controls, transaction monitoring, reconciliations, complaints handling, operational resilience, key management, penetration testing, independent audits, and ongoing compliance. A software prototype cannot substitute for these prerequisites.

## Required gates before any mainnet staking

1. Decide and document the legal operating model and jurisdictions.
2. Obtain the required authorisation and capital for that model before accepting customer funds.
3. Complete threat modelling and independent review of wallet/contract/validator operations.
4. Establish key ceremonies, separation of duties, recovery, rotation, withdrawal controls, and incident response.
5. Define slashing, validator downtime, unbonding, rewards, fees, tax, and customer-loss allocation.
6. Verify deposits and withdrawals cryptographically, reconcile chain state against the immutable ledger, and test reversals and replay protection.
7. Run a public testnet soak with alerts, backups, disaster recovery, and audited operational procedures.
8. Obtain explicit product/security approval before enabling any mainnet feature.

## Current implementation

PR #36 adds tenant-scoped asset-account, immutable balanced-ledger, observation, receive-address, and staking-position schema groundwork. It intentionally does not create wallet keys, custody funds, post deposits, withdraw assets, run validators, or calculate/credit staking rewards. The schema must not be interpreted as a live custody or staking capability.
