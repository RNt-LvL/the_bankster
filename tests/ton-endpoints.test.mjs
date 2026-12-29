import test from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';

// Only this test process substitutes the Telegram SDK. No live identity,
// network calls, wallet signing, or production writes take place.
let fixture;
const sdk = {
  cache: {
    get: (...args) => fixture.get(...args),
    set: (...args) => fixture.set(...args),
    add: (...args) => fixture.add(...args)
  },
  tasks: { enqueue: async () => {} },
  fetch: (url) => fixture.fetch(new URL(url)),
  EndpointError: class extends Error {
    constructor(message, data) { super(message); this.code = data.code; }
  }
};
const moduleKey = Symbol.for('bankster.ton.sdk-fixture');
globalThis[moduleKey] = sdk;
const hooks = registerHooks({ resolve(specifier, context, next) {
  if (specifier === 'sdk') {
    return { shortCircuit: true, url: 'data:text/javascript,' + encodeURIComponent(
      'export const {cache, tasks, fetch, EndpointError} = globalThis[Symbol.for("bankster.ton.sdk-fixture")];'
    ) };
  }
  return next(specifier, context);
} });
const { default: getTonAccount } = await import('../tgcloud/endpoints/getTonAccount.js');
const { default: checkInvoiceTransfer } = await import('../tgcloud/endpoints/checkInvoiceTransfer.js');
hooks.deregister();
const ctx = { initData: { user: { id: 12345 } } };
const address = '0:' + 'a'.repeat(64);
const query = { address, amount: '123', currency: 'TON', reference: 'BK-' + 'b'.repeat(32) };
const body = (value) => Response.json(value);
function stub(fetch) {
  const calls = [];
  const cache = new Map();
  fixture = {
    get: async (key) => cache.get(key),
    set: async (key, value) => cache.set(key, value),
    add: async (key, value) => {
      if (cache.has(key)) return false;
      cache.set(key, value);
      return true;
    },
    fetch: async (url) => { calls.push(url.origin + url.pathname); return fetch(url); }
  };
  return { calls, cache };
}

test('loads the native balance from TonAPI if no-key TON Center is unavailable', async () => {
  const { calls } = stub((url) => url.hostname === 'toncenter.com'
    ? new Response(null, { status: 429 }) : body({ balance: 12345 }));
  const result = await getTonAccount({ address }, ctx);
  assert.equal(result.balanceNano, '12345');
  assert.equal(result.usdtBalance, null);
  assert.equal(result.transactionsAvailable, false);
  assert.deepEqual(calls, ['https://toncenter.com/api/v2/getAddressBalance', 'https://tonapi.io/v2/accounts/' + encodeURIComponent(address)]);
});

test('first load prioritizes TON and USDT; refresh with cached balances can load activity', async () => {
  const { calls, cache } = stub((url) => {
    if (url.pathname.endsWith('/getAddressBalance')) return body({ ok: true, result: '12345' });
    if (url.pathname.endsWith('/jettons')) return body({ balances: [] });
    assert.ok(url.pathname.endsWith('/transactions'));
    return body({ transactions: [] });
  });
  const first = await getTonAccount({ address }, ctx);
  assert.equal(first.transactionsAvailable, false);
  const balanceKey = [...cache.keys()].find(key => key.includes('toncenter-balance:'));
  cache.get(balanceKey).at -= 10_000;
  for (const key of cache.keys()) {
    if (key.startsWith('bankster:provider-rate:') || key.startsWith('bankster:rate:')) cache.delete(key);
  }
  const result = await getTonAccount({ address }, ctx);
  assert.equal(result.fetchedAt, new Date(Date.parse(first.fetchedAt) - 10_000).toISOString());
  assert.equal(result.usdtBalance, '0');
  assert.equal(result.transactionsAvailable, true);
  assert.equal(calls.length, 3);
});

test('receipt check separates provider failure from a valid empty result', async () => {
  const { calls } = stub(() => new Response(null, { status: 429 }));
  await assert.rejects(checkInvoiceTransfer(query, {}), { code: 'TELEGRAM_USER_REQUIRED' });
  assert.equal(calls.length, 0);
  await assert.rejects(checkInvoiceTransfer(query, ctx), { code: 'PROVIDER_UNAVAILABLE' });
  stub(() => body({ events: [null] }));
  await assert.rejects(checkInvoiceTransfer(query, ctx), { code: 'PROVIDER_UNAVAILABLE' });
  stub(() => body({ events: [] }));
  assert.deepEqual(await checkInvoiceTransfer(query, ctx), { matches: [], scanned: 0 });
});

test('receipt pagination makes one bounded request and rejects malformed cursors before provider access',async()=>{
 const {calls}=stub(url=>{assert.equal(url.searchParams.get('limit'),'20');assert.equal(url.searchParams.get('before_lt'),'25713146000001');return body({events:[]});});
 await assert.rejects(checkInvoiceTransfer({...query,beforeLt:'1&limit=100'},ctx),{code:'INVALID_REQUEST'});assert.equal(calls.length,0);
 const result=await checkInvoiceTransfer({...query,beforeLt:'25713146000001'},ctx);assert.deepEqual(result,{matches:[],scanned:0});assert.equal(calls.length,1);
});


test('invalid history triggers fallback rather than a fictitious zero transfer', async () => {
  const { calls, cache } = stub(url => {
    if (url.pathname.endsWith('/getAddressBalance')) return body({ ok: true, result: '12345' });
    if (url.pathname.endsWith('/jettons')) return body({balances:[]});
    if (url.pathname.endsWith('/transactions')) return body({transactions:[{in_msg:{value:'broken'}}]});
    return body({ ok: true, result: [{in_msg:{value:'25'}}] });
  });
  await getTonAccount({address}, ctx);
  for (const key of cache.keys()) if (key.startsWith('bankster:provider-rate:') || key.startsWith('bankster:rate:')) cache.delete(key);
  const result = await getTonAccount({address}, ctx);
  assert.equal(result.transactionsAvailable, true);
  assert.equal(result.transactions[0].incomingNano, '25');
  assert.equal(calls.length, 4);
});


test('expired or future balance cache entries cannot appear fresh, and malformed responses are not cached', async () => {
  const { cache, calls } = stub(url => url.pathname.endsWith('/getAddressBalance')
    ? body({ok:true,result:'broken'}) : body({balance:12345}));
  const key = 'bankster:ton-account:toncenter-balance:' + address + ':v2';
  cache.set(key, {at:Date.now()-31_000,payload:{ok:true,result:'99'}});
  const first = await getTonAccount({address},ctx);
  assert.equal(first.balanceNano,'12345');
  assert.equal(cache.get(key).payload.result,'99');
  cache.set(key, {at:Date.now()+60_000,payload:{ok:true,result:'99'}});
  for (const k of cache.keys()) if (k.startsWith('bankster:rate:') || k.startsWith('bankster:provider-rate:')) cache.delete(k);
  const second = await getTonAccount({address},ctx);
  assert.equal(second.balanceNano,'12345');
  assert.equal(second.fetchedAt,first.fetchedAt);
  assert.equal(calls.filter(url => url.endsWith('/getAddressBalance')).length,2);
});


test('native provider failure does not fabricate a zero balance or hide cached tokens and history', async () => {
  const { cache } = stub(() => new Response(null, {status:429}));
  const at = Date.now();
  cache.set('bankster:ton-account:jettons:' + address + ':v2', {at, payload:{balances:[]}});
  cache.set('bankster:ton-account:transactions:' + address + ':v2', {at, payload:{transactions:[]}});
  const data = await getTonAccount({address},ctx);
  assert.equal(data.balanceNano,null);
  assert.equal(data.fetchedAt,null);
  assert.equal(data.usdtBalance,'0');
  assert.equal(data.usdtFetchedAt,new Date(at).toISOString());
  assert.equal(data.transactionsAvailable,true);
});

test('both providers unavailable: no verified amounts and no claim of empty history', async () => {
  const { calls } = stub(() => new Response(null,{status:429}));
  const data = await getTonAccount({address},ctx);
  assert.equal(data.balanceNano,null);
  assert.equal(data.usdtBalance,null);
  assert.equal(data.transactionsAvailable,false);
  assert.equal(calls.length,2);
});


test('history-only request respects verification and rate limits and uses no balance or quote calls', async () => {
  const { calls } = stub(url => {
    assert.ok(url.pathname.endsWith('/transactions'));
    return body({ transactions:[{in_msg:{value:'27'}}] });
  });
  const input = {address, historyOnly:true};
  await assert.rejects(getTonAccount(input, {}), {code:'TELEGRAM_USER_REQUIRED'});
  assert.equal(calls.length, 0);
  const result = await getTonAccount(input,ctx);
  assert.equal(result.address, address);
  assert.equal(result.transactionsAvailable, true);
  assert.equal(result.transactions[0].incomingNano, '27');
  assert.equal('balanceNano' in result, false);
  await assert.rejects(getTonAccount(input,ctx), {code:'TOO_MANY_REQUESTS'});
  assert.equal(calls.length,1);
});

test('foreign balances and histories are not cached or presented as the selected wallet', async () => {
  const foreign = '0:' + 'b'.repeat(64);
  const {cache} = stub(url => url.hostname === 'toncenter.com' ? new Response(null,{status:429}) :
    body({address:foreign,balance:'999',transactions:[{account:{address:foreign},in_msg:{value:'42'}}]}));
  const result = await getTonAccount({address},ctx);
  assert.equal(result.balanceNano,null);
  assert.equal(result.fetchedAt,null);
  assert.equal(result.usdtBalance,null);
  for(const key of cache.keys()) if (key.startsWith('bankster:provider-rate:') || key.startsWith('bankster:rate:')) cache.delete(key);
  const history=await getTonAccount({address,historyOnly:true},ctx);
  assert.equal(history.transactionsAvailable,false);
  assert.deepEqual(history.transactions,[]);
  assert.equal([...cache.keys()].some(k=>k.includes('ton-account:balance:')||k.includes('ton-account:transactions:')),false);
});
