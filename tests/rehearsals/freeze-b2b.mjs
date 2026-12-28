// Fixture-only write barrier: never connect to a remote DB. No cutover.
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync, rmSync, readFileSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { writeB2BToSQLite } from '../../tgcloud/lib/bankster-sqlite-b2b-write.js';
const { PGlite } = await import(process.argv[2]);
const root = mkdtempSync(join(tmpdir(),'bankster-freeze-'));
const openSQLite = () => new DatabaseSync(join(root,'fixture.sqlite'));
const openPG = () => new PGlite(join(root,'fixture-pg'));
let pg = openPG(), local = openSQLite();
const tables = ['app_users','organizations','organization_memberships','business_customers','business_invoices','organization_invitations','organization_audit_events'];
const seed = `INSERT INTO app_users (id,auth_subject) VALUES ('owner-a','telegram:42'),('owner-b','telegram:43');
  INSERT INTO organizations (id,name,owner_user_id) VALUES ('org-a','A','owner-a'),('org-b','B','owner-b');
  INSERT INTO organization_memberships (organization_id,user_id,role) VALUES ('org-a','owner-a','owner'),('org-b','owner-b','owner');
  INSERT INTO business_customers (id,organization_id,name,email,created_by_user_id) VALUES ('c-a','org-a','A','a@example.test','owner-a'),('c-b','org-b','B','b@example.test','owner-b');
  INSERT INTO business_invoices (id,organization_id,customer_id,amount,currency,status,created_by_user_id) VALUES ('i-a','org-a','c-a','1.000000001','TON','draft','owner-a');
  INSERT INTO organization_invitations (id,organization_id,role,token_hash,created_by_user_id,expires_at) VALUES ('v-a','org-a','viewer','${'a'.repeat(64)}','owner-a','2030-01-01');
  INSERT INTO organization_audit_events (id,organization_id,actor_user_id,event_type,subject_type) VALUES ('e-a','org-a','owner-a','customer.created','customer');`;
// Compare every shared field with explicit type conversion. This checks only
// the shared representation; SQLite cannot preserve subsecond precision.
const project = async name => {
  const cols = (await pg.query(`SELECT column_name,data_type FROM information_schema.columns WHERE table_schema='public' AND table_name=$1 ORDER BY ordinal_position`,[name])).rows;
  const select = cols.map(({column_name:c,data_type:t}) => {
    if(t==='timestamp with time zone') return `floor(extract(epoch from ${c}))::text AS ${c}`;
    if(t==='numeric') return `trim_scale(${c})::text AS ${c}`;
    return `${c}::text AS ${c}`;
  });
  return (await pg.query(`SELECT ${select.join(',')} FROM ${name} ORDER BY 1,2`)).rows;
};
const sqliteOnly = {
  organizations:['updated_by_user_id'],
  organization_memberships:['updated_by_user_id','deleted_at','deleted_by_user_id'],
  business_customers:['updated_by_user_id','deleted_at','deleted_by_user_id'],
  business_invoices:['voided_by_user_id'],organization_invitations:['revoked_by_user_id']
};
const compare = async () => {
  for(const name of tables){
    const source=await project(name);
    const target=local.prepare(`SELECT * FROM ${name} ORDER BY 1,2`).all().map(row=>({...row}));
    for(const row of target) for(const key of sqliteOnly[name]??[]){
      assert.equal(row[key],null,`unmapped field: ${name}.${key}`);
      delete row[key];
    }
    assert.deepEqual(target,source,`content drift: ${name}`);
  }
};
const snapshot = async () => {
  const results = [];
  for(const name of tables){
    const source = (await pg.query(`SELECT * FROM ${name} ORDER BY 1,2`)).rows;
    const replica = local.prepare(`SELECT * FROM ${name} ORDER BY 1,2`).all();
    results.push([name,source,replica]);
  }
  return JSON.stringify(results);
};
try {
  for(const file of readdirSync('db/migrations').sort().filter(f=>/^00(0\d|10|21|22|23)_/.test(f))) await pg.exec(readFileSync('db/migrations/'+file,'utf8'));
  await pg.exec('BEGIN;'+seed+'COMMIT;');
  for(const name of tables){
    const cols = (await pg.query(`SELECT column_name FROM information_schema.columns WHERE table_schema='public' AND table_name=$1 ORDER BY ordinal_position`,[name])).rows;
    local.exec(`CREATE TABLE ${name} (${cols.map(c=>c.column_name+' TEXT').join(',')})`);
  }
  for(const name of tables){
    for(const row of await project(name)){
      local.prepare(`INSERT INTO ${name} VALUES (${Object.keys(row).map(()=>'?').join(',')})`).run(...Object.values(row));
    }
  }
  for(const [name,keys] of Object.entries(sqliteOnly)) for(const key of keys){
    local.exec(`ALTER TABLE ${name} ADD COLUMN ${key} TEXT`);
  }
  local.exec("CREATE TABLE bankster_migration_runs(id TEXT PRIMARY KEY,status TEXT); INSERT INTO bankster_migration_runs VALUES ('org-a','complete'),('org-b','complete')");
  await compare();
  local.exec("BEGIN; UPDATE business_invoices SET voided_by_user_id='owner-a'");
  await assert.rejects(compare(),/unmapped field/);
  local.exec('ROLLBACK');
  // Reproduce a second-tenant change with identical row counts; checking only
  // the first tenant would miss it. Reject extra identities as well.
  local.exec("BEGIN; UPDATE business_customers SET name='Drift' WHERE organization_id='org-b'");
  await assert.rejects(compare(),/content drift: business_customers/);
  local.exec("ROLLBACK; BEGIN; INSERT INTO app_users(id,auth_subject) VALUES ('extra','telegram:99')");
  await assert.rejects(compare(),/content drift: app_users/);
  local.exec('ROLLBACK');
  await compare();
  const baseline = await snapshot();
  // In the rehearsal each store is independently frozen. There is deliberately
  // no automatic unfreeze after a crash or a failure on the other store.
  local.exec('BEGIN IMMEDIATE');
  for(const name of tables) for(const op of ['INSERT','UPDATE','DELETE']){
    local.exec(`CREATE TRIGGER freeze_${name}_${op} BEFORE ${op} ON ${name} BEGIN SELECT RAISE(ABORT,'B2B_FROZEN'); END`);
  }
  local.exec('COMMIT');
  local.close(); local = openSQLite();
  assert.throws(()=>local.exec("UPDATE organizations SET name='Changed' WHERE id='org-a'"),/B2B_FROZEN/);
  // One side is not enough. An in-flight change on the other side must not be
  // hidden by a stale snapshot even when no row counts have changed.
  await pg.exec("UPDATE organizations SET name='Changed' WHERE id='org-b'");
  assert.notEqual(await snapshot(),baseline);
  await pg.exec("UPDATE organizations SET name='B' WHERE id='org-b'");
  await pg.exec(`BEGIN; CREATE FUNCTION fixture_block_b2b() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'B2B_FROZEN'; END $$;`);
  for(const name of tables) await pg.exec(`CREATE TRIGGER fixture_freeze BEFORE INSERT OR UPDATE OR DELETE OR TRUNCATE ON ${name} FOR EACH STATEMENT EXECUTE FUNCTION fixture_block_b2b()`);
  await pg.exec('COMMIT');
  await pg.close(); local.close();
  // Reopen both disposable files in a new process and terminate that process
  // without closing the handles. No uncommitted changes should survive.
  const child = spawnSync(process.execPath,['--input-type=module','-e',`
    import { DatabaseSync } from 'node:sqlite';
    const { PGlite } = await import(process.argv[1]);
    const db = new DatabaseSync(process.argv[2]);
    const pg = new PGlite(process.argv[3]);
    db.exec('BEGIN IMMEDIATE; DROP TRIGGER freeze_organizations_UPDATE');
    await pg.exec('BEGIN; DROP TRIGGER fixture_freeze ON organizations');
    process.kill(process.pid,'SIGKILL');
  `,process.argv[2],join(root,'fixture.sqlite'),join(root,'fixture-pg')],{timeout:30000});
  local=openSQLite(); pg=openPG();
  assert.equal(child.signal,'SIGKILL',child.stderr.toString());
  const frozen = await snapshot();
  await compare();
  let checked=0;
  for(const name of tables){
    for(const sql of [`INSERT INTO ${name} SELECT * FROM ${name} LIMIT 1`,`UPDATE ${name} SET ${name==='organization_memberships'?'role=role':'id=id'}`,`DELETE FROM ${name}`]){
      assert.throws(()=>local.exec(sql),/B2B_FROZEN/);
      await assert.rejects(pg.exec(sql),/B2B_FROZEN/);
      checked+=2;
    }
    await assert.rejects(pg.exec(`TRUNCATE ${name} CASCADE`),/B2B_FROZEN/);
    checked++;
  }
  await assert.rejects(pg.transaction(async tx=>{
    await tx.exec('SET LOCAL ROLE bankster_runtime');
    await tx.exec("SELECT set_config('app.current_organization_id','org-a',true)");
    await tx.exec("SELECT public.ensure_telegram_workspace(44)");
  }),/B2B_FROZEN/);
  const db = Object.fromEntries(['get','all','run'].map(op=>[op,(sql,args={})=>local.prepare(sql)[op](args)]));
  await assert.rejects(writeB2BToSQLite({route:'b2bInvoices',method:'PATCH',query:{organizationId:'org-a'},body:{invoiceId:'i-a'},telegramUserId:42,db}),/B2B_FROZEN/);
  assert.equal(await snapshot(),frozen);
  await compare();
  console.log('PASS 7 shared projections, 2 tenants, same-count drift, extra identity and unmapped fields rejected');
  console.log(`PASS ${checked} rejected statements across 7 tables after interrupted unfreeze and database reopen; runtime workspace creation and SQLite invoice void blocked; unchanged snapshots`);
} finally {local.close();await pg.close();rmSync(root,{recursive:true,force:true})}
