// Strict offline comparison of disposable stores. Not a cutover tool.
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync,readdirSync} from 'node:fs';
const { PGlite } = await import(process.argv[2]);
const pg = new PGlite(), local = new DatabaseSync(':memory:');
const addr='0:'+'a'.repeat(64), hash='b'.repeat(64), amount='9'.repeat(78);
const seed=`BEGIN;
 INSERT INTO app_users(id,auth_subject) VALUES ('owner','telegram:42'),('other','telegram:43');
 INSERT INTO organizations(id,name,owner_user_id) VALUES ('org','Org','owner');
 INSERT INTO organization_memberships(organization_id,user_id,role) VALUES ('org','owner','owner');
 INSERT INTO business_customers(id,organization_id,name,email,created_by_user_id) VALUES ('c','org','A','a@example.test','owner');
 INSERT INTO business_invoices(id,organization_id,customer_id,amount,currency,created_by_user_id) VALUES ('i','org','c',1.000000001,'TON','owner');
 INSERT INTO organization_invitations(id,organization_id,role,token_hash,created_by_user_id,expires_at) VALUES ('v','org','viewer','${hash}','owner','2030-01-01');
 INSERT INTO organization_audit_events(id,organization_id,actor_user_id,event_type,subject_type) VALUES ('e','org','owner','customer.created','customer');
 INSERT INTO asset_accounts(id,organization_id,owner_user_id,asset_code,network,account_kind) VALUES ('a','org','owner','TON','ton-testnet','available'),('b','org','owner','TON','ton-testnet','platform_suspense');
 INSERT INTO asset_ledger_transactions(id,organization_id,idempotency_key,operation_type) VALUES ('l','org','fixture-key','internal_transfer');
 INSERT INTO asset_ledger_entries(id,organization_id,transaction_id,account_id,asset_code,network,direction,amount_atomic) VALUES ('d','org','l','a','TON','ton-testnet','debit',${amount}),('r','org','l','b','TON','ton-testnet','credit',${amount});
 INSERT INTO asset_chain_watch_addresses(id,organization_id,network,address) VALUES ('w','org','ton-testnet','${addr}');
 INSERT INTO asset_chain_observations(id,organization_id,watch_address_id,network,transaction_hash,destination_address,amount_atomic) VALUES ('o','org','w','ton-testnet','${hash}','${addr}',${amount});
 INSERT INTO asset_chain_observation_checks(id,organization_id,observation_id,provider,check_result) VALUES ('k','org','o','toncenter-v2-testnet','provider_seen');
 INSERT INTO asset_chain_verified_proofs(id,organization_id,asset_code,network,transaction_hash,logical_time,destination_address,amount_atomic,shard_block_root_hash,masterchain_root_hash,masterchain_seqno,proof_digest,verifier_version) VALUES ('p','org','TON','ton-testnet','${hash}','1','${addr}',${amount},'${hash}','${hash}',1,'${hash}','fixture');
 INSERT INTO asset_deposits(id,organization_id,account_id,asset_code,network,deposit_address,transaction_hash,amount_atomic) VALUES ('z','org','a','TON','ton-testnet','${addr}','${hash}',${amount});
 INSERT INTO asset_receive_addresses(id,organization_id,account_id,network,address) VALUES ('x','org','a','ton-testnet','${addr}');
 INSERT INTO asset_staking_positions(id,organization_id,account_id,asset_code,network,principal_atomic) VALUES ('s','org','a','TON','ton-testnet',${amount});
 INSERT INTO ton_keyblock_checkpoints(network,masterchain_seqno,root_hash,file_hash) VALUES ('ton-testnet',1,decode('${hash}','hex'),decode('${hash}','hex'));
 COMMIT;`;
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
 for(const file of readdirSync('db/migrations').sort().filter(f=>f.endsWith('.sql'))) await pg.exec(readFileSync('db/migrations/'+file,'utf8'));
 await pg.exec(seed);
 await pg.exec("UPDATE business_customers SET updated_at=date_trunc('second',updated_at) WHERE id='c'");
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
 let count=0;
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
 const controls={bankster_migration_runs:['org','1','a'.repeat(64),'complete','{}','1','2'],bankster_runtime_config:['backend_mode','neon_fallback','1']};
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
 console.log('PASS 10 control field changes detected separately; PostgreSQL sessions and replays never copied');
 console.log(`PASS ${shared.length} populated tables; ${count} individual field changes including ${Object.values(extra).flat().length} additional fields, 36 missing or duplicate rows and an unrelated identity rejected`);
} finally {local.close();await pg.close()}
