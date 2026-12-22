# Telegram Serverless storage feasibility decision

Date: 2026-12-23
Branch: `migration/telegram-serverless`

## Decision

Do not move Bankster's B2B or deposit/ledger writes onto the built-in Telegram Serverless SQLite database as a direct replacement for PostgreSQL. Do not expose those routes until a storage design preserves the current invariants.

The Serverless SQLite store is viable for isolated bot-owned state and cacheable/read-only data. It is not currently a safe drop-in data plane for this application's relational business data.

## Verified platform constraints

The official Telegram Serverless SDK documentation states:

- The database is SQLite-backed and belongs to the bot.
- Foreign keys are deliberately unavailable; the runtime runs with `PRAGMA foreign_keys` off and the schema DSL rejects foreign-key declarations.
- The documented database API exposes individual query operations and single-statement raw SQL methods (`db.run`, `db.get`, `db.all`, `db.values`). The SDK reference does not document a transaction API or multi-statement transaction boundary.
- A batch insert is one SQL statement, not a transaction spanning multiple statements.
- Background tasks run at most once and have no automatic retry; retry logic must be explicit and idempotent.
- Serverless endpoints receive platform-verified `ctx.initData.user`.

Sources: Telegram Serverless official documentation, sections Endpoints, The database, Background tasks, SDK:
https://core.telegram.org/bots/serverless/

## Existing Bankster invariants that must be preserved

The isolated Neon test branch schema was inspected read-only on 2026-12-23. The current B2B data model includes:

- `app_users` with unique `auth_subject`;
- `organizations` and `organization_memberships` with owner/member relationships and role check (`owner`, `admin`, `accountant`, `viewer`);
- `business_customers` with organization-scoped unique email and creator identity;
- `business_invoices` with a composite customer/organization relationship, amount/currency/status checks and creator identity;
- `organization_audit_events`;
- `organization_invitations` with unique token hash, expiry and membership-bound creator/acceptor relationships.

The same branch also contains TON observation, proof, deposit, account and ledger tables. In particular, credited deposits require both a ledger transaction and an independently verified proof, and transaction/message uniqueness prevents duplicate processing.

These are not merely display relationships. They enforce tenant isolation, ownership, replay resistance, accounting integrity and deposit-crediting invariants.

## Why a naive SQLite port is rejected

Without foreign keys, every relationship would have to be reimplemented and race-proofed in application code. Without a documented multi-statement transaction API, a workflow that writes a business row plus an audit row, consumes an invitation plus creates membership, transfers ownership, or credits a deposit plus writes ledger entries cannot safely be split across independent statements.

A sequence of successful writes followed by a failed write could leave partial business state. A client-side retry could then duplicate or corrupt it. This is not an acceptable migration trade-off.

## Viable implementation paths

### Path A — keep PostgreSQL as the authoritative B2B data plane

Use a server-side Neon integration with:
- verified Telegram identity as the only source of the user subject;
- short-lived, least-privilege JWTs signed only in a server-side secret boundary;
- Neon Data API JWT/JWKS validation and claim-based RLS, or a separately hosted transaction-capable adapter;
- fixed-purpose SQL functions for operations that must be atomic;
- test-branch proofs for cross-tenant denial, replay, expiry, concurrency and rollback.

This path is blocked until Telegram Serverless has a documented and approved way to provision/read application signing secrets at runtime, and Neon claim/JWKS configuration is reviewed. Do not embed a private key in source code or use the CLI access token as an application secret.

### Path B — move the complete relational data plane

Use a database/runtime that supports foreign keys and transactions, or wait until Telegram Serverless documents those guarantees. Perform a reviewed, repeatable export/import with row counts, checksums, identity mapping, cutover and rollback. Do not run a production export or schema migration as part of this code-only stage.

## Stage 2 implementation rule

Until one path passes its acceptance tests, implement only safe identity/profile and read-only provider functionality. Keep B2B, invitation, workspace, ownership, observation persistence, ledger and deposit-crediting endpoints fail-closed. A placeholder endpoint is not a port.

## Non-actions

- No production Neon data was read or changed as part of this assessment.
- No Neon schema, role, grant, policy, key or Data API configuration was changed.
- No Telegram Serverless schema migration was run.
- No B2B or payment/deposit write path was deployed.
- No Render, BotFather, production Mini App or PR merge was performed.
