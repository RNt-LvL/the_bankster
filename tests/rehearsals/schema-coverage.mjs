// Offline schema inventory and write-barrier rehearsal. No live SDK or database.
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { persistTonTestnetPage } from '../../tgcloud/lib/ton-testnet-sqlite.js';
const { PGlite } = await import(process.argv[2]);
const pg = new PGlite(), local = new DatabaseSync(':memory:');
const db = Object.fromEntries(['get','run'].map(op=>[op,(sql,args={})=>local.prepare(sql)[op](args)]));
const extra = {
  organizations:['updated_by_user_id'],
  organization_memberships:['id','updated_by_user_id','deleted_at','deleted_by_user_id'],
  business_customers:['updated_by_user_id','deleted_at','deleted_by_user_id'],
  business_invoices:['voided_by_user_id'],organization_invitations:['revoked_by_user_id'],
  asset_chain_watch_addresses:['created_at','updated_at'],asset_chain_observations:['created_at'],
  asset_chain_observation_checks:['created_at'],asset_chain_verified_proofs:['created_at'],
  asset_deposits:['created_at'],ton_keyblock_checkpoints:['trust_source','trust_reference']
};
try {
  const files=readdirSync('db/migrations').sort().filter(f=>f.endsWith('.sql'));
  for(const file of files) await pg.exec(readFileSync('db/migrations/'+file,'utf8'));
  const columns=(await pg.query("SELECT table_name,column_name FROM information_schema.columns WHERE table_schema='public' ORDER BY table_name,ordinal_position")).rows;
  const declared=readFileSync('tgcloud/schema.js','utf8');
  const schema=Object.fromEntries([...declared.matchAll(/table\("([^"]+)", \{([\s\S]*?)\n\}/g)].map(([,name,fields])=>[name,[...fields.matchAll(/: (text|integer|json)\("([^"]+)"|: (createdAt|updatedAt)\(\)/g)].map(m=>m[2]??(m[3]==='createdAt'?'created_at':'updated_at'))]));
  assert.equal(Object.keys(schema).length,(declared.match(/\btable\(/g)??[]).length);
  const pgNames=[...new Set(columns.map(r=>r.table_name))];
  const shared=pgNames.filter(name=>schema[name]);
  assert.equal(shared.length,18);
  assert.deepEqual(pgNames.filter(n=>!schema[n]),['telegram_auth_sessions','telegram_initdata_replays']);
  assert.deepEqual(Object.keys(schema).filter(n=>!pgNames.includes(n)),['bankster_migration_runs','bankster_runtime_config']);
  for(const name of shared){
    const postgres=columns.filter(r=>r.table_name===name).map(r=>r.column_name);
    assert.deepEqual(schema[name].slice().sort(),[...postgres,...(extra[name]??[])].sort(),name);
  }
  console.log(`PASS ${files.length} SQL migrations; 18 shared tables, 2 exclusive to each store; ${Object.values(extra).flat().length} SQLite-only columns in shared tables`);
  // Session/replay state stays on PostgreSQL; SQLite runtime state must not
  // be treated as business data or copied into the other store.
  const localOnly=Object.keys(schema).filter(n=>!pgNames.includes(n));
  for(const name of localOnly){
    local.exec(`CREATE TABLE ${name} (${schema[name].map(c=>c+' TEXT').join(',')})`);
    local.exec(`INSERT INTO ${name} DEFAULT VALUES`);
    for(const op of ['INSERT','UPDATE','DELETE']) local.exec(`CREATE TRIGGER freeze_${name}_${op} BEFORE ${op} ON ${name} BEGIN SELECT RAISE(ABORT,'CONTROL_FROZEN'); END`);
    assert.throws(()=>local.exec(`UPDATE ${name} SET ${schema[name][0]}='changed'`),/CONTROL_FROZEN/);
    assert.throws(()=>local.exec(`DELETE FROM ${name}`),/CONTROL_FROZEN/);
    assert.throws(()=>local.exec(`INSERT INTO ${name} DEFAULT VALUES`),/CONTROL_FROZEN/);
  }
  console.log('PASS 6 blocked SQLite control writes; PostgreSQL session and replay tables excluded from copying');
  const assets=shared.filter(n=>n.startsWith('asset_')||n==='ton_keyblock_checkpoints');
  assert.equal(assets.length,11);
  await pg.exec(`CREATE FUNCTION fixture_freeze_assets() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'ASSET_FROZEN'; END $$;`);
  for(const name of assets){
    local.exec(`CREATE TABLE ${name} (${schema[name].map(c=>c+' TEXT').join(',')})`);
    local.exec(`INSERT INTO ${name} DEFAULT VALUES`);
    for(const op of ['INSERT','UPDATE','DELETE']) local.exec(`CREATE TRIGGER freeze_${name}_${op} BEFORE ${op} ON ${name} BEGIN SELECT RAISE(ABORT,'ASSET_FROZEN'); END`);
    await pg.exec(`CREATE TRIGGER fixture_freeze BEFORE INSERT OR UPDATE OR DELETE OR TRUNCATE ON ${name} FOR EACH STATEMENT EXECUTE FUNCTION fixture_freeze_assets()`);
  }
  let blocked=0;
  for(const name of assets){
    const col=schema[name][0];
    for(const sql of [`INSERT INTO ${name} DEFAULT VALUES`,`UPDATE ${name} SET ${col}=${col}`,`DELETE FROM ${name}`]){
      assert.throws(()=>local.exec(sql),/ASSET_FROZEN/);
      await assert.rejects(pg.exec(sql),/ASSET_FROZEN/);
      blocked+=2;
    }
    await assert.rejects(pg.exec(`TRUNCATE ${name} CASCADE`),/ASSET_FROZEN/);
    blocked++;
    assert.equal(local.prepare(`SELECT count(*) AS total FROM ${name}`).get().total,1);
    assert.equal((await pg.query(`SELECT count(*)::int AS total FROM ${name}`)).rows[0].total,0);
  }
  await assert.rejects(persistTonTestnetPage({db,organizationId:'fixture-a',address:'0:'+'a'.repeat(64),page:{transfers:[]}}),/ASSET_FROZEN/);
  console.log(`PASS ${blocked} blocked statements across 11 asset/checkpoint tables and rejected testnet watch registration`);
} finally {local.close();await pg.close()}
