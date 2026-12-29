# Next.js API route migration inventory

Branch: `migration/telegram-serverless`
Reviewed against the current `app/api/**/route.ts` tree on 2026-12-23.

This is a routing and risk inventory, not an authorization to expose or deploy these operations.

| Existing route | Methods | Migration disposition |
|---|---|---|
| `/api/auth/telegram` | POST | Replace cookie/session issuance with Telegram Serverless verified identity. Do not accept browser-supplied user IDs or reimplement Telegram init-data verification in the client. |
| `/api/auth/session` | GET | Retire from the Mini App flow after all consumers use verified Serverless calls. |
| `/api/auth/logout` | POST | Revisit only if the product needs app-level revocation; Telegram platform identity itself is not a Bankster session cookie. |
| `/api/b2b/audit` | GET | Read-only candidate, but only after org membership, tenant scoping, pagination and audit visibility are proven on the new backend. |
| `/api/b2b/organizations` | GET | Read-only candidate; requires verified user-to-organization membership resolution. |
| `/api/b2b/customers` | GET, POST, PATCH, DELETE | Mixed read/write. Split by operation; writes require atomicity, authorization and cross-tenant tests. |
| `/api/b2b/invitations` | GET, POST, DELETE | Mixed read/write with token generation/consumption and membership changes. Keep out of the first porting wave. |
| `/api/b2b/invitations/accept` | POST | Security-sensitive token acceptance and membership mutation. Port only after replay, expiry, authorization and atomicity tests. |
| `/api/b2b/invoices` | GET, POST, PATCH | Mixed read/write. Split and test transaction boundaries before moving. |
| `/api/b2b/members` | GET, PATCH, DELETE | Mixed read/write with role and membership effects. High-risk. |
| `/api/b2b/ownership/transfer` | POST | High-risk ownership mutation. Last migration wave, with explicit approval and dedicated tests. |
| `/api/b2b/workspace` | GET, POST | Mixed read/write and active workspace context. Do not port until tenant context is securely represented in the Neon integration. |
| `/api/health/config` | GET | Operational endpoint; do not expose in the public Mini App unless reduced to non-sensitive public status. |
| `/api/health/database` | GET | Operational database probe; keep private to monitoring/operations. |
| `/api/health/telegram` | GET | Operational Telegram probe; keep private or replace with a minimal public availability signal. |
| `/api/ton/account` | GET | Read-only provider integration candidate. Preserve address normalization, rate limiting, deduplication and provider limits. |
| `/api/ton/testnet-deposits` | GET, POST | Mixed read/request flow. Separate read from request registration; never let a client request itself credit funds. |
| `/api/ton/testnet-observations` | GET | Read-only candidate, but currently tied to cookie auth and B2B repository access. Rebuild authorization around verified identity and org membership. |
| `/api/ton/testnet-observations/check` | POST | Sensitive proof/observation workflow. Preserve independent transaction verification and replay protection; do not move crediting or settlement into a client-trusted path. |

## Migration disposition summary

All 19 legacy API route entries are accounted for. Fourteen user-facing routes have corresponding Telegram Serverless endpoint modules: Telegram profile/auth identity, nine B2B operations, and four TON read/observation operations. `/api/auth/session` and `/api/auth/logout` are intentionally retired because the Mini App uses Telegram Serverless verified identity rather than Bankster cookie sessions. The three `/api/health/*` routes remain private operational probes and are not exposed as public Mini App endpoints. This is a deliberate security disposition, not an untracked omission.

## Recommended porting order

1. **Identity/profile:** keep the existing `getTelegramProfile` endpoint as the first verified-identity vertical slice.
2. **Public-safe reads:** only after reviewing response fields for secrets and personal data; health probes remain operational.
3. **TON read-only:** account and observation reads, retaining provider throttles and server-side authorization.
4. **B2B read-only:** organizations and audit, after the Neon JWT/RLS design has passed tenant-isolation tests.
5. **B2B writes and invitations:** each operation separately, using reviewed database RPCs where multi-statement atomicity is required.
6. **TON proof workflows and ownership transfer:** last, with independent verification and explicit operational approval.

## Non-negotiable migration gates

- The current Neon policies use transaction-local `app.current_organization_id`; a generic Data API call does not automatically reproduce that transaction context.
- Never put a Neon admin/database credential in Mini App JavaScript.
- Never trust `initDataUnsafe` or a user ID supplied in endpoint input as proof of identity.
- Do not expose a route merely because its HTTP method is GET; tenant authorization and data minimization still apply.
- No `tgcloud push`, `tgcloud migrate`, Neon mutation, Render change, BotFather change or production cutover is included in this inventory.
