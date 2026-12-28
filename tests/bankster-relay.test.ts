import assert from 'node:assert/strict';
import { test } from 'node:test';
import { handleTelegramRelay } from '../lib/bankster-relay.ts';

const origin = 'https://bankster-cdn.onrender.com';
const authorization = `TMA ${btoa('synthetic invalid')}`;
function makeRequest(path = 'getTelegramProfile', {
  method = 'POST', headers = {}, body = JSON.stringify({ authorization, input: {} })
}: {method?: string; headers?: Record<string, string>; body?: string} = {}) {
  return new Request(`https://the-bankster-preview.onrender.com/api/bankster-relay/${path}`, {
    method, headers: { origin, 'content-type': 'text/plain;charset=UTF-8', ...headers },
    ...(method === 'POST' ? { body } : {})
  });
}
const unreachable: typeof fetch = async () => { throw new Error('Unexpected forwarding'); };

test('relay exposes preflight only for its static app and allowlisted endpoint names', async () => {
  const ok = await handleTelegramRelay(makeRequest('getTelegramProfile', { method: 'OPTIONS' }), unreachable);
  assert.equal(ok.status, 204);
  assert.equal(ok.headers.get('access-control-allow-origin'), origin);
  const foreign = await handleTelegramRelay(makeRequest('getTelegramProfile', { headers: { origin: 'https://other.invalid' } }), unreachable);
  assert.equal(foreign.status, 403);
  assert.equal(foreign.headers.get('access-control-allow-origin'), null);
  for (const path of ['unknown', 'getTelegramProfile?upstream=https://other.invalid', 'getTelegramProfile/foo', 'getTelegramProfile%2F']) {
    assert.equal((await handleTelegramRelay(makeRequest(path), unreachable)).status, 404);
  }
});

test('relay refuses ambiguous credentials, excessive sizes and invalid framing before calling Telegram', async () => {
  for (const [req, status] of [
    [makeRequest('getTelegramProfile', { headers: { authorization } }), 400],
    [makeRequest('getTelegramProfile', { headers: { 'content-type': 'application/json' } }), 415],
    [makeRequest('getTelegramProfile', { body: '{}' }), 401],
    [makeRequest('getTelegramProfile', { body: '{' }), 400],
    [makeRequest('getTelegramProfile', { body: 'x'.repeat(45_001) }), 413],
    [makeRequest('getTelegramProfile', { body: JSON.stringify({ authorization, input: { value: 'あ'.repeat(11_000) } }) }), 413]
  ] as const) assert.equal((await handleTelegramRelay(req, unreachable)).status, status);
});

test('relay forwards only allowlisted headers, preserves the opaque TMA credential and propagates 401', async () => {
  let calls = 0;
  const stub: typeof fetch = async (url, options) => {
    calls++;
    assert.equal(url, 'https://app8830868593.tgcloud.ai/api/b2bCustomers');
    const headers = new Headers(options?.headers);
    assert.equal(headers.get('authorization'), authorization);
    assert.equal(headers.get('cookie'), null);
    assert.equal(options?.redirect, 'error');
    assert.deepEqual(JSON.parse(String(options?.body)), { method: 'GET' });
    return Response.json({ ok: false, error_code: 401 }, { status: 401, headers: { 'Set-Cookie': 'upstream=not-for-render' } });
  };
  const res = await handleTelegramRelay(makeRequest('b2bCustomers', {
    headers: { cookie: 'fixture=not-for-upstream' }, body: JSON.stringify({ authorization, input: { method: 'GET' } })
  }), stub);
  assert.equal(calls, 1);
  assert.equal(res.status, 401);
  assert.equal(res.headers.get('set-cookie'), null);
  assert.deepEqual(await res.json(), { ok: false, error_code: 401 });
});

test('relay rejects invalid upstream payloads and never replays requests', async () => {
  for (const stub of [
    async () => new Response('<html>maintenance</html>'),
    async () => new Response('{"tooMuch":"' + 'x'.repeat(2_000_000) + '"}', { headers: { 'Content-Type': 'application/json' } }),
    async () => new Response('fail', { status: 302 }),
    async () => { throw new Error('timeout'); }
  ]) {
    let calls = 0;
    const res = await handleTelegramRelay(makeRequest('b2bInvoices'), () => { calls++; return stub(); });
    assert.equal(res.status, 502);
    assert.equal(calls, 1);
  }
});


test('unauthenticated readiness checks only the deployed relay and never call upstream', async () => {
  const res = await handleTelegramRelay(makeRequest('getTelegramProfile', { method: 'GET' }), unreachable);
  assert.equal(res.headers.get('access-control-allow-origin'), origin);
  assert.equal(res.headers.get('cache-control'), 'no-store');
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { ready: true, service: 'bankster-telegram-relay' });
  assert.equal((await handleTelegramRelay(makeRequest('b2bWorkspace', { method: 'GET' }), unreachable)).status, 405);
  const outside = await handleTelegramRelay(makeRequest('getTelegramProfile', { method: 'GET', headers: { origin: 'https://other.invalid' } }), unreachable);
  assert.equal(outside.status, 403);
  assert.equal(outside.headers.get('access-control-allow-origin'), null);
});
