# Telegram Serverless migration assessment

Date: 2026-12-23
Repository baseline: `main` at `1df9d87bc168fe9ecff02501e39cbd9a5cbeb39b`
Migration branch: `migration/telegram-serverless`

## Status

Assessment only. This branch is intentionally separate from `main`. No Telegram deployment, database migration, production mutation, Render change, bot webhook change, or financial operation has been performed.

## Executive decision

A direct upload of the existing application to Telegram Serverless is not possible without an application migration. The current application is a Next.js 16 app with 19 Node.js route handlers, a PostgreSQL driver, server-side session cookies, and a separate Go TON proof-verifier service. Telegram Serverless runs JavaScript modules in a restricted V8 runtime; its runtime does not provide arbitrary npm dependencies or a filesystem. Its Mini App hosting serves a static frontend build, while backend functionality must be implemented as Serverless endpoints/handlers/tasks.

Recommended target architecture:

- Telegram Serverless: static Mini App frontend, Telegram-native endpoint handlers, bot update handlers, and scheduled/background tasks where appropriate.
- Neon PostgreSQL: retain as the authoritative relational database initially. Do not copy financial, tenant, ledger, proof, or checkpoint data into Serverless SQLite as part of the first migration.
- TON proof verifier: retain as a separately deployed Go service until a separately reviewed and tested replacement/bridge exists. Do not silently downgrade proof verification.
- Render: keep current preview as rollback/reference until the replacement has passed acceptance tests. No Render changes in this assessment.

## Repository inventory

Baseline facts from `main`:

- Next.js `16.5.0`, React `19.3.1`, TypeScript `7.0.2`.
- Runtime dependencies include `postgres` and `@tonconnect/ui-react`.
- `next.config.ts` currently does not enable static export.
- 19 route handlers under `app/api`.
- 29 Go source files under `services/ton-proof-verifier`.
- PostgreSQL migrations and tests implement tenant RLS, roles, audit trail, ledger groundwork, verified-proof guards, and TON checkpoint controls.
- Telegram authentication currently verifies Mini App initData using the bot token, persists replay protection/session state in PostgreSQL, and issues a signed HttpOnly session cookie.
- B2B routes depend on server-side session resolution, authorization checks, and PostgreSQL transactions.
- TON Connect remains client-side and should continue to require explicit wallet-side approval for transfers.

## Route migration inventory

| Existing route | Proposed Serverless responsibility | Notes |
|---|---|---|
| `POST /api/auth/telegram` | Replace with platform-verified `ctx.initData.user` flow | Preserve user mapping, replay/session semantics as needed; do not trust client-supplied user IDs. |
| `GET /api/auth/session` | Endpoint returning minimal authenticated profile | Serverless supplies verified Mini App identity per call; avoid recreating bearer/session tokens unnecessarily. |
| `POST /api/auth/logout` | Likely remove or make client-only | Platform identity is per invocation; inspect existing semantics before deleting. |
| `/api/b2b/audit` | Serverless endpoint | Preserve organization membership, role authorization, tenant scope, and privacy-safe output. |
| `/api/b2b/customers` | Serverless endpoint | Preserve transaction boundaries and tenant RLS. |
| `/api/b2b/invitations` | Serverless endpoint | Preserve one-time invitation semantics and role restrictions. |
| `/api/b2b/invitations/accept` | Serverless endpoint | Bind acceptance to verified Telegram identity. |
| `/api/b2b/invoices` | Serverless endpoint | Preserve draft-only semantics and atomic writes. |
| `/api/b2b/members` | Serverless endpoint | Preserve owner/admin authorization and membership invariants. |
| `/api/b2b/organizations` | Serverless endpoint | Resolve only organizations belonging to verified user. |
| `/api/b2b/ownership/transfer` | Serverless endpoint | Preserve fixed-purpose database function and strict authorization. |
| `/api/b2b/workspace` | Serverless endpoint | Preserve tenant context and role filtering. |
| `/api/health/config` | Replace with deployment checks / remove from public app | Never expose secrets or configuration values. |
| `/api/health/database` | Internal operational check only | Avoid exposing database diagnostics publicly. |
| `/api/health/telegram` | Internal operational check only | No token or upstream response leakage. |
| `/api/ton/account` | Serverless endpoint or public provider read | Preserve bounded outbound requests, rate limits, validation, and response sanitization. |
| `/api/ton/testnet-deposits` | Serverless endpoint or retain behind verifier API | Must remain observation-only until proof and credit gates are met. |
| `/api/ton/testnet-observations` | Serverless endpoint or retain behind verifier API | Preserve append-only observations and tenant scoping. |
| `/api/ton/testnet-observations/check` | Prefer retain behind verifier service initially | Must not bypass proof verification or checkpoint validation. |

## Main technical blockers

1. **Frontend packaging.** Next.js currently has server routes and no static-export configuration. Confirm all client components and asset paths, then extract/build a static Mini App frontend (likely with a Vite-based shell or a carefully validated Next static export). Do not point Telegram static hosting at a Next server build.
2. **Database connectivity.** The current app uses the `postgres` npm package and PostgreSQL connection strings. Those cannot be imported into the Serverless runtime. Before implementation, prove a supported HTTPS path to Neon (for example, an enabled and properly secured Neon Data API) or retain a narrowly scoped HTTPS database bridge. Do not embed an owner/admin connection string or privileged database key in frontend code or an untrusted runtime.
3. **RLS context.** Existing tenant isolation relies on PostgreSQL transaction-local organization context and restricted roles. Any HTTP database access layer must preserve transaction boundaries, role grants, RLS context, and parameterization. If this cannot be demonstrated, do not move write routes.
4. **Authentication.** Serverless endpoints receive platform-verified Mini App initData context. Rework the frontend to call `Telegram.WebApp.Serverless.call`; do not accept user identity from request JSON. Review replay protection and authorization semantics before removing current cookies/session tables.
5. **Go verifier.** Serverless does not run Go binaries. Keep the Go verifier outside this runtime until a replacement is formally verified.
6. **Static hosting and frame policy.** Telegram Mini Apps run in an iframe. Revisit existing `X-Frame-Options: DENY` before static hosting; configure only the platform-appropriate headers. Do not blindly carry over headers that block Telegram's Mini App frame.
7. **Bot ownership and CLI.** The Serverless CLI token is separate from the Telegram Bot API token. It must remain a secret (CI variable `TGCLOUD_TOKEN` or local CLI credential). Never put it in source, logs, artifacts, or chat.

## Safe implementation sequence

1. Complete route-by-route dependency and authorization review.
2. Build a static frontend proof-of-concept on this branch, without changing production.
3. Add a Serverless endpoint skeleton and tests using mocked platform context.
4. Prove a least-privilege HTTPS integration to Neon; otherwise retain the current backend bridge.
5. Port read-only endpoints first; verify identity, RLS, rate limits, and error handling.
6. Port B2B writes only after transactional/RLS integration tests pass.
7. Integrate TON read-only observations without granting any path to mark observations verified or credit deposits.
8. Keep Go verifier and checkpoint controls intact.
9. Add a manual, explicit deployment workflow only after local/CI validation. A deployment/push and database migration are separate approval gates.
10. Cut over the Mini App URL only after end-to-end acceptance and rollback verification.

## Acceptance gates

- Static build is reproducible and contains no server-only secrets.
- All Serverless endpoints use platform-verified Telegram identity.
- Cross-tenant tests prove no data leakage for every B2B route.
- PostgreSQL operations retain transaction boundaries, least privilege, and RLS.
- No endpoint can write verified proof records or credit a deposit without the existing proof guard.
- TON verifier behavior and checkpoint fail-closed behavior are unchanged.
- Rate limits, timeouts, input size limits, and error sanitization are tested.
- Telegram Mini App iframe loads with correct security headers.
- Existing Render preview remains available for rollback until cutover is approved.

## Explicit non-actions

This assessment does not deploy to Telegram Serverless, run `tgcloud push`, run `tgcloud migrate`, change BotFather settings/webhooks, change Neon schemas/data, modify Render, merge any pull request, or enable deposits/financial activity.
