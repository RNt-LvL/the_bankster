// Strict offline comparison of disposable stores. Not a cutover tool.
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync,readdirSync} from 'node:fs';
const dual=process.argv[2]==='--dual' ? await import('./dual-freeze.mjs') : null;
const pg=dual?.pg ?? new (await import(process.argv[2])).PGlite(), local=dual?.local ?? new DatabaseSync(':memory:');
const setup=!dual || dual.phase==='seed';
import { seed, amount } from './restore-fixture.mjs';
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
 if(setup){
 for(const file of readdirSync('db/migrations').sort().filter(f=>f.endsWith('.sql'))) await pg.exec(readFileSync('db/migrations/'+file,'utf8'));
 await pg.exec(seed);
 await pg.exec("UPDATE business_customers SET updated_at=date_trunc('second',updated_at) WHERE id='c'");
 }
 const cols=(await pg.query("SELECT table_name,column_name,data_type FROM information_schema.columns WHERE table_schema='public' ORDER BY table_name,ordinal_position")).rows;
 const schema=Object.fromEntries([...readFileSync('tgcloud/schema.js','utf8').matchAll(/table\("([^"]+)", \{([\s\S]*?)\n\}/g)].map(([,name,fields])=>[name,[...fields.matchAll(/: (text|integer|json)\("([^"]+)"|: (createdAt|updatedAt)\(\)/g)].map(m=>m[2]??(m[3]==='createdAt'?'created_at':'updated_at'))]));
 const names=[...new Set(cols.map(c=>c.table_name))];
 const shared=names.filter(n=>schema[n]);
 assert.equal(shared.length,18);
 assert.deepEqual(names.filter(n=>!schema[n]),['telegram_auth_sessions','telegram_initdata_replays']);
 assert.deepEqual(Object.keys(schema).filter(n=>!names.includes(n)),['bankster_migration_runs','bankster_runtime_config']);
 // Preserve exact source timestamps separately: the projected seconds are not
 // sufficient to reconstruct a PostgreSQL row or prove rollback safety.
 const sourceSnapshot=async()=>{
   const snapshot=[];
   for(const name of shared) snapshot.push([name,(await pg.query(`SELECT row_to_json(t)::text AS raw FROM ${name} t ORDER BY 1`)).rows]);
   return JSON.stringify(snapshot);
 };
 const sourceBaseline=await sourceSnapshot();
 const project=async name=>{
   const fields=cols.filter(c=>c.table_name===name).map(({column_name:c,data_type:t})=>{
     if(t==='timestamp with time zone') return `floor(extract(epoch from ${c}))::text AS ${c}`;
     if(t==='numeric') return `trim_scale(${c})::text AS ${c}`;
     if(t==='bytea') return `encode(${c},'hex') AS ${c}`;
     if(t==='boolean') return `${c}::int::text AS ${c}`;
     return `${c}::text AS ${c}`;
   });
   return (await pg.query(`SELECT ${fields.join(',')} FROM ${name} ORDER BY 1,2`)).rows;
 };
 const expected=async name=>{
   const rows=await project(name);
   for(const row of rows){
     for(const k of extra[name]??[]) row[k]=null;
     if(name==='organization_memberships') row.id=row.organization_id+':'+row.user_id;
     if(name==='ton_keyblock_checkpoints') Object.assign(row,{trust_source:'operator_pinned',trust_reference:'init_block'});
     if(name.startsWith('asset_') && extra[name]?.includes('created_at')) row.created_at=row.first_seen_at??row.observed_at??row.checked_at??row.verified_at;
     if(name==='asset_chain_watch_addresses') row.updated_at=row.last_seen_at;
   }
   return rows.map(row=>schema[name].map(c=>row[c]));
 };
 const compare=async name=>{
   const rows=await expected(name);
   const order=cols.filter(c=>c.table_name===name).slice(0,2).map(c=>c.column_name).join(',');
   const actual=local.prepare(`SELECT * FROM ${name} ORDER BY ${order}`).all().map(row=>Object.values(row));
   assert.deepEqual(actual,rows,`drift: ${name}`);
 };
 const controls={bankster_migration_runs:['org','1','a'.repeat(64),'complete','{}','1','2'],bankster_runtime_config:['backend_mode','neon_fallback','1']};
 let count=0;
 if(setup){
 for(const name of shared){
   assert.deepEqual([...schema[name]].sort(),[...cols.filter(c=>c.table_name===name).map(c=>c.column_name),...(extra[name]??[])].sort());
   local.exec(`CREATE TABLE ${name} (${schema[name].map(c=>c+' TEXT').join(',')})`);
   const rows=await expected(name);
   assert.ok(rows.length>0,name);
   for(const row of rows) local.prepare(`INSERT INTO ${name} VALUES (${row.map(()=>'?').join(',')})`).run(...row);
   await compare(name);
 }
 assert.equal(local.prepare('SELECT amount_atomic FROM asset_ledger_entries LIMIT 1').get().amount_atomic,amount);
 // A subsecond update is deliberately invisible in the SQLite representation.
 await pg.exec("BEGIN; UPDATE business_customers SET updated_at=updated_at+interval '0.123456 seconds' WHERE id='c'");
 await compare('business_customers');
 assert.notEqual(await sourceSnapshot(),sourceBaseline);
 await pg.exec('ROLLBACK');
 assert.equal(await sourceSnapshot(),sourceBaseline);
 console.log('PASS source-only timestamp drift detected outside the seconds projection');
 for(const name of shared){
   for(const column of schema[name]){
     local.exec(`BEGIN; UPDATE ${name} SET ${column}='drift' WHERE rowid=1`);
     await assert.rejects(compare(name),/drift:/);
     local.exec('ROLLBACK');
     count++;
   }
   local.exec(`BEGIN; DELETE FROM ${name} WHERE rowid=1`);
   await assert.rejects(compare(name),/drift:/);
   local.exec(`ROLLBACK; BEGIN; INSERT INTO ${name} SELECT * FROM ${name} LIMIT 1`);
   await assert.rejects(compare(name),/drift:/);
   local.exec('ROLLBACK');
   await compare(name);
 }
 local.exec("BEGIN; INSERT INTO app_users(id,auth_subject) VALUES ('stray','telegram:99')");
 await assert.rejects(compare('app_users'),/drift:/);
 local.exec('ROLLBACK');
 assert.equal(await sourceSnapshot(),sourceBaseline);
 for(const [name,values] of Object.entries(controls)){
   assert.equal(schema[name].length,values.length);
   local.exec(`CREATE TABLE ${name} (${schema[name].map(c=>c+' TEXT').join(',')})`);
   local.prepare(`INSERT INTO ${name} VALUES (${values.map(()=>'?').join(',')})`).run(...values);
   const check=()=>assert.deepEqual(local.prepare(`SELECT * FROM ${name}`).all().map(row=>Object.values(row)),[values]);
   for(const field of schema[name]){
     local.exec(`BEGIN; UPDATE ${name} SET ${field}='changed'`);
     assert.throws(check);
     local.exec('ROLLBACK');
   }
   check();
 }
 }
 if(dual) await dual.exercise({shared,schema,compare,sourceSnapshot,controls});
 if(setup) {
 console.log('PASS 10 control field changes detected separately; PostgreSQL sessions and replays never copied');
 console.log(`PASS ${shared.length} populated tables; ${count} individual field changes including ${Object.values(extra).flat().length} additional fields, 36 missing or duplicate rows and an unrelated identity rejected`);
 }
} finally {local.close();await pg.close()}
