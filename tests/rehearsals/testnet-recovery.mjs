import { DatabaseSync } from 'node:sqlite';
import assert from 'node:assert/strict';
import { runTonTestnetSQLiteSync } from '../../tgcloud/lib/ton-testnet-sqlite.js';
import { guardTestnetWrites } from '../../tgcloud/lib/ton-testnet-write-guard.js';

const [file, phase, point] = process.argv.slice(2);
const db = new DatabaseSync(file);
const address = '0:' + 'a'.repeat(64);
const input = { organizationId: 'org', telegramUserId: 42, address };
const hash = n => n.toString(16).padStart(64, '0');
const count = () => db.prepare('SELECT count(*) n FROM asset_chain_observations').get().n;
const cursor = () => db.prepare('SELECT history_cursor_lt FROM asset_chain_watch_addresses').get().history_cursor_lt;
if (phase === 'interrupt') {
  db.exec(`CREATE TABLE bankster_runtime_config(config_key,config_value);
    INSERT INTO bankster_runtime_config VALUES('backend_mode','sqlite_only');
    CREATE TABLE app_users(id,auth_subject); INSERT INTO app_users VALUES('u','telegram:42');
    CREATE TABLE organization_memberships(organization_id,user_id,role,deleted_at);
    INSERT INTO organization_memberships VALUES('org','u','owner',NULL);
    CREATE TABLE bankster_migration_runs(id,status); INSERT INTO bankster_migration_runs VALUES('org','complete');
    CREATE TABLE asset_chain_watch_addresses(id,organization_id,network,address,first_seen_at,last_seen_at,
      history_backfill_complete,history_cursor_lt,history_cursor_hash,history_cursor_updated_at);
    CREATE TABLE asset_chain_observations(id,organization_id,watch_address_id,network,transaction_hash,
      logical_time,source_address,destination_address,amount_atomic,block_utime,observed_at,finality_status,
      UNIQUE(organization_id,network,transaction_hash));`);
} else {
  assert.equal(count(),point === "chunk" ? 50 : 100);
  assert.equal(cursor(),null);
}
let queued = 0;
const adapter = {
  get: (q,p) => db.prepare(q).get(p),
  run(q,p) {
    if (phase === 'interrupt' && point === 'chunk' && q.startsWith('INSERT INTO asset_chain_observations') && count() === 50) {
      assert.equal(cursor(),null);
      assert.equal(queued,0);
      process.exit(73);
    }
    if (phase === 'interrupt' && q.startsWith('UPDATE asset_chain_watch_addresses')) {
      assert.equal(count(),100);
      assert.equal(cursor(),null);
      assert.equal(queued,0);
      process.exit(73);
    }
    const result = db.prepare(q).run(p);
    return { rowsAffected: result.changes, lastInsertRowid: 0, rows: [] };
  }
};
const deps = {
  db: guardTestnetWrites(adapter,'org',42),
  cache: { add: async () => true, delete: async () => {} },
  tasks: { enqueue: async () => queued++ },
  async fetch(url) {
    const query = new URL(url).searchParams;
    assert.equal(query.get('limit'),'100');
    const subsequent = query.has('lt');
    if (subsequent) {
      assert.equal(query.get('lt'),'901');
      assert.equal(query.get('hash'),hash(901));
    }
    const result = Array.from({length: subsequent ? 10 : 100}, (_,i) => {
      const n = (subsequent ? 901 : 1000) - i;
      return { transaction_id: { lt: String(n), hash: hash(n) },
        in_msg: { value:'1', destination:address }, utime:1760000000 };
    });
    return Response.json({ok:true,result});
  }
};
const first = await runTonTestnetSQLiteSync(input,deps);
assert.equal(phase,'resume');
assert.equal(first.inserted,point === "chunk" ? 50 : 0);
assert.equal(first.status,'requeued');
assert.equal(cursor(),'901');
assert.equal(queued,1);
const second = await runTonTestnetSQLiteSync(input,deps);
assert.equal(second.inserted,9);
assert.equal(second.status,'completed');
assert.equal(cursor(),null);
assert.equal(count(),109);
assert.equal(queued,1);
assert.equal(db.prepare("SELECT count(*) n FROM asset_chain_observations WHERE finality_status='unverified'").get().n,109);
db.close();
