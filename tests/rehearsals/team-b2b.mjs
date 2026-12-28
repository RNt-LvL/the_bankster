// Offline fixture, same invocation as reverse-b2b.mjs. No production connections.
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { registerHooks } from 'node:module';
import { writeB2BToSQLite } from '../../tgcloud/lib/bankster-sqlite-b2b-write.js';
const { PGlite } = await import(process.argv[2]);
const pg = new PGlite(), local = new DatabaseSync(':memory:');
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
  const active=await invite('viewer'), cancelled=await invite('accountant');
  assert.equal((await write('b2bInvitations','DELETE',{invitationId:cancelled.id})).data.revoked,true);
  const accept=token=>write('b2bAcceptInvitation','POST',{token},43);
  assert.equal((await accept(cancelled.token)).status,404);
  assert.equal((await accept(active.token)).data.role,'viewer');
  assert.equal((await accept(active.token)).status,404);
  assert.equal((await write('b2bMembers','PATCH',{userId:member,role:'accountant'},43)).status,403);
  assert.equal((await write('b2bMembers','PATCH',{userId:member,role:'accountant'})).data.role,'accountant');
  assert.equal((await write('b2bTransferOwnership','POST',{targetUserId:member})).data.transferred,true);
  assert.equal((await write('b2bTransferOwnership','POST',{targetUserId:member})).status,403);
  assert.equal((await write('b2bMembers','DELETE',{userId:owner},43)).data.removed,true);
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
  const originals = local.prepare('SELECT rowid AS seq,* FROM organization_audit_events WHERE organization_id=? ORDER BY rowid').all(org)
    .map(row=>({seq:row.seq,id:row.id,payload:JSON.stringify(row)}));
  const archive = tx=>rows(tx,'SELECT seq,id,payload FROM fixture_source_audit WHERE organization_id=$1 ORDER BY seq',[org]);
  const replay=(mode='strict')=>scoped(async tx=>{
    const audit=async (actor,event,type,id,meta={})=>tx.query('INSERT INTO organization_audit_events(id,organization_id,actor_user_id,event_type,subject_type,subject_id,metadata) VALUES (gen_random_uuid(),$1,$2,$3,$4,$5,$6)',[org,actor,event,type,id,meta]);
    const current=await snapshot(tx);
    const stored=await archive(tx);
    if(stored.length){
      assert.deepEqual(stored,originals,'archive drift');
      assert.deepEqual(current,committed,'target drift after replay');
      return 'already-applied';
    }
    assert.deepEqual(current,baseline,'target diverged');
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
    assert.deepEqual(result[3].map(e=>e.event_type).sort(),['member.invitation_accepted','member.invitation_created','member.invitation_created','member.invitation_revoked','member.removed','member.role_updated','organization.ownership_transferred']);
    assert.equal(result[3].length,7);
    assert.deepEqual(await rows(tx,'SELECT id,auth_subject FROM app_users WHERE id=$1',[member]),[{id:member,auth_subject:'telegram:43'}]);
    assert.deepEqual(await rows(tx,'SELECT user_id FROM organization_memberships WHERE organization_id=$1 AND user_id=$2',[org,owner]),[]);
    // Even after reproducing the API audit writes, PG emits different event
    // IDs and shapes from the SQLite triggers. Do not silently drop events.
    assert.notDeepEqual(result[3],target[3]);
    if(mode==='strict') throw Error('audit parity blocked');
    for(const entry of originals){
      await tx.query('INSERT INTO fixture_source_audit VALUES ($1,$2,$3,$4)',[org,entry.seq,entry.id,entry.payload]);
      if(mode==='interrupt' && entry.seq===5) throw Error('archive interrupted');
    }
    assert.deepEqual(await archive(tx),originals);
    return result;
  });
  let committed;
  await assert.rejects(replay(),/audit parity blocked/);
  assert.deepEqual(await rows(pg,'SELECT id FROM app_users WHERE id=$1',[member]),[]);
  assert.deepEqual(await scoped(snapshot),baseline);
  await assert.rejects(replay(),/audit parity blocked/);
  assert.deepEqual(await scoped(snapshot),baseline);
  await assert.rejects(replay('interrupt'),/archive interrupted/);
  assert.deepEqual(await scoped(snapshot),baseline);
  assert.deepEqual(await scoped(archive),[]);
  committed=await replay('archive');
  assert.deepEqual(await scoped(archive),originals);
  assert.deepEqual(await scoped(snapshot),committed);
  assert.equal(await replay('archive'),'already-applied');
  await assert.rejects(scoped(tx=>tx.exec('DELETE FROM fixture_source_audit')),e=>e.code==='42501');
  assert.deepEqual(await scoped(archive),originals);
  await pg.exec("UPDATE fixture_source_audit SET payload='changed' WHERE seq=1");
  await assert.rejects(replay('archive'),/archive drift/);
  console.log('PASS isolated archive: all 10 originals preserved beside 7 native events; interrupted transaction rolled back, retry safe, delete denied, drift detected');
  console.log('PASS 17 native triggers, role restrictions, one-use invitation, revocation, ownership and removal; visible state matched; 10 vs 7 audit events blocked commit twice');
} finally {local.close();await pg.close()}
