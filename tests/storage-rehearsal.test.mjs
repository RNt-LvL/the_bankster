import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { dispatchBanksterApiCore } from '../tgcloud/lib/bankster-api-core.js';

// A fresh SQLite database and an isolated Neon response fixture. Exercise the
// real cutover tasks and dispatcher, never a live database or Telegram session.
const local = new DatabaseSync(':memory:');
const db = {
  get: async (query, params = {}) => local.prepare(query).get(params),
  all: async (query, params = {}) => local.prepare(query).all(params),
  run: async (query, params = {}) => local.prepare(query).run(params)
};
const sdkKey = Symbol.for('bankster.storage-rehearsal.sdk');
globalThis[sdkKey] = db;
const sdk = 'data:text/javascript,' + encodeURIComponent('export const db = globalThis[Symbol.for("bankster.storage-rehearsal.sdk")]; export const sql = {raw: text => text};');
const hooks = registerHooks({ resolve(specifier, context, next) {
  return specifier === 'sdk' || specifier === 'sdk/db' ? { shortCircuit: true, url: sdk } : next(specifier, context);
}});
const [{ default: activate }, { default: rollback }, { default: installCreditGuard }] = await Promise.all([
  import('../tgcloud/tasks/activateBanksterSQLiteOnly.js'),
  import('../tgcloud/tasks/rollbackBanksterToNeon.js'),
  import('../tgcloud/tasks/installBanksterTonCreditGuard.js')
]);
hooks.deregister();
delete globalThis[sdkKey];

const org = 'fixture-org';
const owner = 'fixture-owner';
const ctx = { initData: { user: { id: 42 } } };
const base = { initData: 'fixture-only', query: { organizationId: org }, method: 'GET', body: {} };
const tables = {
  organization_memberships: 'id TEXT PRIMARY KEY, organization_id TEXT, user_id TEXT, role TEXT, invited_by_user_id TEXT, deleted_at INTEGER, updated_by_user_id TEXT, deleted_by_user_id TEXT',
  business_customers: 'id TEXT PRIMARY KEY, organization_id TEXT, name TEXT, email TEXT, created_by_user_id TEXT, updated_by_user_id TEXT, deleted_at INTEGER, deleted_by_user_id TEXT, created_at INTEGER, updated_at INTEGER',
  business_invoices: 'organization_id TEXT, created_by_user_id TEXT, voided_by_user_id TEXT',
  organization_audit_events: 'organization_id TEXT, actor_user_id TEXT',
  organization_invitations: 'organization_id TEXT, created_by_user_id TEXT, accepted_by_user_id TEXT, revoked_by_user_id TEXT',
  asset_accounts: 'organization_id TEXT, owner_user_id TEXT',
  asset_ledger_transactions: 'organization_id TEXT',
  asset_ledger_entries: 'organization_id TEXT, asset_code TEXT, network TEXT',
  asset_chain_watch_addresses: 'organization_id TEXT',
  asset_chain_observations: 'organization_id TEXT, finality_status TEXT',
  asset_chain_observation_checks: 'organization_id TEXT',
  asset_chain_verified_proofs: 'organization_id TEXT',
  asset_deposits: 'organization_id TEXT, status TEXT, ledger_transaction_id TEXT',
  asset_receive_addresses: 'organization_id TEXT',
  asset_staking_positions: 'organization_id TEXT'
};
const enable = { expectedOrganizationCount: 1, confirmation: 'ENABLE_SQLITE_ONLY' };
const revert = { confirmation: 'ROLLBACK_TO_NEON' };

test('guard rejects unsafe switches even when counts agree and preserves SQLite-only writes', async () => {
  try {
    local.exec(`CREATE TABLE organizations (id TEXT PRIMARY KEY, owner_user_id TEXT);
      CREATE TABLE app_users (id TEXT PRIMARY KEY, auth_subject TEXT);
      CREATE TABLE bankster_migration_runs (id TEXT PRIMARY KEY, source_version INTEGER, source_digest TEXT, status TEXT, row_counts TEXT);
      CREATE TABLE bankster_runtime_config (config_key TEXT PRIMARY KEY, config_value TEXT, updated_at INTEGER);
      ${Object.entries(tables).map(([name, cols]) => `CREATE TABLE ${name} (${cols});`).join('\n')}`);
    await db.run("INSERT INTO bankster_runtime_config VALUES ('backend_mode', 'neon_fallback', 0)");
    await db.run('INSERT INTO organizations VALUES (:org,:owner)', { ':org': org, ':owner': owner });
    await db.run("INSERT INTO app_users VALUES (:owner,'telegram:42')", { ':owner': owner });
    await db.run("INSERT INTO organization_memberships (id,organization_id,user_id,role) VALUES ('membership',:org,:owner,'owner')", { ':org': org, ':owner': owner });
    await db.run("INSERT INTO business_customers (id,organization_id,name,email,created_by_user_id,created_at) VALUES ('from-neon',:org,'Original','original@example.test',:owner,1)", { ':org': org, ':owner': owner });
    await db.run("INSERT INTO bankster_migration_runs VALUES (:org,1,'fixture-digest','complete',:counts)",
      { ':org': org, ':counts': JSON.stringify({ organizations: 1, organization_memberships: 1, business_customers: 1 }) });

    const neonIds = ['from-neon'];
    const upstreamMethods = [];
    const deps = {
      db, cache: { add: async () => true, delete: async () => {} },
      fetch: async (_url, options) => {
        const forwarded = JSON.parse(options.body);
        assert.equal(forwarded.route, 'b2bCustomers');
        upstreamMethods.push(forwarded.method);
        return Response.json({ identity: { telegramUserId: 42 }, data: neonIds.map(id => ({ id })) });
      }
    };
    const list = async () => (await dispatchBanksterApiCore('b2bCustomers', base, ctx, deps));
    const ids = result => (result.payload ?? result).data.map(({ id }) => id);
    const mode = async () => (await db.get("SELECT config_value FROM bankster_runtime_config WHERE config_key='backend_mode'")).config_value;

    assert.deepEqual(ids(await list()), neonIds);
    assert.equal((await activate({ expectedOrganizationCount: 1 })).requiresConfirmation, true);
    await assert.rejects(activate(enable), { message: 'CUTOVER_TON_CREDIT_GUARDS_INCOMPLETE' });
    assert.equal(await mode(), 'neon_fallback');
    assert.equal((await installCreditGuard()).installed, 4);
    assert.throws(() => local.exec("INSERT INTO asset_deposits VALUES ('fixture-org','credited',NULL)"), /TON_CREDIT_DISABLED/);
    const blocked = { message: 'CUTOVER_BLOCKED_REVERSE_RECONCILIATION_REQUIRED' };
    await assert.rejects(activate(enable), blocked);
    await db.run("UPDATE business_customers SET name='Diverged' WHERE id='from-neon'");
    await assert.rejects(activate(enable), blocked);
    assert.equal(await mode(), 'neon_fallback');
    assert.equal((await rollback(revert)).alreadyActive, true);
    assert.equal(await mode(), 'neon_fallback');
    // Simulate an existing legacy deployment in the isolated database only.
    await db.run("UPDATE bankster_runtime_config SET config_value='sqlite_only'");
    assert.deepEqual(ids(await list()), neonIds);
    assert.deepEqual(upstreamMethods, ['GET']);
    await assert.rejects(rollback(revert), { message: 'CUTOVER_ROLLBACK_RECONCILIATION_REQUIRED' });
    assert.equal(await mode(), 'sqlite_only');
    const created = await dispatchBanksterApiCore('b2bCustomers', { ...base, method: 'POST', body: { name: 'SQLite only', email: 'sqlite@example.test' } }, ctx, deps);
    assert.equal(created.status, 201);
    assert.ok(ids(await list()).includes(created.data.id));
    await assert.rejects(rollback(revert), { message: 'CUTOVER_ROLLBACK_RECONCILIATION_REQUIRED' });
    assert.ok(ids(await list()).includes(created.data.id));
    assert.deepEqual(upstreamMethods, ['GET']);
    assert.equal((await db.get('SELECT count(*) AS total FROM business_customers')).total, 2);
    await assert.rejects(activate(enable), /CUTOVER_ROW_COUNT_MISMATCH:fixture-org:business_customers/);
    assert.equal(await mode(), 'sqlite_only');
  } finally { local.close(); }
});
