// Offline end-to-end migration rehearsal. Only local disposable stores and a
// synthetic launch signed with an ephemeral fixture key. No network access.
import assert from 'node:assert/strict';
import { createHmac, randomBytes } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { registerHooks } from 'node:module';
import { importBanksterOrganizationFromNeon as load, verifyOrganizationReplica as verify } from '../../tgcloud/lib/bankster-neon-import.js';
const concurrent = process.argv[2] === '--local-postgres';
let PGlite, other, change = false;
if (concurrent) {
  // Only for the disposable, freshly initialized cluster in run-local-postgres.sh.
  const {default: postgres} = await import('postgres');
  const host = process.env.PGHOST;
  assert.match(host, /^\/tmp\/bankster-pg\.[A-Za-z0-9]{8}$/);
  const connect = () => postgres({host, database:'postgres', user:'postgres', max:1, prepare:false, ssl:false});
  const main = connect();
  other = connect();
  PGlite = class {
    async query(q,p=[]) { return {rows:await main.unsafe(q,p)}; }
    async exec(q) { await main.unsafe(q); }
    async close() { await main.end(); await other.end(); }
  };
} else ({PGlite} = await import(process.argv[2]));
const pg = new PGlite(), local = new DatabaseSync(':memory:');
const key = randomBytes(32).toString('hex');
process.env.TELEGRAM_BOT_TOKEN=key;
process.env.BANKSTER_DATABASE_URL='fixture-only';
let snapshotChecks = 0;
globalThis.fixturePool = class {
  async connect(){return {query:async(...a)=>{
    if (a[0].startsWith('SELECT organization_id, name, role, joined_at FROM public.list_telegram_user_organizations')) {
      const state = (await pg.query("SELECT current_setting('transaction_isolation') AS isolation, current_setting('transaction_read_only') AS read_only")).rows[0];
      assert.deepEqual(state,{isolation:'repeatable read',read_only:'on'});
      snapshotChecks++;
    }
    if (change && a[0].startsWith('SELECT id, organization_id, name, email')) {
      change = false;
      await other.unsafe("UPDATE business_customers SET name='Concurrent' WHERE id='client-a'");
    }
    return pg.query(...a);
  },release(){}}}
};
const hook=registerHooks({resolve(s,c,next){return s==='pg'?{shortCircuit:true,url:'data:text/javascript,export default {Pool:globalThis.fixturePool}'}:next(s,c)}});
const {default: api}=await import('../../neon-functions/bankster-api/index.mjs');
hook.deregister();delete globalThis.fixturePool;
const sql=(parts,...values)=>({text:parts.join('?'),values});
let interrupt=false;
const db=Object.fromEntries(['get','run'].map(op=>[op,(q,args={})=>{
  if(interrupt && typeof q==='string' && q.startsWith('INSERT INTO business_customers')) throw Error('interrupted');
  return typeof q==='string'?local.prepare(q)[op](args):local.prepare(q.text)[op](...q.values);
}]));
function context(organizationId,telegramUserId){
  const params=new URLSearchParams({auth_date:String(Math.floor(Date.now()/1000)),user:JSON.stringify({id:telegramUserId,first_name:'Fixture'})});
  const hmac=createHmac('sha256','WebAppData').update(key).digest();
  params.set('hash',createHmac('sha256',hmac).update([...params].map(([k,v])=>k+'='+v).join('\n')).digest('hex'));
  return {organizationId,telegramUserId,initData:params.toString(),db,sql,fetch:async(_url,options)=>api.fetch(new Request('https://fixture.invalid/v1/b2b/dispatch',options))};
}
const addr='0:'+'a'.repeat(64), hash='b'.repeat(64), amount='9'.repeat(78);
try {
  for(const file of readdirSync('db/migrations').sort().filter(f=>f.endsWith('.sql'))) await pg.exec(readFileSync('db/migrations/'+file,'utf8'));
  await pg.exec(`BEGIN; INSERT INTO app_users(id,auth_subject) VALUES ('owner-a','telegram:42'),('owner-b','telegram:43');
    INSERT INTO organizations(id,name,owner_user_id) VALUES ('org-a','A','owner-a'),('org-b','B','owner-b');
    INSERT INTO organization_memberships(organization_id,user_id,role) VALUES ('org-a','owner-a','owner'),('org-b','owner-b','owner');
    INSERT INTO business_customers(id,organization_id,name,email,created_by_user_id) VALUES ('client-a','org-a','A','a@example.test','owner-a'),('client-b','org-b','B','b@example.test','owner-b');
    INSERT INTO business_invoices(id,organization_id,customer_id,amount,currency,created_by_user_id) VALUES ('invoice-a','org-a','client-a',1.000000001,'TON','owner-a');
    INSERT INTO organization_audit_events(id,organization_id,actor_user_id,event_type,subject_type) VALUES ('audit-a','org-a','owner-a','customer.created','customer');
 INSERT INTO asset_accounts(id,organization_id,owner_user_id,asset_code,network,account_kind) VALUES ('a','org-a','owner-a','TON','ton-testnet','available'),('b','org-a','owner-a','TON','ton-testnet','platform_suspense');
 INSERT INTO asset_ledger_transactions(id,organization_id,idempotency_key,operation_type) VALUES ('l','org-a','fixture-key','internal_transfer');
 INSERT INTO asset_ledger_entries(id,organization_id,transaction_id,account_id,asset_code,network,direction,amount_atomic) VALUES ('d','org-a','l','a','TON','ton-testnet','debit',${amount}),('r','org-a','l','b','TON','ton-testnet','credit',${amount});
 INSERT INTO asset_chain_watch_addresses(id,organization_id,network,address) VALUES ('w','org-a','ton-testnet','${addr}');
 INSERT INTO asset_chain_observations(id,organization_id,watch_address_id,network,transaction_hash,destination_address,amount_atomic) VALUES ('o','org-a','w','ton-testnet','${hash}','${addr}',${amount});
 INSERT INTO asset_chain_observation_checks(id,organization_id,observation_id,provider,check_result) VALUES ('k','org-a','o','toncenter-v2-testnet','provider_seen');
 INSERT INTO asset_chain_verified_proofs(id,organization_id,asset_code,network,transaction_hash,logical_time,destination_address,amount_atomic,shard_block_root_hash,masterchain_root_hash,masterchain_seqno,proof_digest,verifier_version) VALUES ('p','org-a','TON','ton-testnet','${hash}','1','${addr}',${amount},'${hash}','${hash}',1,'${hash}','fixture');
 INSERT INTO asset_deposits(id,organization_id,account_id,asset_code,network,deposit_address,transaction_hash,amount_atomic) VALUES ('z','org-a','a','TON','ton-testnet','${addr}','${hash}',${amount});
 INSERT INTO asset_receive_addresses(id,organization_id,account_id,network,address) VALUES ('x','org-a','a','ton-testnet','${addr}');
 INSERT INTO asset_staking_positions(id,organization_id,account_id,asset_code,network,principal_atomic) VALUES ('s','org-a','a','TON','ton-testnet',${amount});
 COMMIT; SET ROLE bankster_runtime;`);
  const schema=readFileSync('tgcloud/schema.js','utf8');
  for(const [,name,fields] of schema.matchAll(/table\("([^"]+)", \{([\s\S]*?)\n\}/g)){
    const cols=[...fields.matchAll(/: (text|integer|json)\("([^"]+)"|: (createdAt|updatedAt)\(\)/g)].map(m=>m[2]??(m[3]==='createdAt'?'created_at':'updated_at'));
    local.exec(`CREATE TABLE ${name} (${cols.map(c=>c+(c==='id'?' TEXT PRIMARY KEY': /^(created_at|updated_at)$/.test(c)?' INTEGER NOT NULL DEFAULT (unixepoch())': '')).join(',')})`);
  }
  local.exec('CREATE UNIQUE INDEX fixture_identity ON app_users(auth_subject)');
  const a=context('org-a',42), b=context('org-b',43);
  if (concurrent) {
    const exportSnapshot = async () => {
      const response = await a.fetch('',{method:'POST',headers:{'content-type':'application/json'},
        body:JSON.stringify({initData:a.initData,route:'b2bMigrationExport',method:'GET',query:{organizationId:'org-a'},body:{}})});
      assert.equal(response.status,200);
      return (await response.json()).data.tables.business_customers[0].name;
    };
    change = true;
    assert.equal(await exportSnapshot(),'A');
    assert.equal(change,false);
    assert.equal(await exportSnapshot(),'Concurrent');
    await other.unsafe("UPDATE business_customers SET name='A' WHERE id='client-a'");
    console.log('PASS concurrent customer update visible only to next export');
  }
  assert.equal((await verify(context('org-b',42))).status,403);
  interrupt=true;
  await assert.rejects(load(a),/interrupted/);
  assert.equal((await verify(a)).payload.error,'replica_not_ready');
  interrupt=false;
  await pg.exec("RESET ROLE; UPDATE business_customers SET name='Changed' WHERE organization_id='org-a'; SET ROLE bankster_runtime");
  assert.equal((await load(a)).payload.error,'source_changed_during_import');
  await pg.exec("RESET ROLE; UPDATE business_customers SET name='A' WHERE organization_id='org-a'; SET ROLE bankster_runtime");
  assert.equal((await load(a)).payload.imported,true);
  assert.equal((await load(b)).payload.imported,true);
  assert.equal((await load(a)).payload.alreadyCurrent,true);
  for(const ctx of [a,b]) assert.equal((await verify(ctx)).payload.matches,true);
  const assets = [...schema.matchAll(/table\("(asset_[^"]+)"/g)].map(m=>m[1]);
  assert.equal(assets.length,10);
  for(const name of assets) assert.ok(local.prepare(`SELECT count(*) AS total FROM ${name}`).get().total>0,name);
  assert.equal(local.prepare('SELECT amount_atomic FROM asset_ledger_entries LIMIT 1').get().amount_atomic,amount);
  assert.equal(local.prepare('SELECT count(*) AS total FROM ton_keyblock_checkpoints').get().total,0);
  local.exec("BEGIN; UPDATE asset_chain_observations SET amount_atomic='1'");
  assert.equal((await verify(a)).payload.error,'replica_mismatch');
  local.exec('ROLLBACK');
  local.exec('BEGIN; UPDATE asset_chain_observations SET created_at=created_at+1');
  assert.equal((await verify(a)).payload.matches,true);
  local.exec('ROLLBACK');
  console.log('PASS 10 populated asset tables, 78-digit atomic amount; checkpoint and SQLite-only creation time outside owner comparison');
  assert.equal(local.prepare('SELECT amount FROM business_invoices').get().amount,'1.000000001');
  local.exec("UPDATE business_customers SET name='Different' WHERE organization_id='org-b'");
  assert.equal((await verify(a)).payload.matches,true);
  assert.equal((await verify(b)).payload.error,'replica_mismatch');
  const before = local.prepare('SELECT total_changes() AS n').get().n;
  assert.equal((await load(b)).payload.error,'replica_mismatch');
  assert.equal(local.prepare('SELECT total_changes() AS n').get().n,before);
  assert.equal((await verify(b)).payload.error,'replica_mismatch');
  await pg.exec("RESET ROLE; UPDATE business_customers SET name='Changed' WHERE organization_id='org-b'; SET ROLE bankster_runtime");
  assert.equal((await load(b)).payload.error,'source_changed_after_migration');
  local.exec("INSERT INTO app_users(id,auth_subject) VALUES ('extra','telegram:99')");
  assert.equal((await verify(a)).payload.matches,true);
  assert.equal(local.prepare('SELECT count(*) AS total FROM app_users').get().total,3);
  local.exec("UPDATE business_invoices SET amount='1.000000002' WHERE organization_id='org-a'");
  assert.equal((await load(a)).payload.error,'replica_mismatch');
  local.exec("UPDATE business_invoices SET amount='1.000000001' WHERE organization_id='org-a'");
  local.exec("INSERT INTO business_customers(id,organization_id,name) VALUES ('extra-client','org-a','Extra')");
  assert.equal((await load(a)).payload.error,'replica_mismatch');
  assert.ok(snapshotChecks >= 10);
  console.log(`PASS ${snapshotChecks} exports used read-only repeatable-read snapshots`);
  console.log('PASS source drift during and after import rejected; stale marker rejected without writes; owner check ignores unrelated identities');
  console.log('PASS real export handler and importer: two tenants, denied foreign owner, interrupted import, retry, exact amount and isolated drift');
} finally {local.close();await pg.close()}
