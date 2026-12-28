// Run only in the disposable cluster created by run-local-postgres.sh.
import assert from 'node:assert/strict';
import { setupTeam } from './team-setup.mjs';
import { DatabaseSync } from 'node:sqlite';
import { registerHooks } from 'node:module';
import { writeB2BToSQLite } from '../../tgcloud/lib/bankster-sqlite-b2b-write.js';
async function openFixture() {
  assert.ok(['seed','resume','verify'].includes(process.argv[2]));
  const host=process.env.PGHOST;
  assert.match(host,/^\/tmp\/bankster-pg\.[A-Za-z0-9]{8}$/);
  const {default: postgres}=await import('postgres');
  const connect=()=>postgres({host,database:'fixture_restart',user:'postgres',ssl:false,max:1,prepare:false});
  const sql=connect();
  const adapter=conn=>({query:async(q,p=[])=>({rows:[...await conn.unsafe(q,p)]}),exec:q=>conn.unsafe(q)});
  return {...adapter(sql),transaction:fn=>sql.begin('isolation level serializable',tx=>fn(adapter(tx))),close:()=>sql.end()};
}
const pg = await openFixture();
const local = new DatabaseSync(process.env.PGHOST+'/team-source.sqlite');
const db = Object.fromEntries(['get','all','run'].map(op => [op, (sql,args={}) => {
  const stmt = local.prepare(sql);
  return op==='run' && sql.includes('RETURNING') ? {rows:stmt.all(args)} : stmt[op](args);
}]));
const hook = registerHooks({resolve(s,c,next){return s==='sdk' ? {shortCircuit:true,url:'data:text/javascript,export const db=globalThis.fixtureDB'} : next(s,c)}});
globalThis.fixtureDB = db;
const { default: install } = await import('../../tgcloud/tasks/installBanksterB2BTriggers.js');
hook.deregister(); delete globalThis.fixtureDB;
const phase=process.argv[2], orgs=['fixture-a','fixture-b'];
const scoped=(org,fn)=>pg.transaction(async tx=>{
  await tx.exec('SET LOCAL ROLE bankster_runtime');
  await tx.query("SELECT set_config('app.current_organization_id',$1,true)",[org]);
  return fn(tx);
});
const read=async(tx,sql,args=[]) => (await tx.query(sql,args)).rows;
const write=(org,route,method,body,telegramUserId=42)=>writeB2BToSQLite({route,method,body,telegramUserId,db,query:{organizationId:org}});
const source=org=>['organization_memberships','organization_invitations','organization_audit_events'].map(t=>local.prepare(`SELECT rowid AS seq,* FROM ${t} WHERE organization_id=? ORDER BY rowid`).all(org));
const state=async(tx,org)=>Promise.all(['organization_memberships','organization_invitations','organization_audit_events'].map(t=>read(tx,`SELECT row_to_json(t)::text AS row FROM ${t} t WHERE organization_id=$1 ORDER BY 1`,[org])));
const verify=async(tx,org)=>{
  const [receipt]=await read(tx,'SELECT original,applied FROM fixture_receipts WHERE organization_id=$1',[org]);
  assert.ok(receipt,'missing receipt');
  assert.equal(receipt.original,JSON.stringify(source(org)),'source drift');
  assert.equal((await read(tx,"SELECT auth_subject FROM app_users WHERE id='tg_43'"))[0].auth_subject,'telegram:43');
  assert.equal(receipt.applied,JSON.stringify(await state(tx,org)),'target drift');
  assert.deepEqual(await read(tx,'SELECT organization_id FROM fixture_receipts'),[{organization_id:org}]);
  assert.deepEqual(await read(tx,'SELECT organization_id FROM organization_memberships WHERE organization_id<>$1',[org]),[]);
  assert.deepEqual(await read(tx,'SELECT organization_id FROM organization_audit_events WHERE organization_id<>$1',[org]),[]);
  return 'already-applied';
};
async function replay(org,interrupt=false){
  return scoped(org,async tx=>{
    const prior=await read(tx,'SELECT organization_id FROM fixture_receipts WHERE organization_id=$1',[org]);
    if(prior.length) return verify(tx,org);
    const [members,invites,events]=source(org);
    const roles=org===orgs[0]?['viewer','accountant']:['admin'];
    assert.deepEqual(invites.map(i=>i.role),roles);
    assert.deepEqual(events.map(e=>e.event_type),roles.length===2?['member.invitation_created','member.added','member.invitation_accepted','member.removed','member.invitation_created','member.role_changed','member.invitation_accepted']:['member.invitation_created','member.added','member.invitation_accepted']);
    const user=members.find(m=>m.user_id==='tg_43');
    assert.equal(user.role,roles.at(-1));
    assert.equal(user.deleted_by_user_id,null);
    assert.equal(user.invited_by_user_id,'tg_42');
    assert.equal(user.joined_at,invites.at(-1).accepted_at);
    assert.equal(members.length,2);
    const first=invites[0], second=invites[1];
    const expected=[['tg_42',first.id,{role:first.role}],['tg_43','tg_43',{role:first.role}],['tg_43',first.id,{role:first.role}]];
    if(second) expected.push(['tg_42','tg_43',{}],['tg_42',second.id,{role:second.role}],['tg_43','tg_43',{previousRole:first.role,role:second.role}],['tg_43',second.id,{role:second.role}]);
    assert.deepEqual(events.map(e=>[e.actor_user_id,e.subject_id,JSON.parse(e.metadata)]),expected);
    assert.ok(events.every(e=>e.organization_id===org && e.created_at>0));
    assert.equal(members.find(m=>m.user_id==='tg_43').deleted_at,null);
    assert.deepEqual(await state(tx,org).then(s=>s.map(x=>x.length)),[1,0,0]);
    const audit=(event,type,id,meta={})=>tx.query('INSERT INTO organization_audit_events(id,organization_id,actor_user_id,event_type,subject_type,subject_id,metadata) VALUES (gen_random_uuid(),$1,$2,$3,$4,$5,$6)',[org,'tg_42',event,type,id,meta]);
    for(const [idx,i] of invites.entries()){
      assert.equal(i.accepted_by_user_id,'tg_43');assert.equal(i.created_by_user_id,'tg_42');
      await tx.query('INSERT INTO organization_invitations(id,organization_id,token_hash,role,created_by_user_id,expires_at) VALUES ($1,$2,$3,$4,$5,to_timestamp($6))',[i.id,org,i.token_hash,i.role,'tg_42',i.expires_at]);
      await audit('member.invitation_created','invitation',i.id,{role:i.role,expires_at:new Date(i.expires_at*1000).toISOString()});
      const accept=()=>read(tx,'SELECT * FROM public.accept_organization_invitation($1,$2)',[43,i.token_hash]);
      assert.deepEqual(await accept(),[{organization_id:org,role:i.role}]);
      assert.deepEqual(await accept(),[]);
      if(idx===0 && roles.length===2){
        assert.equal((await read(tx,"DELETE FROM organization_memberships WHERE organization_id=$1 AND user_id='tg_43' RETURNING user_id",[org])).length,1);
        await audit('member.removed','membership','tg_43');
      }
    }
    const final=await state(tx,org);
    assert.deepEqual(final.map(x=>x.length),[2,roles.length,roles.length===2?5:2]);
    assert.deepEqual(await read(tx,"SELECT role,invited_by_user_id FROM organization_memberships WHERE organization_id=$1 AND user_id='tg_43'",[org]),[{role:roles.at(-1),invited_by_user_id:'tg_42'}]);
    await tx.query('INSERT INTO fixture_receipts VALUES ($1,$2,$3)',[org,JSON.stringify([members,invites,events]),JSON.stringify(final)]);
    if(interrupt) process.exit(73); // Simulated process loss after receipt insertion, before COMMIT.
    return 'applied';
  });
}
try {
  if(phase==='seed'){
    await setupTeam(pg,local,install);
    await pg.exec(`BEGIN; INSERT INTO organizations(id,name,owner_user_id) VALUES ('fixture-b','B','tg_42');
      INSERT INTO organization_memberships(organization_id,user_id,role) VALUES ('fixture-b','tg_42','owner'); COMMIT;
      CREATE TABLE fixture_receipts(organization_id text PRIMARY KEY,original text NOT NULL,applied text NOT NULL);
      ALTER TABLE fixture_receipts ENABLE ROW LEVEL SECURITY;
      CREATE POLICY scoped_receipts ON fixture_receipts TO bankster_runtime USING (organization_id=current_setting('app.current_organization_id',true));
      GRANT SELECT,INSERT ON fixture_receipts TO bankster_runtime;`);
    local.exec(`INSERT INTO bankster_migration_runs VALUES ('fixture-b',1,'fixture','importing','{}',0);
      INSERT INTO organizations VALUES ('fixture-b','B','tg_42',NULL,0,0);
      INSERT INTO organization_memberships(id,organization_id,user_id,role) VALUES ('fixture-b:tg_42','fixture-b','tg_42','owner');
      UPDATE bankster_migration_runs SET status='complete' WHERE id='fixture-b';`);
    const invite=async(org,role)=>{
      const {data}=await write(org,'b2bInvitations','POST',{organizationId:org,role});
      const accept=()=>write(org,'b2bAcceptInvitation','POST',{token:data.token},43);
      assert.equal((await accept()).data.role,role);assert.equal((await accept()).status,404);
    };
    await invite(orgs[0],'viewer');await invite(orgs[1],'admin');
    assert.equal((await write(orgs[0],'b2bMembers','DELETE',{userId:'tg_43'})).data.removed,true);
    await invite(orgs[0],'accountant');
    local.exec("BEGIN; UPDATE organization_audit_events SET actor_user_id='tg_43' WHERE organization_id='fixture-a' AND event_type='member.removed'");
    await assert.rejects(replay(orgs[0]),/Expected values to be strictly deep-equal/);
    local.exec('ROLLBACK');
    assert.equal(await replay(orgs[0]),'applied');
    console.log('PASS seed: reinvited removed member, A committed, interrupting B');
    await replay(orgs[1],true);
    assert.fail('expected process loss');
  } else if(phase==='resume'){
    assert.equal(await replay(orgs[0]),'already-applied');
    assert.deepEqual(await scoped(orgs[1],tx=>state(tx,orgs[1]).then(s=>s.map(x=>x.length))),[1,0,0]);
    assert.deepEqual(await scoped(orgs[1],tx=>read(tx,'SELECT organization_id FROM fixture_receipts')),[]);
    assert.equal(await replay(orgs[1]),'applied');
    await assert.rejects(scoped(orgs[0],tx=>tx.query('INSERT INTO fixture_receipts VALUES ($1,$2,$3)',[orgs[1],'x','y'])),e=>e.code==='42501');
    await assert.rejects(scoped(orgs[0],tx=>tx.query('DELETE FROM fixture_receipts')),e=>e.code==='42501');
    assert.equal((await read(pg,"SELECT count(*)::int AS n FROM app_users WHERE auth_subject='telegram:43'"))[0].n,1);
    console.log('PASS fresh process: A skipped, B applied once');
  } else {
    for(const org of orgs) assert.equal(await replay(org),'already-applied');
    await pg.exec("UPDATE organization_audit_events SET created_at=created_at+interval '1 microsecond' WHERE organization_id='fixture-a'");
    await assert.rejects(replay(orgs[0]),/target drift/);
    assert.equal(await replay(orgs[1]),'already-applied');
    local.exec("UPDATE organization_audit_events SET created_at=created_at+1 WHERE organization_id='fixture-b'");
    await assert.rejects(replay(orgs[1]),/source drift/);
    console.log('PASS second restart: independent receipts, no duplicates, rejected source and target drift');
  }
} finally {local.close();await pg.close()}
