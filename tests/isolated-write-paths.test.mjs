import test from 'node:test';
import {
  registerHooks
} from 'node:module';
import assert from 'node:assert/strict';
import {
  DatabaseSync
} from 'node:sqlite';
import {
  dispatchBanksterApiCore
} from '../tgcloud/lib/bankster-api-core.js';
test("release write routes, scheduled tasks and in-flight SQLite authority", async t => {
  const db = new DatabaseSync(':memory:');
  t.after(() => {
    db.close();
    delete globalThis.deps
  });
  db.exec(
    `CREATE TABLE bankster_runtime_config(config_key,config_value); INSERT INTO bankster_runtime_config VALUES('backend_mode','neon');
CREATE TABLE app_users(id,auth_subject); INSERT INTO app_users VALUES('u','telegram:42');
CREATE TABLE organization_memberships(organization_id,user_id,role,deleted_at); INSERT INTO organization_memberships VALUES('org','u','owner',NULL);
CREATE TABLE bankster_migration_runs(id,status); INSERT INTO bankster_migration_runs VALUES('org','complete');
CREATE TABLE asset_chain_watch_addresses(id,organization_id,network,address,first_seen_at,last_seen_at,history_backfill_complete,history_cursor_lt,history_cursor_hash,history_cursor_updated_at);
CREATE TABLE asset_chain_observation_checks(id,organization_id,observation_id,provider,check_result,checked_at);
CREATE TABLE asset_chain_observations(id,organization_id,watch_address_id,network,transaction_hash,logical_time,source_address,destination_address,amount_atomic,block_utime,observed_at,finality_status,UNIQUE(organization_id,network,transaction_hash));`
    );
  const address = '0:' + 'a'.repeat(64),
    input = {
      organizationId: 'org',
      telegramUserId: 42,
      address
    };
  let writes = 0,
    queue = 0,
    fetches = 0,
    price = 0;
  const deps = {
    db: {
      get: (q, p) => db.prepare(q).get(p),
      run: (q, p) => {
        writes++;
        return { rowsAffected: db.prepare(q).run(p).changes, lastInsertRowid: 0, rows: [] }
      }
    },
    cache: {
      add: async () => true,
      delete: async () => {},
      set: async (k, p, o) => {
        assert.equal(o.ttl, 300);
        price++
      }
    },
    tasks: {
      enqueue: async () => queue++
    },
    fetch: async () => {
      fetches++;
      return Response.json({
        'the-open-network': {
          usd: 1
        },
        tether: {
          usd: 1
        }
      })
    }
  };
  globalThis.deps = deps;
  const original = deps.fetch;
  let dynamic = original;
  deps.fetch = (...args) => dynamic(...args);
  const hook = registerHooks({
    resolve(s, c, next) {
      return s === 'sdk' ? {
        shortCircuit: true,
        url: 'data:text/javascript,export const {db,cache,fetch,tasks}=globalThis.deps'
      } : next(s, c)
    }
  });
  const [sweep, sync, quotes] = await Promise.all(['enqueueTonTestnetObservationSync',
    'syncTonTestnetObservations', 'refreshTonMarketPrices'
  ].map(async n => (await import('../tgcloud/tasks/' + n + '.js')).default));
  hook.deregister();
  assert.equal((await sweep()).status, 'skipped');
  assert.equal((await sync(input)).status, 'skipped');
  await quotes();
  assert.deepEqual([writes, queue, fetches, price], [0, 0, 1, 1]);
  console.log('PASS scheduled and queued tasks on Neon; price cache only');
  let calls = 0;
  for (const [route, methods] of Object.entries({
      b2bWorkspace: ['POST'],
      b2bCustomers: ['POST', 'PATCH', 'DELETE'],
      b2bInvoices: ['POST', 'PATCH'],
      b2bMembers: ['PATCH', 'DELETE'],
      b2bInvitations: ['POST', 'DELETE'],
      b2bAcceptInvitation: ['POST'],
      b2bTransferOwnership: ['POST'],
      b2bMigrationImport: ['POST'],
      tonTestnetDeposits: ['POST'],
      tonTestnetObservationCheck: ['POST']
    }))
    for (const method of methods) {
      const prev = calls;
      const res = await dispatchBanksterApiCore(route, {
        method,
        initData: 'fixture',
        body: {
          organizationId: 'org'
        }
      }, {
        initData: {
          user: {
            id: 42
          }
        }
      }, {
        ...deps,
        fetch: async () => {
          calls++;
          return Response.json({
            error: 'offline'
          }, {
            status: 503
          })
        }
      });
      assert.equal(calls - prev, route === 'b2bMigrationImport' ? 0 : 1);
      assert.equal(res.status, route === 'b2bMigrationImport' ? 200 : 503);
    }
  assert.equal(writes, 0);
  assert.equal(queue, 0);
  assert.equal(calls, 14);
  const mode = m => db.prepare('UPDATE bankster_runtime_config SET config_value=?').run(m);
  const task = async (change) => {
    mode('sqlite_only');
    dynamic = async () => {
      change();
      return Response.json({
        ok: true,
        result: [{
          transaction_id: {
            hash: 'A'.repeat(32),
            lt: '123'
          },
          in_msg: {
            destination: address,
            value: '1'
          },
          utime: 1760000000
        }]
      })
    };
    return sync(input)
  };
  await assert.rejects(task(() => mode('neon')), /TESTNET_WRITE_AUTHORITY_CHANGED/);
  assert.equal(db.prepare("SELECT count(*) n FROM asset_chain_observations").get().n, 0);
  db.exec('DELETE FROM asset_chain_observations; DELETE FROM asset_chain_watch_addresses');
  writes = 0;
  await assert.rejects(task(() => db.exec('UPDATE organization_memberships SET deleted_at=1')),
    /TESTNET_WRITE_AUTHORITY_CHANGED/);
  assert.equal(db.prepare("SELECT count(*) n FROM asset_chain_observations").get().n, 0);
  db.exec("UPDATE organization_memberships SET deleted_at=NULL");
  assert.equal((await task(() => {})).inserted, 1);
  assert.equal((await task(() => {})).inserted, 0);

  const ctx = {
    initData: {
      user: {
        id: 42
      }
    }
  };
  const post = (route, body, fetch) => dispatchBanksterApiCore(route, {
    method: 'POST',
    initData: 'fixture',
    body
  }, ctx, {
    ...deps,
    fetch
  });
  const checkBody = {
    organizationId: 'org',
    transactionHash: 'A'.repeat(32)
  };
  const check = change => post('tonTestnetObservationCheck', checkBody, async () => {
    change();
    return Response.json({
      ok: true,
      result: [{
        transaction_id: {
          hash: checkBody.transactionHash,
          lt: '123'
        }
      }]
    });
  });
  assert.equal((await check(() => {})).status, 200);
  await assert.rejects(check(() => mode('neon')), /TESTNET_WRITE_AUTHORITY_CHANGED/);
  assert.equal(db.prepare('SELECT count(*) n FROM asset_chain_observation_checks').get().n, 1);
  mode('sqlite_only');
  const fetch = async () => {
    db.exec("UPDATE organization_memberships SET role='viewer'");
    return Response.json({
      ok: true,
      result: [{
        transaction_id: {
          hash: 'B'.repeat(32),
          lt: '124'
        },
        in_msg: {
          destination: address,
          value: '1'
        }
      }]
    });
  };
  await assert.rejects(post('tonTestnetDeposits', input, fetch), /TESTNET_WRITE_AUTHORITY_CHANGED/);
  assert.equal(db.prepare('SELECT count(*) n FROM asset_chain_observations').get().n, 1);
  assert.equal(queue, 0);
});
