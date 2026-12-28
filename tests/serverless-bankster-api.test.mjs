import test from "node:test";
import assert from "node:assert/strict";
import { dispatchBanksterApiCore } from "../tgcloud/lib/bankster-api-core.js";

class TestEndpointError extends Error {
  constructor(message, options) {
    super(message);
    this.code = options?.code;
  }
}

function createDeps({ payload, status = 200, jsonError = false, fetchError = null, rateAllowed = true, enqueueError = false } = {}) {
  const calls = [];
  const stored = new Map();
  const queued = [];
  const deps = {
    EndpointError: TestEndpointError,
    cache: {
      async add(key, value, options) { calls.push({ type: "add", key, value, options }); return rateAllowed; },
      async set(key, value, options) { calls.push({ type: "set", key, value, options }); stored.set(key, value); },
      async delete(key) { calls.push({ type: "delete", key }); stored.delete(key); }
    },
    fetch: async (url, options) => {
      calls.push({ type: "fetch", url, options });
      if (fetchError) throw fetchError;
      return {
        ok: status >= 200 && status < 300,
        status,
        async json() {
          if (jsonError) throw new Error("invalid json");
          return payload ?? { identity: { telegramUserId: 987654321 }, data: { ok: true } };
        }
      };
    },
    tasks: {
      async enqueue(name, input, options) {
        if (enqueueError) throw new Error("queue unavailable");
        queued.push({ name, input, options });
      }
    },
    calls,
    stored,
    queued
  };
  return deps;
}

const ctx = { initData: { user: { id: 987654321 } } };
const input = { initData: "signed-init-data", method: "GET", query: {}, body: {} };

test("requires the Telegram Serverless verified user context", async () => {
  const deps = createDeps();
  await assert.rejects(
    () => dispatchBanksterApiCore("b2bOrganizations", input, {}, deps),
    (error) => error instanceof TestEndpointError && error.code === "TELEGRAM_USER_REQUIRED"
  );
});

test("forwards a valid request with no-store and accepts only the matching signed identity", async () => {
  const deps = createDeps();
  const result = await dispatchBanksterApiCore("b2bOrganizations", input, ctx, deps);
  assert.equal(result.status, 200);
  assert.equal(result.payload.identity.telegramUserId, 987654321);
  const request = deps.calls.find((item) => item.type === "fetch");
  assert.equal(request.options.cache, "no-store");
  assert.equal(JSON.parse(request.options.body).route, "b2bOrganizations");
});

test("rejects a successful Neon response with a different Telegram identity", async () => {
  const deps = createDeps({ payload: { identity: { telegramUserId: 987654322 }, data: [] } });
  const result = await dispatchBanksterApiCore("b2bOrganizations", input, ctx, deps);
  assert.equal(result.status, 401);
  assert.equal(result.payload.error, "telegram_identity_mismatch");
});

test("does not call Neon for unsupported routes or methods", async () => {
  const deps = createDeps();
  const result = await dispatchBanksterApiCore("not-a-route", input, ctx, deps);
  assert.equal(result.status, 501);
  assert.equal(deps.calls.some((item) => item.type === "fetch"), false);
});

test("applies a best-effort edge rate limit to TON routes", async () => {
  const deps = createDeps({ rateAllowed: false });
  const result = await dispatchBanksterApiCore("tonTestnetDeposits", input, ctx, deps);
  assert.equal(result.status, 429);
  assert.equal(deps.calls.some((item) => item.type === "fetch"), false);
});

test("does not enqueue new legacy Neon observation tasks for an unmigrated organization", async () => {
  const deps = createDeps({
    payload: {
      identity: { telegramUserId: 987654321 },
      data: { network:"ton-testnet", observationOnly:true, ledgerCredited:false, address: "0:" + "a".repeat(64), historyPageComplete: false }
    }
  });
  const request = {
    initData: "signed-init-data",
    method: "POST",
    query: {},
    body: { organizationId: "org_stage2_test_20261223", address: "0:" + "a".repeat(64) }
  };
  const result = await dispatchBanksterApiCore("tonTestnetDeposits", request, ctx, deps);
  assert.equal(result.payload.historyPageComplete, false);
  assert.equal(deps.queued.length, 0);
  assert.equal(deps.stored.size, 0);
});

test("does not cache signed initData for new Neon observation retries", async () => {
  const deps = createDeps({
    payload: {
      identity: { telegramUserId: 987654321 },
      data: { network:"ton-testnet", observationOnly:true, ledgerCredited:false, address: "0:" + "a".repeat(64), historyPageComplete: false }
    },
    enqueueError: true
  });
  const request = {
    initData: "signed-init-data",
    method: "POST",
    query: {},
    body: { organizationId: "org_stage2_test_20261223", address: "0:" + "a".repeat(64) }
  };
  const result = await dispatchBanksterApiCore("tonTestnetDeposits", request, ctx, deps);
  assert.equal(result.payload.historyPageComplete, false);
  assert.equal(deps.queued.length, 0);
  assert.equal(deps.stored.size, 0);
  assert.equal(deps.calls.some((item) => item.type === "delete"), false);
});

test("Neon fallback keeps completed legacy-import organizations on Neon", async () => {
  const deps = createDeps({
    payload: {
      identity: { telegramUserId: 987654321 },
      organizationId: "org_migrated",
      organizationName: "Migrated organization",
      role: "owner"
    }
  });
  deps.db = {
    async get(query) {
      if (query.includes("bankster_runtime_config")) return { config_value: "neon_fallback" };
      if (query.includes("SELECT id FROM bankster_migration_runs")) return { id: "org_migrated" };
      return null;
    },
    async all() { return []; }
  };
  const request = {
    ...input,
    method: "GET",
    query: { organizationId: "org_migrated" }
  };
  const result = await dispatchBanksterApiCore("b2bWorkspace", request, ctx, deps);
  assert.equal(result.status, 200);
  assert.equal(result.payload.organizationId, "org_migrated");
  assert.equal(deps.calls.some((item) => item.type === "fetch"), true);
});

test("keeps the complete organization list on Neon during per-organization migration", async () => {
  const organizations = [
    { organizationId: "org_migrated", name: "Migrated", role: "owner" },
    { organizationId: "org_pending", name: "Pending", role: "accountant" }
  ];
  const deps = createDeps({
    payload: { identity: { telegramUserId: 987654321 }, data: organizations }
  });
  const result = await dispatchBanksterApiCore("b2bOrganizations", input, ctx, deps);
  assert.equal(result.status, 200);
  assert.deepEqual(result.payload.data, organizations);
  assert.equal(deps.calls.some((item) => item.type === "fetch"), true);
});

test("returns CSV payloads without JSON wrapping", async () => {
  const deps = createDeps({ payload: { identity: { telegramUserId: 987654321 }, csv: "id,event\n1,created", filename: "audit.csv" } });
  const result = await dispatchBanksterApiCore("b2bAudit", input, ctx, deps);
  assert.deepEqual(result, { csv: "id,event\n1,created", filename: "audit.csv" });
});

test("maps upstream failures to bounded backend errors", async () => {
  const badJson = createDeps({ jsonError: true });
  assert.equal((await dispatchBanksterApiCore("b2bOrganizations", input, ctx, badJson)).status, 503);
  const offline = createDeps({ fetchError: new Error("offline") });
  assert.equal((await dispatchBanksterApiCore("b2bOrganizations", input, ctx, offline)).status, 503);
});

test("SQLite-only mode serves complete organization lists without calling Neon", async () => {
  const deps = createDeps();
  deps.db = {
    async get(query) {
      if (query.includes("bankster_runtime_config")) return { config_value: "sqlite_only" };
      return null;
    },
    async all() {
      return [{ organization_id: "org_local_1", name: "Local workspace", role: "owner", joined_at: 1700000000, migration_id: "org_local_1" }];
    }
  };
  const result = await dispatchBanksterApiCore("b2bOrganizations", input, ctx, deps);
  assert.deepEqual(result.data.map((row) => row.organizationId), ["org_local_1"]);
  assert.equal(deps.calls.some((item) => item.type === "fetch"), false);
});

test("SQLite-only mode fails closed when an organization is not locally available", async () => {
  const deps = createDeps();
  deps.db = {
    async get(query) {
      if (query.includes("bankster_runtime_config")) return { config_value: "sqlite_only" };
      return null;
    },
    async all() { return []; }
  };
  const request = { ...input, query: { organizationId: "org_missing" } };
  const result = await dispatchBanksterApiCore("b2bCustomers", request, ctx, deps);
  assert.equal(result.status, 503);
  assert.equal(result.payload.error, "sqlite_route_unavailable");
  assert.equal(deps.calls.some((item) => item.type === "fetch"), false);
});

test("SQLite-only mode never invokes the Neon migration exporter again", async () => {
  const deps = createDeps();
  deps.db = {
    async get(query) {
      if (query.includes("bankster_runtime_config")) return { config_value: "sqlite_only" };
      return null;
    },
    async all() { return []; }
  };
  const request = { ...input, method: "POST", body: { organizationId: "org_local_1" } };
  const result = await dispatchBanksterApiCore("b2bMigrationImport", request, ctx, deps);
  assert.equal(result.status, 200);
  assert.equal(result.payload.source, "telegram_sqlite");
  assert.equal(deps.calls.some((item) => item.type === "fetch"), false);
});

test("Neon fallback turns legacy SQLite import into a safe no-op", async () => {
  const deps = createDeps();
  deps.db = {
    async get(query) {
      if (query.includes("bankster_runtime_config")) return { config_value: "neon_fallback" };
      return null;
    },
    async all() { return []; }
  };
  const request = { ...input, method: "POST", body: { organizationId: "org_legacy_1" } };
  const result = await dispatchBanksterApiCore("b2bMigrationImport", request, ctx, deps);
  assert.equal(result.status, 200);
  assert.deepEqual(result.payload, {
    imported: false,
    alreadyCurrent: true,
    source: "neon_primary"
  });
  assert.equal(deps.calls.some((item) => item.type === "fetch"), false);
});

test("SQLite-only mode never falls back to Neon for TON routes", async () => {
  const deps = createDeps();
  deps.db = {
    async get(query) {
      if (query.includes("bankster_runtime_config")) return { config_value: "sqlite_only" };
      return null;
    },
    async all() { return []; }
  };
  const request = { ...input, query: { organizationId: "org_missing" } };
  const result = await dispatchBanksterApiCore("tonTestnetObservations", request, ctx, deps);
  assert.equal(result.status, 503);
  assert.equal(result.payload.error, "sqlite_route_unavailable");
  assert.equal(deps.calls.some((item) => item.type === "fetch"), false);
});

for (const mode of ['neon_fallback','neon',null]) {
  test(`testnet uses current Neon access, not an imported SQLite membership (${mode})`, async () => {
    for (const [route,method] of [['tonTestnetObservations','GET'],['tonTestnetDeposits','POST'],['tonTestnetObservationCheck','POST']]) {
      const deps=createDeps({status:404,payload:{error:'organization_not_found'}});
      let localReads=0;
      deps.db={async get(q){
        if(q.includes('bankster_runtime_config')) return mode ? {config_value:mode} : null;
        localReads++;
        if(q.includes('SELECT id FROM bankster_migration_runs')) return {id:'org_migrated'};
        return {role:'owner',user_id:'stale-user'};
      },async all(){return []}};
      const args={organizationId:'org_migrated',address:'0:'+'a'.repeat(64),transactionHash:'b'.repeat(64)};
      const request={...input,method,[method==='GET'?'query':'body']:args};
      const response=await dispatchBanksterApiCore(route,request,ctx,deps);
      assert.equal(response.status,404,route);
      assert.equal(localReads,0);
      assert.equal(deps.calls.filter(c=>c.type==='fetch' && c.url.endsWith('/v1/b2b/dispatch')).length,1);
      assert.equal(deps.queued.length,0);
    }
  });
}

test('testnet does not fall back to imported records on denial or Neon failure', async () => {
  for(const status of [403,503]) {
    const deps=createDeps({status,payload:{error:status===403?'forbidden':'service_unavailable'}});
    deps.db={async get(q){assert.match(q,/bankster_runtime_config/);return {config_value:'neon_fallback'}}};
    const response=await dispatchBanksterApiCore('tonTestnetDeposits', {...input,method:'POST',body:{organizationId:'org_migrated',address:'0:'+'a'.repeat(64)}},ctx,deps);
    assert.equal(response.status,status);
    assert.equal(deps.queued.length,0);
  }
});

test('explicit SQLite testnet mode reads only the local organization', async () => {
  const deps=createDeps();
  deps.db={async get(q){
    if(q.includes('bankster_runtime_config')) return {config_value:'sqlite_only'};
    if(q.includes('SELECT id FROM bankster_migration_runs')) return {id:'org_migrated'};
    return {user_id:'fixture',role:'viewer'};
  },async all(q){assert.match(q,/asset_chain_observations/);return []}};
  const response=await dispatchBanksterApiCore('tonTestnetObservations',{...input,query:{organizationId:'org_migrated'}},ctx,deps);
  assert.equal(response.status,200);
  assert.deepEqual(response.payload.observations,[]);
  assert.equal(deps.calls.some(c=>c.type==='fetch'),false);
});

test('Neon testnet replies expose the same fields as the local UI contract', async () => {
  const common={network:'ton-testnet',observationOnly:true,ledgerCredited:false,finalityStatus:'unverified'};
  for(const [route,method,data] of [
    ['tonTestnetObservations','GET',{...common,observations:[]}],
    ['tonTestnetDeposits','POST',{...common,observed:1,newlyStored:1,pageTransactions:1,historyPageComplete:true}],
    ['tonTestnetObservationCheck','POST',{...common,checkResult:'provider_seen'}]
  ]) {
    const identity={telegramUserId:987654321};
    const deps=createDeps({payload:{identity,data}});
    const result=await dispatchBanksterApiCore(route,{...input,method},ctx,deps);
    assert.deepEqual(result.payload,{...data,identity});
  }
});

test('rejects malformed or credited testnet data and a mismatched identity before unwrapping', async () => {
  const data={network:'ton-testnet',observationOnly:true,ledgerCredited:false};
  const identity={telegramUserId:987654321};
  for(const bad of [null,[],{...data,ledgerCredited:true},{...data,network:'ton-mainnet'}]) {
    const result=await dispatchBanksterApiCore('tonTestnetObservations',input,ctx,createDeps({payload:{identity,data:bad}}));
    assert.equal(result.status,503);
  }
  const result=await dispatchBanksterApiCore('tonTestnetObservations',input,ctx,createDeps({payload:{identity:{telegramUserId:1},data}}));
  assert.equal(result.status,401);
});
