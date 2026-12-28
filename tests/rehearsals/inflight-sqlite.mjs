// Fixture only. Two connections, no remote access or application state.
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {mkdtempSync,rmSync,readFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
const root=mkdtempSync(join(tmpdir(),'bankster-local-lock-'));
const open=()=>new DatabaseSync(join(root,'fixture.db'));
const writer=open(), guard=open();
const names=[...readFileSync('tgcloud/schema.js','utf8').matchAll(/table\("([a-z_]+)"/g)].map(m=>m[1]);
assert.equal(names.length,20);
try {
  writer.exec('PRAGMA journal_mode=WAL; PRAGMA busy_timeout=0');
  guard.exec('PRAGMA busy_timeout=0');
  for(const name of names) writer.exec(`CREATE TABLE ${name}(id TEXT PRIMARY KEY, value TEXT); INSERT INTO ${name} VALUES ('fixture','before')`);
  writer.exec("BEGIN IMMEDIATE; UPDATE business_customers SET value='inflight'");
  assert.throws(()=>guard.exec('BEGIN IMMEDIATE'),/locked/);
  assert.equal(guard.prepare('SELECT count(*) AS n FROM sqlite_master WHERE type=\'trigger\'').get().n,0);
  writer.exec('COMMIT');
  const freeze=()=>{
    guard.exec('BEGIN IMMEDIATE');
    for(const name of names) for(const op of ['INSERT','UPDATE','DELETE']) guard.exec(`CREATE TRIGGER freeze_${name}_${op} BEFORE ${op} ON ${name} BEGIN SELECT RAISE(ABORT,'FROZEN'); END`);
  };
  freeze();
  assert.throws(()=>writer.exec('BEGIN IMMEDIATE'),/locked/);
  guard.exec('ROLLBACK');
  assert.equal(guard.prepare('SELECT count(*) AS n FROM sqlite_master WHERE type=\'trigger\'').get().n,0);
  freeze(); guard.exec('COMMIT');
  assert.equal(writer.prepare('SELECT value FROM business_customers').get().value,'inflight');
  for(const name of names) for(const statement of [`INSERT INTO ${name} VALUES ('late','late')`,`UPDATE ${name} SET value='late'`,`DELETE FROM ${name}`]) assert.throws(()=>writer.exec(statement),/FROZEN/);
  console.log('PASS SQLite: busy writer, interrupted freeze, 60 blocked writes on 20 tables, original committed write retained');
} finally {writer.close();guard.close();rmSync(root,{recursive:true,force:true})}
