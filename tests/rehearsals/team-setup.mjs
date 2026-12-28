import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
export async function setupTeam(pg,local,install){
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
}
