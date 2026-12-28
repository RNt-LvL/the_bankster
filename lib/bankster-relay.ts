import { readBoundedJson } from './bounded-json.ts';

const origin = 'https://bankster-cdn.onrender.com';
const upstream = 'https://app8830868593.tgcloud.ai';
const prefix = '/api/bankster-relay/';
const methods = new Set([
  'getTelegramProfile', 'getTonAccount', 'checkInvoiceTransfer',
  'b2bWorkspace', 'b2bOrganizations', 'b2bCustomers', 'b2bInvoices', 'b2bAudit',
  'b2bMembers', 'b2bInvitations', 'b2bAcceptInvitation', 'b2bTransferOwnership',
  'b2bMigrationImport', 'tonTestnetDeposits', 'tonTestnetObservations', 'tonTestnetObservationCheck'
]);
const responseHeaders = {
  'Cache-Control': 'no-store', 'Content-Type': 'application/json; charset=utf-8',
  'X-Content-Type-Options': 'nosniff', Vary: 'Origin'
};
const cors = { ...responseHeaders, 'Access-Control-Allow-Origin': origin };
const error = (status: number, headers: HeadersInit = cors) => new Response(JSON.stringify({
  ok: false, error_code: status, error_type: status === 401 ? 'TG_REJECTED' : 'TG_RELAY'
}), { status, headers });
const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);
const byteLength = (text: string) => Buffer.byteLength(text, 'utf8');

export async function handleTelegramRelay(request: Request, fetchUpstream = fetch): Promise<Response> {
  const { pathname, search } = new URL(request.url);
  const method = pathname.startsWith(prefix) ? pathname.slice(prefix.length) : '';
  if (request.headers.get('origin') !== origin) return error(403, responseHeaders);
  if (!methods.has(method) || search) return error(404);
  // Credential-free readiness probe: identifies the actual deployed handler,
  // not a Render wake-up page, before the client sends the Telegram launch.
  if (request.method === 'GET' && method === 'getTelegramProfile') {
    return new Response('{"ready":true,"service":"bankster-telegram-relay"}', { status: 200, headers: cors });
  }
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: {
    ...cors, 'Access-Control-Allow-Methods': 'POST, OPTIONS', 'Access-Control-Max-Age': '600'
  } });
  if (request.method !== 'POST') return error(405);
  // Use only the CORS-safelisted POST transport; no second source of identity.
  const contentType = request.headers.get('content-type')?.split(';', 1)[0].trim().toLowerCase();
  if (contentType !== 'text/plain') return error(415);
  if (request.headers.has('authorization')) return error(400);
  const parsed = await readBoundedJson(request, 45_000);
  if (!parsed.ok) return error(parsed.reason === 'too_large' ? 413 : 400);
  if (!isRecord(parsed.value)) return error(400);
  const { authorization, input } = parsed.value;
  if (typeof authorization !== 'string' || authorization.length > 11_000 ||
      !/^TMA [A-Za-z0-9+/]+={0,2}$/.test(authorization)) return error(401);
  if (!isRecord(input)) return error(400);
  const body = JSON.stringify(input);
  if (byteLength(body) > 32_768) return error(413);
  try {
    const response = await fetchUpstream(`${upstream}/api/${method}`, {
      method: 'POST', redirect: 'error', cache: 'no-store',
      signal: AbortSignal.any([request.signal, AbortSignal.timeout(17_000)]),
      headers: { authorization, 'Content-Type': 'application/json', Accept: 'application/json' }, body
    });
    const responseType = response.headers.get('content-type')?.split(';', 1)[0].trim().toLowerCase();
    if (response.status < 200 || (response.status >= 300 && response.status < 400) || responseType !== 'application/json') {
      void response.body?.cancel().catch(() => undefined);
      return error(502);
    }
    const result = await readBoundedJson(response, 2_000_000);
    if (!result.ok || !isRecord(result.value)) return error(502);
    return new Response(JSON.stringify(result.value), { status: response.status, headers: cors });
  } catch {
    // Do not retry: an upstream write may have completed before a network error.
    return error(502);
  }
}
