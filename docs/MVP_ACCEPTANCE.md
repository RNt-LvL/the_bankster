# Bankster — Telegram Serverless MVP acceptance

## Supported scope

- Open **Open BANKSTER** in [@bankster_cardbot](https://t.me/bankster_cardbot). The
  chat menu uses [the Render frontend](https://bankster-cdn.onrender.com/)
  without parameters, while the endpoints run on Telegram Serverless.
- Personal: connect a TON mainnet wallet to read balances; TON and USDT requests
  send funds directly to that wallet. The payer approves in their wallet.
  The optional request comment lets the recipient look for an exact TON/USDT
  receipt from Bankster in read-only mode. Save the comment with the request to
  repeat the lookup later; Bankster does not store personal request details.
  Bankster never receives private keys, holds funds, or debits a payer. Personal
  TON transfers require a fresh balance, a fee reserve and confirmation in the
  connected wallet; an ambiguous wallet response is not a confirmation.
- Business: manage an organization and its customers, draft invoices, members
  and audit log subject to the backend’s role checks. Neon remains authoritative.
  Personal mode does not request or create a business workspace. Business first
  reads the organization list; users without an organization can create one
  explicitly, or open Team to accept an invitation. After uncertain creation,
  refresh the organization list rather than triggering creation again.
- On a draft, the owner can confirm the connected organization wallet, share
  a TON or USDT request, and look for the matching incoming transfer by its
  comment. The shared message and copyable details include the exact amount,
  network, destination and public comment so customers can use a compatible
  wallet manually if the Tonkeeper link is unavailable. The check is on demand, uses public TON API, ignores pending or
  unsuccessful events, and examines at most 20 events per request. Earlier pages can be requested one at a time when the provider supplies a valid backwards cursor. A match
  is provider evidence, not a balance credit, paid status, or finality proof.
  Keep the comment intact and check the wallet for unmatched or ambiguous
  transfers. A shared Tonkeeper link is not revoked when a draft is voided.
- No card, fiat, custody, accounting ledger credits or paid dependencies are
  required for the above. Wallet transactions may incur a network fee.

## Checks and boundaries

- `npm test` and `npm run build --prefix miniapp-vite` cover the automated checks
  and production bundle. The deploy workflow validates the hosted shell and API,
  SQLite schema and triggers, isolated data import, and the isolated Neon API.
- The optional UI smoke test (below) uses synthetic Telegram API responses and wallet callbacks and
  blocks external traffic. On both hostnames at 320, 390 and 1440 px it verifies
  wallet restoration before Telegram login, balance loading once verified,
  exact unrounded balances, wallet filters, personal TON/USDT share links, and
  the exact TON transfer request to a simulated wallet that rejects it. It then checks that a draft selects
  the exact customer even if names coincide, shares the exact USDT amount and
  comment, and reports a simulated receipt without changing the draft status.
  It is not approval to move money or proof of a real Telegram session.
- Live acceptance uses a genuine Telegram owner session. Open Business and
  verify read access; use **Business → Overview → Compare with Telegram** for
  a read-only comparison. Do not copy Telegram session data or customer records
  into chat or logs. No real transfer is needed for routine release checks.
- A completed SQLite import marker or matching counts are not permission to
  switch storage. The existing switch and rollback functions do not replay writes
  between stores. Keep Neon in place unless a current content comparison, a write
  freeze and a rollback drill establish that changes cannot be lost.

## Optional local browser smoke test

With dependencies installed and Node 22+, build the Vite app first. Install
Playwright separately (not a production dependency) and Chromium; then run the
fixture test with that module on the search path:

```sh
npm run build --prefix miniapp-vite
fixture_deps=$(mktemp -d)
npm --prefix "$fixture_deps" install --no-audit --no-fund playwright@1.58.2
"$fixture_deps/node_modules/.bin/playwright" install chromium --only-shell
NODE_PATH="$fixture_deps/node_modules" node tests/browser/b2b-invoice-smoke.cjs
```

## Regional availability and relay (TG-07)

- The direct host remains `https://app8830868593.tgcloud.ai/`. On networks
  where that hostname does not load, `https://bankster-cdn.onrender.com/` is
  the alternate frontend, without navigation to the direct host. Its wallet
  manifest uses its own public origin.
- The alternate frontend sends TMA-authorized requests to the dedicated Neon
  `banksterrelay` function (`neon-functions/bankster-relay/index.mjs`), which
  forwards only the explicit endpoint allowlist to Telegram Serverless. It has
  no database connection or secrets, and never authorizes a user itself. The
  actual Telegram service validates the launch data; the existing B2B service
  continues enforcing role and tenant bounds. No failed write is replayed.
- Deploy the relay function ZIP (with `index.mjs` at the root) to the existing
  production Neon branch before publishing a client that references it. No
  upgrade or paid plan is needed; Neon Free limits still apply. The frontend
  has no arbitrary origin/relay configuration. An unrecognized origin is not
  entitled to forward signed launch data to the relay.
- Test CORS from the alternate origin, unsigned and invalid TMA (401), and
  reject an unexpected origin or endpoint. Run the isolated browser fixture
  at both origins. These checks do not prove a real owner session. Validate
  both signed Telegram launch and wallet operation on the owner's affected
  networks before calling this regional fallback accepted.

### TG-08 transport update

The Render origin uses a CORS-safelisted `text/plain` POST with an opaque TMA
credential and input in the body, without a cache-busting query or custom
authorization header. Relay deployment 2 supports this and the previous
header-based transport. It rejects ambiguous credentials and forwards only the
validated request shape to Telegram; authorization and endpoint permissions
are unchanged. Never log the body or credentials. Verify the browser does not
need an OPTIONS request and that fake launch data is rejected by Telegram.
The menu URL stays `https://bankster-cdn.onrender.com/` without query parameters.

### TG-09 direct Telegram fallback

On Render, a network failure, timeout, or 5xx during the read-only profile
check can trigger a direct Telegram transport in an isolated frame. The frame
is fixed to this project's `tgcloud.ai` origin and accepts messages only from
the Render frontend. A handshake checks exact origin and frame before any
credentials are sent. There are no wildcard recipients, credential-bearing
URLs, ambient cookies, or storage. The direct Telegram endpoint verifies the
same original launch credential; a successful profile pins the transport for
this launch. A rejected login or a failed write is never replayed.

This path helps only where the Telegram hostname itself is reachable. If both
API hosts are inaccessible, the Render page can still load but cannot log in.
The browser fixtures can force Neon to be unreachable, and then check the
profile, personal wallet, and B2B on the Telegram frame path without production
data. Set `BANKSTER_WEBKIT=1` to exercise the same cases in Playwright WebKit.
Use `BANKSTER_SMOKE_MODE=direct|relay|frame` or `BANKSTER_SMOKE_WIDTH=320|390|1440` to run a subset.

### TG-10 additional Render ingress — pre-deployment acceptance

The API at `https://the-bankster-preview.onrender.com/api/bankster-relay/`
is an additional path for the existing Render frontend, not a new Mini App or
source of truth. Deploy [PR #61](https://github.com/RNt-LvL/the_bankster/pull/61)
first. Before activation, confirm:

- OPTIONS returns 204 with the exact app origin.
- GET `getTelegramProfile`, without any credentials, returns the gateway's JSON
  readiness marker (not a loading page). This checks the handler, not Telegram.
- A `text/plain` POST with an invalid TMA credential returns JSON 401 from Telegram.
- A foreign Origin receives 403 without CORS.

Check GET and OPTIONS in the affected networks. Run the synthetic POST from
an affected browser; a probe that only supports GET/HEAD/OPTIONS cannot verify
that request. Include an idle service in the acceptance checks. Do not publish
TG-10 before these checks pass. No database or bot settings change is needed.

On Render, a read-only profile check tries Neon, then the Telegram frame, as
before. When both paths fail due to transport errors, the client can wake the
additional Render gateway with credential-free GET requests up to 65 seconds.
During the wait, Business shows a message that the backup can take about a minute.
Only after the expected readiness response can it submit one profile request.
A real credential rejection stops failover; no writes are replayed. A verified
profile pins the route for the session. `BANKSTER_SMOKE_MODE=gateway` tests the
additional route locally; `frame` tests that a working frame needs no gateway.

The business overview displays the role returned by the server, including for
single-organization accounts. The owner-only comparison never imports data. It
reports an absent completed Telegram replica separately from content drift, a
rejected session, rate limits and service failures. A successful response for
one organization is not permission to switch backend modes.

### Production storage policy

Keep Neon authoritative for business writes. `activateBanksterSQLiteOnly` is
now diagnostic only: even matching counts and a completed import cannot prove
current content parity. It refuses to switch. `rollbackBanksterToNeon` is a
no-op for an existing Neon deployment and refuses to switch from SQLite.
Do not override either gate until both stores are frozen and a tested reverse
reconciliation preserves edits, soft deletions, identities, roles and audit
records. The automated test `tests/storage-rehearsal.test.mjs` verifies the
refusals on a disposable SQLite database with a simulated Neon endpoint.

### Isolated reverse-replay experiment (not a migration)

From the repository root, with Node 22.23.2, run:

```sh
sandbox=$(mktemp -d)
npm install --prefix "$sandbox" --no-audit --no-fund @electric-sql/pglite@0.3.14
node tests/rehearsals/reverse-b2b.mjs "$sandbox/node_modules/@electric-sql/pglite/dist/index.js"
```

This test only uses fresh in-memory SQLite and PGlite databases. It exercises
actual SQLite B2B writes and the PostgreSQL migrations 0001–0010 (including
both 0008 files) and 0022, with tenant policies and the runtime role. The
experiment adds SQLite triggers to the fixture, not to Telegram. Only a
single owner and five events are supported: customer create, edit, soft-delete,
invoice create and void. A soft deletion becomes a PostgreSQL deletion plus an
audit event. It compares the visible customer/invoice fields and audit identities,
including native audit timestamps and metadata, not raw business row equivalence.
The rehearsal runs the 17 application triggers alongside a fixture journal.
It rejects five source mutations and repeat edits or deletes of removed customers.
The test checks a rolled-back source
write, foreign actor and tenant rejection, target drift with equal counts,
partial failure, read-back and retry without duplication.

This does not prove that the hosted SDK supports the triggers, that all writes
are captured, or that a production replay would be safe. There is no durable
cross-store handoff, write freeze, multi-user replay, full audit history or
coverage of changes to identities, access, invitations and assets. It must not
be used to switch production storage.

### Team and audit rehearsal (isolated only)

Using the same disposable installation, run:

```sh
node tests/rehearsals/team-b2b.mjs "$sandbox/node_modules/@electric-sql/pglite/dist/index.js"
```

This test installs the project's 17 B2B triggers in an in-memory SQLite fixture
and uses the PostgreSQL role and invitation migrations 0021–0023 as well as
0001–0010. It tests invitation acceptance, revocation, rejection of reuse,
member authorization, role changes, ownership transfer and removal. The
visible state matches but strict replay rolls back: SQLite has 10 events and
PostgreSQL has 7, with different identities and payloads. In a separate test
mode all 10 original rows are saved in a fixture archive, in sequence, in the
same transaction as the target changes. Interruption, retry, denied deletion
and archive drift are tested. The same test runs on a private PostgreSQL 17
socket via run-local-postgres.sh. It compares actors, subjects and metadata in
seven logical groups: accepting an invitation includes adding the member, and
ownership transfer includes both role changes. It preserves a prior PG event
with microsecond precision, verifies source order and rejects corruption of
both journals, including a one-microsecond PG change. A second connection
changes the organization during replay: the transaction aborts and does not
overwrite that change. Five simulated SQLite interleavings test revoked invites,
removed targets and changed actor permissions. This is a fixed fixture, not a
general journal decoder: new timestamps are replay times, not original times.
This is not a production migration or an audit
history merge. The fixture has no persistent checkpoint, durable write freeze,
full data comparison or production archive. No live cutover is permitted.

### Team replay after process loss (isolated only)

The local PostgreSQL runner creates a separate fixture_restart database and a
file-backed SQLite source. One identity is invited into two organizations. In A,
removal and a new invitation change viewer to accountant; in B the member stays
admin. Each scope has its own receipt containing exact source rows and target
snapshots. The first process exits after inserting B's receipt before commit.
After a stop and restart of PostgreSQL, a new process verifies A, detects the
rollback of B, and applies B once. A third process checks both receipts and
rejects source and target drift independently. The runtime cannot insert a
foreign receipt or delete a receipt. The fixtures are disposable and the
receipt contains sensitive fields, so it is not a deployable migration design.
This does not test a live cutover, a server crash, or loss of both stores.

### Overlapping barriers on disposable PostgreSQL 17 and SQLite

The local runner uses a private socket, a fresh fixture_dual database and a
file-backed SQLite projection. Four processes exercise three interruption
points: after the PostgreSQL barrier, after both barriers and the comparison,
and after reopening only PostgreSQL. The barriers are sequential, not a
cross-database atomic operation. No shared snapshot is accepted until both
are present. The test compares all 18 shared tables, both SQLite controls,
exact PostgreSQL timestamps and the stored fingerprints. It tests blocked
writes, missing triggers and drift hidden by the seconds projection. The two
PostgreSQL authentication tables stay writable and are not copied. The final
write goes only to PostgreSQL; SQLite remains blocked. The local receipt is
not a production recovery protocol. No hosted storage or traffic is involved.

### Two-store write barrier and restart (isolated only)

```sh
node tests/rehearsals/freeze-b2b.mjs "$sandbox/node_modules/@electric-sql/pglite/dist/index.js"
```

This test creates disposable on-disk databases, with two organizations and a
SQLite projection of the seven PostgreSQL B2B tables. Comparison includes every
shared field (timestamps reduced to seconds, decimals kept as text) and rejects
non-null SQLite-only attribution and deletion fields. It detects equal-count
changes in the second organization, extra identities and unmapped fields. A
snapshot taken while only one store is frozen is explicitly unsafe. The test
installs independent triggers in both fixtures, interrupts an uncommitted
trigger removal in a child process, reopens both stores and verifies 49 blocked
statements plus workspace creation and invoice voiding. Neither store changes.

This is not a production freeze. The projection is not a real Telegram export;
there is no distributed transaction, no coverage of asset tables, jobs or
privileged DDL, no live SDK test and no proof of recovery from a host failure.
No configuration is changed. The production cutover guard remains mandatory.

### Schema coverage and auxiliary write barriers (isolated only)

```sh
node tests/rehearsals/schema-coverage.mjs "$sandbox/node_modules/@electric-sql/pglite/dist/index.js"
```

This applies the repository SQL migrations in a disposable PGlite database and
checks column names against the Telegram schema declaration. There are 18
shared tables and 18 extra SQLite columns within those tables. PostgreSQL
sessions and replay records remain separate; SQLite migration markers and
runtime configuration must not be copied as business data. The test blocks
77 statements across 11 asset/checkpoint tables, a testnet watch registration
and six SQLite control writes. The SQLite tables are simplified stand-ins.
This does not validate production schema, types, record contents, live job
coordination, or the availability of the trigger mechanism in Telegram.
The two stores are not switched and no credit is issued.

### Two-organization import and verification (isolated only)

Each source export reads under `REPEATABLE READ READ ONLY`. This supplies
one PostgreSQL snapshot per export, not a common snapshot between databases.

```sh
node tests/rehearsals/import-b2b.mjs "$sandbox/node_modules/@electric-sql/pglite/dist/index.js"
```

This invokes the actual export handler and importer with a disposable PGlite
runtime role, simplified SQLite tables, in-process requests and ephemeral
synthetic launch data. No network or production credentials are used. It checks
foreign-owner rejection, interruption, refusal on changed source data, retry,
exact invoice amount, and read-only detection of drift isolated to one tenant.
A completed marker with an unchanged source digest now requires a fresh row
comparison before returning `alreadyCurrent`. An unrelated local user is outside
the scope of the owner check. Neither response proves global equivalence.

With local PostgreSQL 17 tools on PATH, run `bash tests/rehearsals/run-local-postgres.sh`
from the repository root as an unprivileged user. The script starts a private,
Unix-socket-only cluster, runs the same import suite plus a second-connection
update between export reads, runs the five RLS concurrency tests and removes
its temporary directory. The change must appear only in the next export.

### Full offline content comparison (not a migration)

```sh
node tests/rehearsals/global-parity.mjs "$sandbox/node_modules/@electric-sql/pglite/dist/index.js"
```

This builds disposable populated PostgreSQL fixtures and a synthetic SQLite
projection, not the result of a production import. It tests every shared and
SQLite-only column, missing and duplicate rows, and an unrelated identity.
Timestamps are projected to whole seconds. A separate exact PostgreSQL baseline
catches changes below one second. The derived SQLite-only values in the fixture
are example rules, not a policy for merging real data. Local configuration and
migration markers are compared separately; sessions and replay records are not
copied. Neither the projection nor the source baseline coordinates concurrent
writers or establishes production parity. Keep both cutover guards in place.

The import rehearsal now includes rows in all ten organization-scoped asset
tables, with a balanced synthetic ledger and a 78-digit atomic amount. The
owner check catches a changed observation amount, but ignores a changed
SQLite-only creation timestamp. Checkpoints are global, not imported by the
organization handler. This is not a proof of real deposits or crediting.

Run `bash tests/rehearsals/restore-snapshot.sh` from the repository root as an
unprivileged user with PostgreSQL 17 tools and Node on PATH. The script starts
its own socket-only cluster and restores a synthetic archive into a second
local database. It compares all 20 populated tables, including sessions,
replays and checkpoints, plus owners, effective table grants, row policies and
custom triggers. It rejects a one-microsecond change after the snapshot.
This tests PostgreSQL recovery only, not a SQLite write replay, restoring to a
new cluster without existing roles, or a synchronized production backup.

### In-flight writes (disposable stores only)

Run `node tests/rehearsals/inflight-sqlite.mjs` and, with PostgreSQL 17 tools
on PATH as an unprivileged user, `bash tests/rehearsals/inflight-freeze.sh`.
The SQLite test uses two connections and synthetic tables; it checks lock
contention, rollback and 60 denied writes. PostgreSQL waits for a concurrent
write before installing 18 barriers in one transaction. A lock timeout leaves
no partial barriers. Session and replay data stay separate. These are separate
local drills, not a simultaneous freeze or a live cutover procedure.

The local PostgreSQL runner now exercises reverse replay in a separate
`fixture_reverse` database. A second connection changes a customer after
baseline comparison. The serializable replay must fail with SQLSTATE 40001,
leave the concurrent edit intact and reject a stale retry. The audit comparison
also rejects an altered timestamp (one microsecond) or metadata on retry.
These probes cover the five fixture events, not arbitrary business or asset
writes. They do not replace a durable journal or a coordinated write barrier.
