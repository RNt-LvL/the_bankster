// Offline fixture, same invocation as reverse-b2b.mjs. No production connections.
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { registerHooks } from 'node:module';
import { writeB2BToSQLite } from '../../tgcloud/lib/bankster-sqlite-b2b-write.js';
async function openFixture() {
  if (process.argv[2] !== '--local-postgres') {
    const { PGlite } = await import(process.argv[2]);
    return new PGlite();
  }
  const host=process.env.PGHOST;
  assert.match(host,/^\/tmp\/bankster-pg\.[A-Za-z0-9]{8}$/);
  const {default: postgres}=await import('postgres');
  const connect=()=>postgres({host,database:'fixture_team',user:'postgres',ssl:false,max:1,prepare:false});
  const sql=connect(), other=connect();
  const adapter=conn=>({query:async(q,p=[])=>({rows:[...await conn.unsafe(q,p)]}),exec:q=>conn.unsafe(q)});
  return {...adapter(sql),transaction:fn=>sql.begin('isolation level serializable',tx=>fn(adapter(tx))),other:adapter(other),close:()=>Promise.all([sql.end(),other.end()])};
}
const pg = await openFixture();
const local = new DatabaseSync(':memory:');
const db = Object.fromEntries(['get','all','run'].map(op => [op, (sql,args={}) => {
  const stmt = local.prepare(sql);
  return op==='run' && sql.includes('RETURNING') ? {rows:stmt.all(args)} : stmt[op](args);
}]));
const hook = registerHooks({resolve(s,c,next){return s==='sdk' ? {shortCircuit:true,url:'data:text/javascript,export const db=globalThis.fixtureDB'} : next(s,c)}});
globalThis.fixtureDB = db;
const { default: install } = await import('../../tgcloud/tasks/installBanksterB2BTriggers.js');
hook.deregister(); delete globalThis.fixtureDB;
const org='fixture-a', owner='tg_42', member='tg_43';
const write=(route,method,body,telegramUserId=42)=>writeB2BToSQLite({route,method,body,telegramUserId,db,query:{organizationId:org}});
const scoped=fn=>pg.transaction(async tx=>{
  await tx.exec('SET LOCAL ROLE bankster_runtime');
  await tx.query("SELECT set_config('app.current_organization_id',$1,true)",[org]);
  return fn(tx);
});
const rows=async(tx,sql,args=[]) => (await tx.query(sql,args)).rows;
async function snapshot(tx){
  const queries = ["SELECT owner_user_id FROM organizations WHERE id=$1", "SELECT user_id,role,invited_by_user_id FROM organization_memberships WHERE organization_id=$1 ORDER BY user_id", "SELECT id,role,created_by_user_id,accepted_by_user_id,revoked_at IS NOT NULL AS revoked FROM organization_invitations WHERE organization_id=$1 ORDER BY id", "SELECT actor_user_id,event_type,subject_id FROM organization_audit_events WHERE organization_id=$1 ORDER BY event_type,subject_id"];
  return Promise.all(queries.map(q=>rows(tx,q,[org])));
}
function source(){
  const queries = ["SELECT owner_user_id FROM organizations WHERE id=?", "SELECT user_id,role,invited_by_user_id FROM organization_memberships WHERE organization_id=? AND deleted_at IS NULL ORDER BY user_id", "SELECT id,role,created_by_user_id,accepted_by_user_id,revoked_at IS NOT NULL AS revoked FROM organization_invitations WHERE organization_id=? ORDER BY id", "SELECT actor_user_id,event_type,subject_id FROM organization_audit_events WHERE organization_id=? ORDER BY event_type,subject_id"];
  const result=queries.map(q=>local.prepare(q).all(org));
  for(const row of result[2]) row.revoked=!!row.revoked;
  return JSON.parse(JSON.stringify(result));
}
try {
  for(const file of readdirSync('db/migrations').sort().filter(f=>/^00(0\d|10|21|22|23)_/.test(f))) await pg.exec(readFileSync('db/migrations/'+file,'utf8'));
  await pg.exec(`BEGIN; INSERT INTO app_users(id,auth_subject) VALUES ('tg_42','telegram:42');
    INSERT INTO organizations(id,name,owner_user_id) VALUES ('fixture-a','A','tg_42');
    INSERT INTO organization_memberships(organization_id,user_id,role) VALUES ('fixture-a','tg_42','owner'); COMMIT;`);
  local.exec(`CREATE TABLE app_users(id TEXT PRIMARY KEY,auth_subject TEXT UNIQUE,created_at INTEGER,updated_at INTEGER);
    CREATE TABLE organizations(id TEXT PRIMARY KEY,name TEXT,owner_user_id TEXT,updated_by_user_id TEXT,created_at INTEGER,updated_at INTEGER);
    CREATE TABLE bankster_migration_runs(id TEXT PRIMARY KEY,source_version INTEGER,source_digest TEXT,status TEXT,row_counts TEXT,imported_at INTEGER);
    CREATE TABLE organization_memberships(id TEXT PRIMARY KEY,organization_id TEXT,user_id TEXT,role TEXT,invited_by_user_id TEXT,joined_at INTEGER,updated_by_user_id TEXT,created_at INTEGER,deleted_at INTEGER,deleted_by_user_id TEXT,UNIQUE(organization_id,user_id));
    CREATE TABLE organization_invitations(id TEXT PRIMARY KEY,organization_id TEXT,token_hash TEXT,role TEXT,created_by_user_id TEXT,created_at INTEGER,expires_at INTEGER,accepted_at INTEGER,accepted_by_user_id TEXT,revoked_at INTEGER,revoked_by_user_id TEXT);
    CREATE TABLE organization_audit_events(id TEXT PRIMARY KEY,organization_id TEXT,actor_user_id TEXT,event_type TEXT,subject_type TEXT,subject_id TEXT,metadata TEXT,created_at INTEGER);
    CREATE TABLE business_customers(id TEXT,organization_id TEXT,name TEXT,email TEXT,deleted_at INTEGER,updated_by_user_id TEXT,deleted_by_user_id TEXT,created_by_user_id TEXT);
    CREATE TABLE business_invoices(id TEXT,organization_id TEXT,customer_id TEXT,created_by_user_id TEXT,status TEXT,voided_by_user_id TEXT);
    INSERT INTO app_users VALUES ('tg_42','telegram:42',0,0);
    INSERT INTO organizations VALUES ('fixture-a','A','tg_42',NULL,0,0);
    INSERT INTO bankster_migration_runs VALUES ('fixture-a',1,'fixture','complete','{}',0);
    INSERT INTO organization_memberships(id,organization_id,user_id,role) VALUES ('fixture-a:tg_42','fixture-a','tg_42','owner');`);
  assert.equal((await install()).installed,17);
  const baseline = await scoped(snapshot);
  assert.deepEqual(source(), baseline);
  const invite=async role=>(await write('b2bInvitations','POST',{organizationId:org,role})).data;
  async function race(route,method,body,change,status){
    const run=db.run;
    local.exec('BEGIN');
    try {
      let changed=false;
      db.run=(sql,args)=>{
        if(sql.startsWith('UPDATE ')){local.exec(change);changed=true;}
        return run(sql,args);
      };
      assert.equal((await write(route,method,body)).status,status);
      assert.ok(changed);
    } finally {db.run=run;local.exec('ROLLBACK');}
  }
  const active=await invite('viewer'), cancelled=await invite('accountant');
  await race('b2bInvitations','DELETE',{invitationId:cancelled.id},"UPDATE organization_invitations SET revoked_at=unixepoch(),revoked_by_user_id='tg_42' WHERE role='accountant'",409);
  assert.equal((await write('b2bInvitations','DELETE',{invitationId:cancelled.id})).data.revoked,true);
  const accept=token=>write('b2bAcceptInvitation','POST',{token},43);
  assert.equal((await accept(cancelled.token)).status,404);
  assert.equal((await accept(active.token)).data.role,'viewer');
  assert.equal((await accept(active.token)).status,404);
  assert.equal((await write('b2bMembers','PATCH',{userId:member,role:'accountant'},43)).status,403);
  const removeTarget="UPDATE organization_memberships SET deleted_at=unixepoch(),deleted_by_user_id='tg_42' WHERE user_id='tg_43'";
  await race('b2bMembers','PATCH',{userId:member,role:'accountant'},removeTarget,409);
  await race('b2bMembers','DELETE',{userId:member},removeTarget,404);
  await race('b2bTransferOwnership','POST',{targetUserId:member},removeTarget,409);
  await race('b2bMembers','PATCH',{userId:member,role:'accountant'},"UPDATE organization_memberships SET role='viewer',updated_by_user_id='tg_42' WHERE user_id='tg_42'",409);
  assert.equal((await write('b2bMembers','PATCH',{userId:member,role:'accountant'})).data.role,'accountant');
  assert.equal((await write('b2bTransferOwnership','POST',{targetUserId:member})).data.transferred,true);
  assert.equal((await write('b2bTransferOwnership','POST',{targetUserId:member})).status,403);
  assert.equal((await write('b2bMembers','DELETE',{userId:owner},43)).data.removed,true);
  assert.equal((await write('b2bMembers','DELETE',{userId:owner},43)).status,404);
  const target=source();
  assert.equal(target[3].length,10);
  const invitations=db.all('SELECT id,token_hash,role,expires_at FROM organization_invitations WHERE organization_id=:org',{':org':org});
  // Only this disposable DB has an archive. Preserve SQLite's original sequence,
  // event IDs and payloads, without replacing the PostgreSQL audit history.
  await pg.exec(`CREATE TABLE fixture_source_audit (organization_id text, seq integer, id text, payload text NOT NULL,
    PRIMARY KEY (organization_id,seq), UNIQUE(organization_id,id));
    ALTER TABLE fixture_source_audit ENABLE ROW LEVEL SECURITY;
    CREATE POLICY fixture_scope ON fixture_source_audit TO bankster_runtime USING (organization_id=current_setting('app.current_organization_id',true));
    GRANT SELECT, INSERT ON fixture_source_audit TO bankster_runtime;`);
  const readOriginals = ()=>local.prepare('SELECT rowid AS seq,* FROM organization_audit_events WHERE organization_id=? ORDER BY rowid').all(org)
    .map(row=>({seq:row.seq,id:row.id,payload:JSON.stringify(row)}));
  const originals=readOriginals();
  const archive = tx=>rows(tx,'SELECT seq,id,payload FROM fixture_source_audit WHERE organization_id=$1 ORDER BY seq',[org]);
  const native = tx=>rows(tx,`SELECT id, organization_id, actor_user_id, event_type, subject_type, subject_id, metadata,
      (extract(epoch FROM created_at)*1000000)::bigint::text AS time_us FROM organization_audit_events WHERE organization_id=$1 ORDER BY id COLLATE "C"`,[org]);
  await pg.exec(`INSERT INTO organization_audit_events(id,organization_id,actor_user_id,event_type,subject_type,subject_id,metadata,created_at)
    VALUES ('prior','fixture-a','tg_42','organization.created','organization','fixture-a','{}','2026-01-01 00:00:00.123456+00')`);
  const before = await scoped(native);
  assert.equal(before[0].time_us,'1767225600123456');
  const prior = await scoped(snapshot);
  const added=events=>{
    assert.deepEqual(events.filter(e=>e.id==='prior'),before);
    return events.filter(e=>e.id!=='prior');
  };
  function compareJournals(events, sourceEvents=originals) {
    const parsed=sourceEvents.map(entry=>JSON.parse(entry.payload));
    const expected=[
      [owner,'member.invitation_created','invitation',active.id,{role:'viewer'}],
      [owner,'member.invitation_created','invitation',cancelled.id,{role:'accountant'}],
      [owner,'member.invitation_revoked','invitation',cancelled.id,{}],
      [member,'member.added','member',member,{role:'viewer'}],
      [member,'member.invitation_accepted','invitation',active.id,{role:'viewer'}],
      [owner,'member.role_changed','member',member,{previousRole:'viewer',role:'accountant'}],
      [owner,'member.role_changed','member',owner,{previousRole:'owner',role:'admin'}],
      [owner,'member.role_changed','member',member,{previousRole:'accountant',role:'owner'}],
      [owner,'organization.ownership_transferred','organization',org,{previousOwnerUserId:owner,newOwnerUserId:member}],
      [member,'member.removed','member',owner,{}]
    ];
    const fields=e=>[e.actor_user_id,e.event_type,e.subject_type,e.subject_id,e.metadata];
    assert.deepEqual(parsed.map(e=>fields({...e,metadata:JSON.parse(e.metadata)})),expected,'source semantics');
    for (const [i,e] of parsed.entries()) {
      assert.equal(e.organization_id,org); assert.equal(e.id,sourceEvents[i].id); assert.equal(e.seq,i+1);
      assert.ok(Number.isSafeInteger(e.created_at) && e.created_at>0 && (!i || e.created_at>=parsed[i-1].created_at));
    }
    const mapped=expected.slice(0,3);
    for (const i of [0,1]) mapped[i][4]={...mapped[i][4],expires_at:new Date(invitations.find(x=>x.id===mapped[i][3]).expires_at*1000).toISOString()};
    mapped.push([member,'member.invitation_accepted','membership',member,{role:'viewer'}],
      [owner,'member.role_updated','membership',member,{previous_role:'viewer',new_role:'accountant'}],
      [owner,'organization.ownership_transferred','organization',org,{previous_owner_user_id:owner,new_owner_user_id:member}],
      [member,'member.removed','membership',owner,{}]);
    assert.equal(events.length,7);
    for(const entry of events){
      const idx=mapped.findIndex(x=>x[1]===entry.event_type && x[3]===entry.subject_id);
      assert.ok(idx>=0); assert.deepEqual(fields(entry),mapped.splice(idx,1)[0],'native semantics');
    }
    assert.equal(mapped.length,0);
  }
  const replay=(mode='strict')=>scoped(async tx=>{
    const audit=async (actor,event,type,id,meta={})=>tx.query('INSERT INTO organization_audit_events(id,organization_id,actor_user_id,event_type,subject_type,subject_id,metadata) VALUES (gen_random_uuid(),$1,$2,$3,$4,$5,$6)',[org,actor,event,type,id,meta]);
    assert.deepEqual(readOriginals(),originals,'source audit drift');
    const current=await snapshot(tx);
    if(mode==='conflict') await pg.other.exec("UPDATE organizations SET name='concurrent' WHERE id='fixture-a'");
    const stored=await archive(tx);
    if(stored.length){
      assert.deepEqual(stored,originals,'archive drift');
      assert.deepEqual(await native(tx),committedNative,'native drift');
      assert.deepEqual(current,committed,'target drift after replay');
      return 'already-applied';
    }
    assert.deepEqual(current,prior,'target diverged');
    assert.deepEqual(await native(tx),before);
    assert.deepEqual(source(),target,'source changed');
    for(const i of invitations){
      await tx.query('INSERT INTO organization_invitations(id,organization_id,token_hash,role,created_by_user_id,expires_at) VALUES ($1,$2,$3,$4,$5,to_timestamp($6))',[i.id,org,i.token_hash,i.role,owner,i.expires_at]);
      await audit(owner,'member.invitation_created','invitation',i.id,{role:i.role,expires_at:new Date(i.expires_at*1000).toISOString()});
    }
    await tx.query('UPDATE organization_invitations SET revoked_at=now() WHERE id=$1 AND organization_id=$2',[cancelled.id,org]);
    await audit(owner,'member.invitation_revoked','invitation',cancelled.id);
    const acceptPG=i=>rows(tx,'SELECT * FROM public.accept_organization_invitation($1,$2)',[43,i.token_hash]);
    assert.deepEqual(await acceptPG(invitations.find(i=>i.id===cancelled.id)),[]);
    const first=invitations.find(i=>i.id===active.id);
    assert.deepEqual(await acceptPG(first),[{organization_id:org,role:'viewer'}]);
    assert.deepEqual(await acceptPG(first),[]);
    assert.equal((await rows(tx,'SELECT role FROM public.update_organization_member_role($1,$2,$3,$4)',[org,owner,member,'accountant']))[0].role,'accountant');
    assert.equal((await rows(tx,'SELECT public.transfer_organization_ownership($1,$2,$3) AS ok',[org,owner,member]))[0].ok,true);
    assert.equal((await rows(tx,"DELETE FROM organization_memberships WHERE organization_id=$1 AND user_id=$2 AND role<>'owner' RETURNING user_id",[org,owner])).length,1);
    await audit(member,'member.removed','membership',owner);
    const result=await snapshot(tx);
    assert.deepEqual(result.slice(0,3),target.slice(0,3));
    assert.deepEqual(result[3].filter(e=>e.event_type!=='organization.created').map(e=>e.event_type).sort(),['member.invitation_accepted','member.invitation_created','member.invitation_created','member.invitation_revoked','member.removed','member.role_updated','organization.ownership_transferred']);
    assert.equal(result[3].length,8);
    assert.deepEqual(await rows(tx,'SELECT id,auth_subject FROM app_users WHERE id=$1',[member]),[{id:member,auth_subject:'telegram:43'}]);
    assert.deepEqual(await rows(tx,'SELECT user_id FROM organization_memberships WHERE organization_id=$1 AND user_id=$2',[org,owner]),[]);
    // Even after reproducing the API audit writes, PG emits different event
    // IDs and shapes from the SQLite triggers. Do not silently drop events.
    assert.notDeepEqual(result[3],target[3]);
    const events=added(await native(tx));
    compareJournals(events);
    if(mode==='corrupt') {
      const bad=structuredClone(originals);
      const row=JSON.parse(bad[6].payload);row.metadata='{}';bad[6].payload=JSON.stringify(row);
      compareJournals(events,bad);
    }
    if(mode==='strict') throw Error('audit parity blocked');
    for(const entry of originals){
      await tx.query('INSERT INTO fixture_source_audit VALUES ($1,$2,$3,$4)',[org,entry.seq,entry.id,entry.payload]);
      if(mode==='interrupt' && entry.seq===5) throw Error('archive interrupted');
    }
    assert.deepEqual(await archive(tx),originals);
    return result;
  });
  let committed, committedNative;
  local.exec('BEGIN; UPDATE organization_audit_events SET created_at=created_at+1 WHERE rowid=1');
  await assert.rejects(replay('archive'),/source audit drift/);
  local.exec('ROLLBACK');
  await assert.rejects(replay('corrupt'),/source semantics/);
  assert.deepEqual(await scoped(native),before);
  await assert.rejects(replay(),/audit parity blocked/);
  assert.deepEqual(await rows(pg,'SELECT id FROM app_users WHERE id=$1',[member]),[]);
  assert.deepEqual(await scoped(snapshot),prior);
  await assert.rejects(replay(),/audit parity blocked/);
  assert.deepEqual(await scoped(snapshot),prior);
  await assert.rejects(replay('interrupt'),/archive interrupted/);
  assert.deepEqual(await scoped(snapshot),prior);
  assert.deepEqual(await scoped(archive),[]);
  if(pg.other){
    await assert.rejects(replay('conflict'),e=>e.code==='40001');
    assert.equal((await rows(pg,"SELECT name FROM organizations WHERE id='fixture-a'"))[0].name,'concurrent');
    assert.deepEqual(await scoped(native),before);
    assert.deepEqual(await scoped(archive),[]);
    await pg.exec("UPDATE organizations SET name='A' WHERE id='fixture-a'");
    console.log('PASS concurrent organization change preserved, replay rolled back');
  }
  committed=await replay('archive');
  committedNative=await scoped(native);
  compareJournals(added(committedNative));
  await pg.exec("UPDATE organization_audit_events SET created_at=created_at+interval '1 microsecond' WHERE event_type='member.removed'");
  await assert.rejects(replay('archive'),/native drift/);
  await pg.exec("UPDATE organization_audit_events SET created_at=created_at-interval '1 microsecond' WHERE event_type='member.removed'");
  assert.deepEqual(await scoped(archive),originals);
  assert.deepEqual(await scoped(snapshot),committed);
  assert.equal(await replay('archive'),'already-applied');
  await assert.rejects(scoped(tx=>tx.exec('DELETE FROM fixture_source_audit')),e=>e.code==='42501');
  assert.deepEqual(await scoped(archive),originals);
  await pg.exec("UPDATE fixture_source_audit SET payload='changed' WHERE seq=1");
  await assert.rejects(replay('archive'),/archive drift/);
  console.log('PASS team: 10 -> 7 semantic groups, tampered role rejected, exact native drift detected');
  console.log('PASS isolated archive: all 10 originals preserved beside 7 native events; interrupted transaction rolled back, retry safe, delete denied, drift detected');
  console.log('PASS 17 native triggers, role restrictions, one-use invitation, revocation, ownership and removal; visible state matched; 10 vs 7 audit events blocked commit twice');
} finally {local.close();await pg.close()}
