// Disposable cluster only. Never accept a database URL or a remote host.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync,writeFileSync,existsSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import postgres from 'postgres';
export const phase=process.argv[3];
const host=process.env.PGHOST;
assert.match(host,/^\/tmp\/bankster-pg\.[A-Za-z0-9]{8}$/);
assert.ok(['seed','recover','resume','verify'].includes(phase));
const sql=postgres({host,database:'fixture_dual',user:'postgres',ssl:false,max:1,prepare:false});
export const pg={exec:q=>sql.unsafe(q),query:async q=>({rows:[...await sql.unsafe(q)]}),close:()=>sql.end()};
export const local=new DatabaseSync(host+'/dual.sqlite');
const digest=value=>createHash('sha256').update(value).digest('hex');
const receipt=host+'/dual-receipt.json';
const ops=['INSERT','UPDATE','DELETE'];
const pgTrigger=table=>`CREATE TRIGGER fixture_freeze BEFORE INSERT OR UPDATE OR DELETE OR TRUNCATE ON public.${table} FOR EACH STATEMENT EXECUTE FUNCTION fixture_stop()`;
const sqliteTrigger=(table,op)=>`CREATE TRIGGER freeze_${table}_${op} BEFORE ${op} ON ${table} BEGIN SELECT RAISE(ABORT,'FROZEN'); END`;
export async function exercise({shared,schema,compare,sourceSnapshot,controls}) {
  const names=Object.keys(schema);
  const check=async()=>{
    const triggers=(await pg.query("SELECT c.relname AS name,t.tgenabled AS enabled,pg_get_triggerdef(t.oid) AS definition FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid WHERE tgname='fixture_freeze' ORDER BY 1")).rows;
    assert.deepEqual(triggers.map(t=>t.name),shared);
    assert.ok(triggers.every(t=>t.enabled==='O' && t.definition.includes('fixture_stop()')));
    const localTriggers=local.prepare("SELECT sql FROM sqlite_master WHERE type='trigger' ORDER BY sql").all().map(row=>row.sql);
    assert.deepEqual(localTriggers,names.flatMap(n=>ops.map(op=>sqliteTrigger(n,op))).sort());
    const writer=new DatabaseSync(host+'/dual.sqlite');
    try {
      for(const table of names) for(const statement of [`INSERT INTO ${table} DEFAULT VALUES`,`UPDATE ${table} SET ${schema[table][0]}=NULL`,`DELETE FROM ${table}`]) assert.throws(()=>writer.exec(statement),/FROZEN/);
    } finally {writer.close()}
    for(const table of shared) {
      await assert.rejects(pg.exec(`DELETE FROM public.${table} WHERE false`),/FROZEN/);
      await compare(table);
    }
    for(const [table,values] of Object.entries(controls)) assert.deepEqual(local.prepare(`SELECT * FROM ${table}`).all().map(row=>Object.values(row)),[values]);
    const snapshot=await sourceSnapshot();
    return {source:digest(snapshot),barriers:digest(JSON.stringify(triggers)),local:digest(JSON.stringify(names.map(n=>local.prepare(`SELECT * FROM ${n} ORDER BY rowid`).all())))};
  };
  if(phase==='seed'){
    writeFileSync(host+'/dual-baseline',digest(await sourceSnapshot()),{flag:'wx',mode:0o600,flush:true});
    await pg.exec(`BEGIN; CREATE FUNCTION fixture_stop() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'FROZEN'; END $$; ${shared.map(pgTrigger).join(';')}; COMMIT`);
    process.exit(76);
  }
  if(phase==='recover'){
    assert.equal(existsSync(receipt),false);
    await assert.rejects(pg.exec("UPDATE business_customers SET name='late'"),/FROZEN/);
    assert.equal(local.prepare("SELECT count(*) AS n FROM sqlite_master WHERE type='trigger'").get().n,0);
    local.exec('BEGIN IMMEDIATE');
    for(const table of names) for(const op of ops) local.exec(sqliteTrigger(table,op));
    local.exec('COMMIT');
    local.exec("BEGIN; DROP TRIGGER freeze_business_customers_UPDATE; UPDATE business_customers SET name='drift'");
    await assert.rejects(check());
    local.exec('ROLLBACK');
    const snapshot=await check();
    assert.equal(snapshot.source,readFileSync(host+'/dual-baseline','utf8'));
    writeFileSync(receipt,JSON.stringify(snapshot),{flag:'wx',mode:0o600,flush:true});
    console.log('PASS partial freeze recovered only after checking PostgreSQL barrier and both stores');
    console.log('PASS both stores frozen: 18 shared tables, 2 SQLite controls, 60 SQLite barriers; 2 PG auth tables excluded');
    process.exit(74);
  }
  const recorded=JSON.parse(readFileSync(receipt,'utf8'));
  if(phase==='resume'){
    assert.deepEqual(await check(),recorded);
    await pg.exec("INSERT INTO telegram_auth_sessions(session_id,telegram_user_id,expires_at,revoked_at) VALUES ('00000000-0000-4000-8000-000000000001',42,now()+interval '1 hour',now())");
    await pg.exec("INSERT INTO telegram_initdata_replays(signature_hash,expires_at) VALUES (repeat('f',64),now()+interval '1 hour')");
    await pg.exec("BEGIN; ALTER TABLE business_customers DISABLE TRIGGER fixture_freeze; UPDATE business_customers SET updated_at=updated_at+interval '1 microsecond'; ALTER TABLE business_customers ENABLE TRIGGER fixture_freeze");
    assert.notEqual(digest(await sourceSnapshot()),recorded.source);
    for(const table of shared) await compare(table);
    await pg.exec('ROLLBACK');
    await pg.exec('BEGIN; ALTER TABLE business_customers DISABLE TRIGGER fixture_freeze');
    await assert.rejects(check());
    await pg.exec('ROLLBACK');
    local.exec('BEGIN; DROP TRIGGER freeze_business_customers_UPDATE');
    await assert.rejects(check());
    local.exec('ROLLBACK');
    assert.deepEqual(await check(),recorded);
    console.log('PASS restart: both stores unchanged; missing barriers rejected, auth replay still writable');
    await pg.exec(`BEGIN; ${shared.map(n=>`DROP TRIGGER fixture_freeze ON public.${n}`).join(';')}; COMMIT`);
    process.exit(75);
  }
  for (const name of ['telegram_auth_sessions','telegram_initdata_replays']) {
    assert.equal((await pg.query(`SELECT count(*)::int AS n FROM ${name}`)).rows[0].n,1);
    assert.equal(local.prepare('SELECT count(*) AS n FROM sqlite_master WHERE name=?').get(name).n,0);
  }
  assert.equal((await pg.query("SELECT count(*)::int AS n FROM pg_trigger WHERE tgname='fixture_freeze'")).rows[0].n,0);
  assert.throws(()=>local.exec('DELETE FROM business_customers'),/FROZEN/);
  assert.deepEqual(local.prepare("SELECT sql FROM sqlite_master WHERE type='trigger' ORDER BY sql").all().map(row=>row.sql),names.flatMap(n=>ops.map(op=>sqliteTrigger(n,op))).sort());
  assert.equal(digest(await sourceSnapshot()),recorded.source);
  for(const name of shared) await compare(name);
  assert.equal(digest(JSON.stringify(names.map(n=>local.prepare(`SELECT * FROM ${n} ORDER BY rowid`).all()))),recorded.local);
  // Neon is authoritative. Leave SQLite blocked; do not activate two writers.
  await pg.exec("UPDATE business_customers SET name='resumed' WHERE id='c'");
  assert.equal((await pg.query("SELECT name FROM business_customers WHERE id='c'")).rows[0].name,'resumed');
  assert.throws(()=>local.exec('UPDATE business_customers SET name=\'late\''),/FROZEN/);
  console.log('PASS interrupted resume: PostgreSQL writable, SQLite still blocked; no dual writers');
}
