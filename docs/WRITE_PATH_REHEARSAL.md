# Write-path inventory, release d9db40c (offline only)

* `tgcloud/lib/bankster-api-core.js`: the 14 mutation route/method pairs
  go to Neon with no fallback when the upstream returns 503. Legacy import
  is a no-op; verifyOnly compares data separately. SQLite writes require
  explicit sqlite_only. Activation is blocked by the reconciliation guard.
* `neon-functions/bankster-api/index.mjs`: workspace, team and invitation
  functions and direct customer, invoice, role and audit changes are in scope.
  Testnet sync and checks involve provider calls outside of the write
  transaction. The 18 business-table barriers must cover stored functions
  too; a route-level switch does not drain in-flight requests.
* `tgcloud.jsonc`: the two five-minute schedules are quote refresh (cache
  only) and the SQLite observation sweep. The sweep and queued worker check
  the mode before doing work. In the baseline an already running worker can
  write after a mode change or membership revocation during a provider call.
  The experimental guard checks mode, membership and import completion in
  each SQLite mutation at both runtime entry points. It does not provide a
  transaction across a page, prevent partial progress or establish the hosted
  SDK's actual deployed behavior. The smoke fixtures are not runtime entry points.
* `.github/workflows/telegram-serverless-access-check.yml`: deployments can
  migrate schema, install triggers and run write/cleanup tasks. Exclude these,
  manual imports, checkpoint pinning and other administrative writers before
  a freeze; do not assume the runtime setting prevents them. Keep sessions
  and replay state separate. Do not copy stale SQLite testnet observations.

Run `node --test tests/isolated-write-paths.test.mjs` with Node 22. Uses a
memory-only SQLite fixture and mocked network and SDK; never use it to switch
live storage. Neither unchanged counts nor these tests establish a safe cutover.

## Testnet recovery and SDK contract

The [Telegram Serverless SDK reference](https://core.telegram.org/bots/serverless/)
documents `db.run` as returning `rowsAffected`, `lastInsertRowid` and `rows`.
The runtime adapter fails closed on unknown counts. The local adapter maps
Node SQLite's `changes` to `rowsAffected`. The history page size is 100; a
page with 10 entries is not a full page. `tests/testnet-recovery.test.mjs`
starts a fresh child process on a disposable file after a simulated exit at
50 or 100 saved observations, before cursor update. The replay inserts only
missing records, then advances the cursor. The next page overlaps by one,
leaving 109 distinct unverified observations. This tests explicit re-entry,
not the cloud queue's retry policy or loss after the cursor commit.
