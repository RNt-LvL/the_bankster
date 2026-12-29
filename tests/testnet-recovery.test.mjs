import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { guardTestnetWrites } from '../tgcloud/lib/ton-testnet-write-guard.js';

for (const point of ['chunk','cursor']) test(`lost process at ${point}: replay 100 observations and continue without duplicates`, t => {
  const dir = mkdtempSync(join(tmpdir(),'bankster-cursor-'));
  t.after(() => rmSync(dir,{recursive:true,force:true}));
  const worker = fileURLToPath(new URL('./rehearsals/testnet-recovery.mjs',import.meta.url));
  for (const [phase,code] of [['interrupt',73],['resume',0]]) {
    const child = spawnSync(process.execPath,[worker,join(dir,'test.db'),phase,point],{encoding:'utf8',timeout:10000});
    assert.equal(child.status,code,child.stderr);
  }
});

test('unknown SDK write counts fail closed; zero affected rows cannot advance a cursor', async () => {
  for (const result of [undefined, {}, {changes:1}, {rowsAffected:'1'}, {rowsAffected:-1}, {rowsAffected:0}]) {
    const guarded = guardTestnetWrites({run: async () => result},'org',42);
    await assert.rejects(guarded.run('UPDATE asset_chain_watch_addresses SET last_seen_at=1 WHERE id=:id',{':id':'w'}),
      result?.rowsAffected === 0 ? /TESTNET_WRITE_AUTHORITY_CHANGED/ : /TESTNET_WRITE_RESULT_UNKNOWN/);
  }
});
