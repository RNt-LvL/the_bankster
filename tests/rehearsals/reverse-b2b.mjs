// Fixture-only reverse replay. No network, credentials, production DB or mode switch.
// Install @electric-sql/pglite@0.3.14 in a disposable directory and pass its
// absolute dist/index.js path as the first argument. Run from the repo root.
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { DatabaseSync } from 'node:sqlite';
import { writeB2BToSQLite } from '../../tgcloud/lib/bankster-sqlite-b2b-write.js';
async function openFixture() {
  if (process.argv[2] !== '--local-postgres') {
    const { PGlite } = await import(process.argv[2]);
    return new PGlite();
  }
  const host=process.env.PGHOST;
  assert.match(host,/^\/tmp\/bankster-pg\.[A-Za-z0-9]{8}$/);
  const {default: postgres}=await import('postgres');
  const connect=()=>postgres({host,database:'fixture_reverse',user:'postgres',ssl:false,max:1,prepare:false});
  const sql=connect(), other=connect();
  const adapter=conn=>({query:async(q,p=[])=>({rows:[...await conn.unsafe(q,p)]}),exec:q=>conn.unsafe(q)});
  return {...adapter(sql),transaction:fn=>sql.begin('isolation level serializable',tx=>fn(adapter(tx))),other:adapter(other),close:()=>Promise.all([sql.end(),other.end()])};
}
const pg = await openFixture();
const local = new DatabaseSync(':memory:');
const db = Object.fromEntries(['get','all','run'].map(op => [op, (sql, args={}) => sql.includes("RETURNING") && op==="run" ? {rows:local.prepare(sql).all(args)} : local.prepare(sql)[op](args)]));
globalThis.fixtureDB = db;
const hook = registerHooks({resolve(s,c,next){return s==='sdk' ? {shortCircuit:true,url:'data:text/javascript,export const db=globalThis.fixtureDB'} : next(s,c)}});
const {default:install} = await import('../../tgcloud/tasks/installBanksterB2BTriggers.js');
hook.deregister();delete globalThis.fixtureDB;
const org = 'fixture-a', actor = 'owner-a';
const read = (tx, sql, args = []) => tx.query(sql, args).then(r => r.rows);
const scoped = fn => pg.transaction(async tx => {
  await tx.exec('SET LOCAL ROLE bankster_runtime');
  await tx.query("SELECT set_config('app.current_organization_id',$1,true)", [org]);
  return fn(tx);
});
async function snapshot(tx) {
  const customers = await read(tx, 'SELECT id,name,email,created_by_user_id FROM business_customers WHERE organization_id=$1 ORDER BY id COLLATE "C"', [org]);
  const invoices = await read(tx, `SELECT id,customer_id,trim_scale(amount)::text AS amount,currency,status,description,due_date::text AS due_date,created_by_user_id FROM business_invoices WHERE organization_id=$1 ORDER BY id COLLATE "C"`, [org]);
  const audit = await read(tx, 'SELECT id,actor_user_id,event_type,subject_type,subject_id,(extract(epoch FROM created_at)*1000000)::bigint::text AS time_us,metadata FROM organization_audit_events WHERE organization_id=$1 ORDER BY id COLLATE "C"', [org]);
  return { customers, invoices, audit };
}
function expected() {
  const customers = local.prepare('SELECT id,name,email,created_by_user_id FROM business_customers WHERE organization_id=? AND deleted_at IS NULL ORDER BY id').all(org);
  const invoices = local.prepare('SELECT id,customer_id,amount,currency,status,description,due_date,created_by_user_id FROM business_invoices WHERE organization_id=? ORDER BY id').all(org);
  return JSON.parse(JSON.stringify({customers,invoices}));
}
// This journal exists only in the rehearsal. Capture row changes in the same
// SQLite transaction as the write, not in a second application-level call.
function installJournal() {
  local.exec('CREATE TABLE changes(seq INTEGER PRIMARY KEY, org TEXT NOT NULL, actor TEXT NOT NULL, event TEXT, subject TEXT, id TEXT, body TEXT)');
  for (const [table, subject, action, event, body] of [
    ['business_customers','customer','INSERT','created',"json_object('name',NEW.name,'email',NEW.email)"],
    ['business_customers','customer','UPDATE','updated',"json_object('name',NEW.name,'email',NEW.email)"],
    ['business_customers','customer','UPDATE','deleted',"'{}'"],
    ['business_invoices','invoice','INSERT','created',"json_object('customerId',NEW.customer_id,'amount',NEW.amount,'currency',NEW.currency,'description',NEW.description,'dueDate',NEW.due_date)"],
    ['business_invoices','invoice','UPDATE','voided',"'{}'"]
  ]) {
    const condition = event==='updated' ? 'NEW.deleted_at IS NULL' : event==='deleted' ? 'OLD.deleted_at IS NULL AND NEW.deleted_at IS NOT NULL' : event==='voided' ? "OLD.status='draft' AND NEW.status='void'" : '1';
    const who = event === "created" ? "created_by_user_id" : event === "voided" ? "voided_by_user_id" : event === "deleted" ? "deleted_by_user_id" : "updated_by_user_id";
    local.exec(`CREATE TRIGGER log_${subject}_${event} AFTER ${action} ON ${table} WHEN ${condition} BEGIN
      INSERT INTO changes(org,actor,event,subject,id,body) VALUES (NEW.organization_id,NEW.${who},'${subject}.${event}','${subject}',NEW.id,${body}); END;`);
  }
}
function changes() {
  const events=local.prepare('SELECT * FROM organization_audit_events ORDER BY rowid').all();
  const journal=local.prepare('SELECT * FROM changes ORDER BY seq').all();
  assert.equal(events.length,journal.length,'audit count drift');
  for(const [i,e] of journal.entries()) {
    const a=events[i];
    assert.deepEqual([a.organization_id,a.actor_user_id,a.event_type,a.subject_type,a.subject_id],[e.org,e.actor,e.event,e.subject,e.id],'audit mismatch');
    assert.deepEqual(JSON.parse(a.metadata),{});
    assert.ok(Number.isSafeInteger(a.created_at) && a.created_at>0);
  }
  return journal.map((row,i)=>({...row,body:JSON.parse(row.body),auditId:events[i]?.id,time:events[i]?.created_at}));
}
async function write(route, method, body, event, subject) {
  const result = await writeB2BToSQLite({route,method,body,query:{organizationId:org},telegramUserId:42,db});
  assert.ok(result.data);
  const id = result.data.id ?? body.customerId ?? body.invoiceId;
  const last = changes().at(-1);
  assert.deepEqual([last.id,last.event,last.subject],[id,event,subject]);
  return id;
}
async function replay(baseline, target, failAt, afterRead) {
  return scoped(async tx => {
    const [owner] = await read(tx, `SELECT o.owner_user_id,m.role,u.auth_subject FROM organizations o JOIN organization_memberships m ON m.organization_id=o.id AND m.user_id=o.owner_user_id JOIN app_users u ON u.id=m.user_id WHERE o.id=$1`, [org]);
    assert.deepEqual(owner,{owner_user_id:actor,role:'owner',auth_subject:'telegram:42'});
    const entries = changes();
    assert.ok(entries.every(e => e.org === org && e.actor === actor), "unexpected actor or tenant");
    assert.deepEqual(entries,journal,'source journal drift');
    assert.deepEqual(expected(),{customers:target.customers,invoices:target.invoices},'source content drift');
    const current = await snapshot(tx);
    if (JSON.stringify(current) === JSON.stringify(target)) return 'already-applied';
    assert.deepEqual(current,baseline,'target diverged');
    await afterRead?.();
    for (const [i,{id,body,event,subject,auditId,time}] of entries.entries()) {
      const args = [org,id];
      let sql;
      switch(event) {
        case 'customer.created': sql = 'INSERT INTO business_customers(organization_id,id,name,email,created_by_user_id) VALUES ($1,$2,$3,$4,$5)'; args.push(body.name,body.email,actor); break;
        case 'customer.updated': sql = 'UPDATE business_customers SET name=$3,email=$4,updated_at=now() WHERE organization_id=$1 AND id=$2'; args.push(body.name,body.email); break;
        case 'customer.deleted': sql = 'DELETE FROM business_customers WHERE organization_id=$1 AND id=$2'; break;
        case 'invoice.created': sql = 'INSERT INTO business_invoices(organization_id,id,customer_id,amount,currency,description,due_date,created_by_user_id) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)'; args.push(body.customerId,body.amount,body.currency,body.description,body.dueDate,actor); break;
        case 'invoice.voided': sql = "UPDATE business_invoices SET status='void',updated_at=now() WHERE organization_id=$1 AND id=$2 AND status='draft'"; break;
        default: throw Error('unsupported event');
      }
      assert.equal((await tx.query(sql + " RETURNING id",args)).rows.length,1,event);
      await tx.query('INSERT INTO organization_audit_events(id,organization_id,actor_user_id,event_type,subject_type,subject_id,created_at) VALUES ($1,$2,$3,$4,$5,$6,to_timestamp($7))', [auditId,org,actor,event,subject,id,time]);
      if (failAt === i) throw Error('injected failure');
    }
    assert.deepEqual(await snapshot(tx),target);
    return 'applied';
  });
}
let journal;
try {
  for (const file of readdirSync('db/migrations').sort().filter(f=>/^00(0\d|10)_/.test(f))) await pg.exec(readFileSync('db/migrations/'+file,'utf8'));
  await pg.exec(readFileSync("db/migrations/0022_customer_update_rls_policy.sql", "utf8"));
  await pg.exec(`BEGIN;
    INSERT INTO app_users(id,auth_subject) VALUES ('owner-a','telegram:42'),('owner-b','telegram:43');
    INSERT INTO organizations(id,name,owner_user_id) VALUES ('fixture-a','A','owner-a'),('fixture-b','B','owner-b');
    INSERT INTO organization_memberships(organization_id,user_id,role) VALUES ('fixture-a','owner-a','owner'),('fixture-b','owner-b','owner');
    INSERT INTO business_customers(id,organization_id,name,email,created_by_user_id) VALUES ('old','fixture-a','Old','old@example.test','owner-a'),('old','fixture-b','Other','other@example.test','owner-b'); COMMIT;`);
  local.exec(`CREATE TABLE app_users(id TEXT,auth_subject TEXT); INSERT INTO app_users VALUES ('owner-a','telegram:42');
    CREATE TABLE organizations(id TEXT PRIMARY KEY,name TEXT,owner_user_id TEXT,updated_by_user_id TEXT,created_at INTEGER,updated_at INTEGER);
    CREATE TABLE bankster_migration_runs(id TEXT PRIMARY KEY,source_version INTEGER,source_digest TEXT,status TEXT,row_counts TEXT,imported_at INTEGER);
    CREATE TABLE organization_memberships(id TEXT PRIMARY KEY,organization_id TEXT,user_id TEXT,role TEXT,invited_by_user_id TEXT,joined_at INTEGER,updated_by_user_id TEXT,created_at INTEGER,deleted_at INTEGER,deleted_by_user_id TEXT,UNIQUE(organization_id,user_id));
    CREATE TABLE organization_invitations(id TEXT PRIMARY KEY,organization_id TEXT,token_hash TEXT,role TEXT,created_by_user_id TEXT,created_at INTEGER,expires_at INTEGER,accepted_at INTEGER,accepted_by_user_id TEXT,revoked_at INTEGER,revoked_by_user_id TEXT);
    CREATE TABLE organization_audit_events(id TEXT PRIMARY KEY,organization_id TEXT,actor_user_id TEXT,event_type TEXT,subject_type TEXT,subject_id TEXT,metadata TEXT,created_at INTEGER);
    INSERT INTO organization_memberships(id,organization_id,user_id,role) VALUES ('fixture-a:owner-a','fixture-a','owner-a','owner'); INSERT INTO bankster_migration_runs(id,status) VALUES ('fixture-a','complete');
    CREATE TABLE business_customers(id TEXT PRIMARY KEY,organization_id TEXT,name TEXT,email TEXT,created_by_user_id TEXT,updated_by_user_id TEXT,deleted_at INTEGER,deleted_by_user_id TEXT,created_at INTEGER,updated_at INTEGER);
    CREATE UNIQUE INDEX emails ON business_customers(organization_id,lower(email));
    INSERT INTO business_customers(id,organization_id,name,email,created_by_user_id) VALUES ('old','fixture-a','Old','old@example.test','owner-a');
    CREATE TABLE business_invoices(id TEXT PRIMARY KEY,organization_id TEXT,customer_id TEXT,amount TEXT,currency TEXT,status TEXT,description TEXT,due_date TEXT,created_by_user_id TEXT,voided_by_user_id TEXT,created_at INTEGER,updated_at INTEGER);`);
  const baseline = await scoped(snapshot);
  assert.deepEqual({...expected(),audit:[]},baseline);
  await scoped(async tx => assert.deepEqual(await read(tx,"SELECT id FROM business_customers WHERE organization_id='fixture-b'"),[]));

  assert.equal((await install()).installed,17);
  installJournal();
  local.exec("BEGIN; UPDATE business_customers SET name='Rollback',updated_by_user_id='owner-a' WHERE id='old'; ROLLBACK;");
  assert.deepEqual(changes(), []);
  const customer = await write('b2bCustomers','POST',{name:'New',email:'new@example.test'},'customer.created','customer');
  await write('b2bCustomers','PATCH',{customerId:customer,name:'Updated',email:'updated@example.test'},'customer.updated','customer');
  await write('b2bCustomers','DELETE',{customerId:'old'},'customer.deleted','customer');
  for(const [method,body] of [['PATCH',{customerId:'old',name:'Ignored',email:'ignored@example.test'}],['DELETE',{customerId:'old'}]]) {
    const result = await writeB2BToSQLite({route:'b2bCustomers',method,body,query:{organizationId:org},telegramUserId:42,db});
    assert.equal(result.status,404,method+' on a removed customer must fail');
  }
  const invoice = await write('b2bInvoices','POST',{customerId:customer,amount:'1.000000001',currency:'TON',description:'Fixture',dueDate:'2027-01-01'},'invoice.created','invoice');
  await write('b2bInvoices','PATCH',{invoiceId:invoice},'invoice.voided','invoice');
  journal = changes();
  assert.equal(journal.length,5);
  const target = {...expected(),audit:journal.map(({id,auditId,event,subject,time})=>({id:auditId,actor_user_id:actor,event_type:event,subject_type:subject,subject_id:id,time_us:String(BigInt(time)*1000000n),metadata:{}})).sort((a,b)=>a.id<b.id?-1:1)};
  local.exec("BEGIN; UPDATE changes SET actor='owner-b' WHERE seq=2");
  await assert.rejects(replay(baseline,target),/unexpected actor or tenant|audit mismatch/);
  local.exec("ROLLBACK; BEGIN; UPDATE changes SET org='fixture-b' WHERE seq=2");
  await assert.rejects(replay(baseline,target),/unexpected actor or tenant|audit mismatch/);
  local.exec("ROLLBACK");
  assert.deepEqual(await scoped(snapshot),baseline);
  console.log('PASS foreign actor and tenant rejected');
  for(const mutation of ["DELETE FROM organization_audit_events WHERE rowid=2", "UPDATE organization_audit_events SET actor_user_id='owner-b' WHERE rowid=2", "UPDATE organization_audit_events SET created_at=created_at+1 WHERE rowid=2", "UPDATE changes SET body='{}' WHERE seq=2", "UPDATE business_customers SET email='changed@example.test' WHERE id<>'old'"]) {
    local.exec('BEGIN; '+mutation);
    await assert.rejects(replay(baseline,target));
    local.exec('ROLLBACK');
    assert.deepEqual(await scoped(snapshot),baseline);
  }
  console.log('PASS five source mutations rejected without target writes');
  await assert.rejects(replay(baseline,target,2),/injected failure/);
  assert.deepEqual(await scoped(snapshot),baseline);
  console.log('PASS partial failure rolled back all business and audit rows');
  await pg.exec("UPDATE business_customers SET name='Conflict' WHERE organization_id='fixture-a'");
  const conflict = await scoped(snapshot);
  await assert.rejects(replay(baseline,target),/target diverged/);
  assert.deepEqual(await scoped(snapshot),conflict);
  console.log('PASS same-count content conflict rejected');
  await pg.exec("UPDATE business_customers SET name='Old' WHERE organization_id='fixture-a'");
  if (pg.other) {
    await assert.rejects(replay(baseline,target,undefined,()=>pg.other.exec("UPDATE business_customers SET name='Concurrent' WHERE organization_id='fixture-a' AND id='old'")),e=>e.code==='40001');
    const after=await scoped(snapshot);
    assert.deepEqual(after,{...baseline,customers:baseline.customers.map(c=>({...c,name:'Concurrent'}))});
    await assert.rejects(replay(baseline,target),/target diverged/);
    await pg.exec("UPDATE business_customers SET name='Old' WHERE organization_id='fixture-a'");
    console.log('PASS concurrent customer update preserved, partial replay rolled back, stale retry rejected');
  }
  assert.equal(await replay(baseline,target),'applied');
  assert.deepEqual(await scoped(snapshot),target);
  assert.equal(await replay(baseline,target),'already-applied');
  assert.deepEqual(await scoped(snapshot),target);
  assert.deepEqual(await read(pg,"SELECT name FROM business_customers WHERE organization_id='fixture-b'"),[{name:'Other'}]);
  for (const change of ["created_at=created_at+interval '1 microsecond'", "metadata='{}'::jsonb || jsonb_build_object('changed',true)"]) {
    await pg.exec(`UPDATE organization_audit_events SET ${change} WHERE id=(SELECT min(id) FROM organization_audit_events)`);
    const damaged = await scoped(snapshot);
    await assert.rejects(replay(baseline,target),/target diverged/);
    assert.deepEqual(await scoped(snapshot),damaged);
    const expectedAudit = target.audit[0];
    await pg.query("UPDATE organization_audit_events SET created_at=to_timestamp($2),metadata=$3 WHERE id=$1",[expectedAudit.id,Number(BigInt(expectedAudit.time_us)/1000000n),expectedAudit.metadata]);
    assert.deepEqual(await scoped(snapshot),target);
  }
  console.log('PASS retry rejects target drift of one microsecond or changed metadata');
  console.log('PASS native audit IDs, metadata and times preserved; removed customers rejected');
  console.log('PASS SQLite trigger journal, 5 events, exact amount, audit, reread, idempotent retry, tenant isolation');
} finally { local.close(); await pg.close(); }
