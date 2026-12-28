// Probe the public project gateway using deliberately invalid Telegram data.
// Local use: node scripts/check-render-relay.mjs http://127.0.0.1:3921
import assert from 'node:assert/strict';

const app = 'https://bankster-cdn.onrender.com';
const publicGateway = 'https://the-bankster-preview.onrender.com';
const gateway = process.argv[2] ?? publicGateway;
if (gateway !== publicGateway && !/^http:\/\/127\.0\.0\.1:[1-9]\d{0,4}$/.test(gateway)) {
  console.error('Use the published gateway or a loopback test server.');
  process.exit(1);
}
const route = new URL('/api/bankster-relay/getTelegramProfile', gateway);

async function probe(label, method, origin, headers = {}, body) {
  const res = await fetch(route, {
    method, headers: { origin, ...headers }, body,
    cache: 'no-store', credentials: 'omit', redirect: 'error', signal: AbortSignal.timeout(35_000)
  });
  console.log(`${label}: HTTP ${res.status}`);
  return res;
}
const cors = res => assert.equal(res.headers.get('access-control-allow-origin'), app, 'Wrong app origin');
const json = res => assert.match(res.headers.get('content-type') ?? '', /^application\/json(?:;|$)/i, 'Expected JSON');

try {
  const readiness = await probe('Readiness (no launch data)', 'GET', app);
  assert.equal(readiness.status, 200, 'Gateway not ready or not deployed');
  cors(readiness);
  json(readiness);
  const marker = await readiness.json();
  assert.ok(marker?.ready === true && marker?.service === 'bankster-telegram-relay', 'Unexpected readiness marker');

  const options = await probe('Preflight', 'OPTIONS', app, { 'access-control-request-method': 'POST' });
  assert.equal(options.status, 204, 'Preflight rejected');
  cors(options);

  const headers = { 'content-type': 'text/plain;charset=UTF-8' };
  const foreign = await probe('Wrong origin', 'POST', 'https://other.invalid', headers, '{}');
  assert.equal(foreign.status, 403, 'Wrong origin not rejected');
  assert.equal(foreign.headers.get('access-control-allow-origin'), null, 'Unexpected CORS permission');
  await foreign.body?.cancel();

  const body = JSON.stringify({ authorization: `TMA ${btoa('invalid')}`, input: {} });
  const rejected = await probe('Invalid Telegram launch', 'POST', app, headers, body);
  assert.equal(rejected.status, 401, 'Synthetic launch must be rejected');
  cors(rejected);
  json(rejected);
  assert.ok((await rejected.json())?.error_type === 'UNAUTHORIZED', 'Expected Telegram rejection');
  console.log('Gateway check passed. Regional and genuine Telegram sign-in checks are separate.');
} catch (error) {
  console.error(`Gateway check failed: ${error instanceof assert.AssertionError ? error.message : 'network error, invalid response, or timeout'}. Do not activate the client.`);
  process.exitCode = 1;
}
