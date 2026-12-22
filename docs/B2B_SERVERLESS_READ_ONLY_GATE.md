# B2B read-only migration gate

Date: 2026-12-23
Branch: `migration/telegram-serverless`

## Decision

**Do not expose B2B organizations or audit data from Telegram Serverless yet.** The current repository has enough authorization logic to define the contract, but the Telegram Serverless runtime does not currently have a proven, least-privilege database transport that preserves that contract.

This is a deliberate security stop, not a completed B2B port.

## Existing authorization contract

### Organization discovery

- `GET /api/b2b/organizations` obtains the Telegram identity from a server-verified session cookie.
- `PostgresB2BRepository.listUserOrganizations` requires a positive safe-integer Telegram user ID and a real PostgreSQL transaction.
- It calls the fixed-purpose `public.list_telegram_user_organizations($1)` SECURITY DEFINER function.
- That SQL function resolves `auth_subject = 'telegram:' || user_id` and returns only organizations connected by that user's membership rows.
- The function's integer argument is safe only when supplied by trusted server code after identity verification. It must never be exposed as an unauthenticated public RPC parameter.

### Workspace selection

- `GET /api/b2b/workspace` first loads the authenticated user's memberships, then selects the requested organization only if it appears in that list.
- The requested `organizationId` is a selector, not proof of access.
- `POST /api/b2b/workspace` bootstraps a workspace through a transaction and the fixed-purpose `ensure_telegram_workspace` function. This is a write and is out of scope for the first read-only slice.

### Tenant-scoped reads

- The current PostgreSQL repository uses `withPostgresOrganizationContext` / `setPostgresOrganizationContext` to set transaction-local `app.current_organization_id`.
- RLS policies in `0007_enable_tenant_rls.sql` scope organizations, memberships, customers, invoices, audit events and invitations to that setting.
- The service layer separately calls `authorizeOrganizationAction(..., "read", ...)` before listing members, audit events, customers or invoices.
- Audit output is capped at 100 events by default and 1,000 for CSV export. A Serverless endpoint must preserve pagination/limits and the CSV formula-injection defense if CSV export is later ported.

## Why a direct Data API call is not safe yet

1. The existing RLS policies read a transaction-local PostgreSQL setting. A generic Data API request does not automatically establish that setting.
2. The current repository requires real transaction boundaries for membership resolution and tenant-scoped queries.
3. The current SQL SECURITY DEFINER functions accept a Telegram ID as a parameter. They are safe only behind a trusted caller that derives it from Telegram's verified context.
4. No Serverless-to-Neon credential/JWT signing design has been proven in this branch. A Neon owner, migrator, BYPASSRLS or service credential must never be shipped to the Mini App.
5. The Serverless SQLite database is not the existing Neon PostgreSQL database and must not be treated as an interchangeable source of B2B membership data.

## Proposed first safe vertical slice

1. Use only `ctx.initData.user.id` from the Telegram Serverless verified context.
2. Establish a supported server-to-server Neon transport with a fixed least-privilege role. Keep all signing material server-side.
3. Prefer a narrowly scoped PostgreSQL function that derives the Telegram subject from a verified JWT claim, rather than accepting an arbitrary Telegram ID from a public request.
4. Have that function return only the caller's organization membership projection: organization ID, name, role and joined timestamp. Do not return member profiles, invitation tokens, customer data or audit metadata in this first endpoint.
5. For subsequent organization-specific reads, resolve the requested organization against the authenticated membership inside the same trusted database operation. Never trust a client-supplied organization ID by itself.
6. Keep the existing Next.js route available as rollback until the Serverless endpoint has passed security and parity tests.

## Required test matrix before enabling reads

| Case | Expected result |
|---|---|
| Missing or invalid Telegram init data | Reject before database access |
| Client supplies another Telegram user ID | Ignore input; use verified context only |
| User has no membership | Empty list; no organization data |
| User belongs to one organization | Return only that membership |
| User belongs to multiple organizations | Return only those memberships, stable ordering |
| User requests an organization they do not belong to | Not found/denied; no row leakage |
| Two organizations have overlapping business IDs | Each request sees only its own tenant rows |
| Missing tenant claim/context | RLS returns no tenant rows |
| Expired or invalid JWT | Data API rejects the request |
| Read role attempts INSERT/UPDATE/DELETE | Database denies it |
| Database/transport unavailable | Fail closed with service unavailable |
| Oversized audit limit | Clamp to documented maximum |
| Audit CSV cell begins with formula marker | Escape before export |

## Explicitly out of scope

- Applying migrations `0006` or `0007` to any database.
- Enabling Neon Data API or changing JWT/JWKS settings.
- Creating or rotating database roles, grants, secrets or signing keys.
- B2B writes, invitations, workspace bootstrap, ownership transfer or TON deposit settlement.
- Deploying Telegram Serverless or changing Render/BotFather/production traffic.

## Files reviewed

- `app/api/b2b/organizations/route.ts`
- `app/api/b2b/workspace/route.ts`
- `app/api/b2b/audit/route.ts`
- `lib/b2b-api.ts`
- `lib/b2b-data.ts`
- `lib/postgres-b2b-repository.ts`
- `db/migrations/0006_rls_bootstrap_functions.sql`
- `db/migrations/0007_enable_tenant_rls.sql`
- `docs/NEON_DATA_API_COMPATIBILITY.md`

## Status

Contract reviewed; implementation blocked on a proven secure Neon transport and JWT/RLS claim design. No database or infrastructure configuration was changed.
