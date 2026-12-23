# Neon Data API compatibility assessment

Date: 2026-12-23
Branch: `migration/telegram-serverless`

## Finding

Neon Data API is a possible HTTPS access path from Telegram Serverless, but it is **not a drop-in replacement** for the current `postgres` driver.

The existing Bankster tenant policies in `db/migrations/0007_enable_tenant_rls.sql` scope rows using the transaction-local PostgreSQL setting:

```sql
current_setting('app.current_organization_id', true)
```

The current backend bootstraps the Telegram identity, chooses/verifies an organization, sets this transaction-local context, and performs protected operations inside PostgreSQL transactions. The Data API instead authorizes each HTTP request using a signed JWT and its `role` / `sub` claims; it does not automatically reproduce the existing transaction-local setting or the current multi-statement transaction boundary.

## Potential future design (not implemented)

1. Telegram Serverless endpoint receives only the platform-verified `ctx.initData.user`.
2. Serverless endpoint verifies membership and active organization using a narrowly scoped database function.
3. Endpoint mints a short-lived JWT for Neon Data API with a fixed, least-privilege PostgreSQL role and a verified subject/organization claim.
4. Data API validates the JWT against a configured JWKS and PostgreSQL RLS policies enforce the claims.
5. Multi-step mutations that must be atomic are implemented as reviewed PostgreSQL functions/RPCs, not a sequence of unrelated REST calls.

This requires proving key storage/signing in Telegram Serverless, Neon custom JWT/JWKS configuration, claim mapping, role grants, RLS behavior, expiry/revocation behavior, and atomic RPC semantics.

## Hard safety gates

- Do not expose a Neon owner, migrator, BYPASSRLS, or service credential to the Mini App.
- Do not use the Telegram user's ID supplied in request JSON; use only `ctx.initData.user.id`.
- Do not replace `app.current_organization_id` policies with permissive policies.
- Do not expose the Data API until every exposed table has reviewed grants and RLS.
- Do not move B2B writes until cross-tenant negative tests and transaction/rollback tests pass.
- Do not change the production Neon branch or enable Data API on it as part of this assessment.

## Evidence inspected

- `db/migrations/0007_enable_tenant_rls.sql`: tenant policies read `app.current_organization_id`.
- `db/migrations/0006_rls_bootstrap_functions.sql`: fixed-purpose SECURITY DEFINER bootstrap functions and distinct NOLOGIN runtime/definer roles.
- Official Neon Data API docs describe JWT role/sub claims and RLS authorization; they do not imply compatibility with this application's transaction-local tenant context.

## Status

Assessment only. No Neon configuration, schema, role, grant, secret, or database was changed.
