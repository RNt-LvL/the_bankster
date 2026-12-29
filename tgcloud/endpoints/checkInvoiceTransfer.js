import { cache, EndpointError, fetch } from 'sdk';
import { normalizeTonAddress } from '../lib/ton-address.js';
import { readBoundedJson, acquireProviderSlot } from '../lib/ton-account.js';
import { observeInvoice } from '../lib/invoice-observation.js';

export default async function (input, ctx) {
  const user = ctx?.initData?.user?.id;
  if (!Number.isSafeInteger(user) || user <= 0) throw new EndpointError('Telegram required', { code: 'TELEGRAM_USER_REQUIRED' });
  const address = normalizeTonAddress(input?.address);
  const query = {address, amount: input?.amount, currency: input?.currency, reference: input?.reference, beforeLt: input?.beforeLt};
  if (!address || typeof query.amount !== 'string' || typeof query.reference !== 'string' || !observeInvoice({ events: [] }, query)) {
    throw new EndpointError('Invalid request', { code: 'INVALID_REQUEST' });
  }
  if (!await cache.add('bankster:receipt:' + user, 1, {ttl: 8}) || !await acquireProviderSlot(cache, 'tonapi.io', 5)) {
    throw new EndpointError('Retry later', { code: 'TOO_MANY_REQUESTS' });
  }
  try {
    const response = await fetch('https://tonapi.io/v2/accounts/' + encodeURIComponent(address) + '/events?limit=20' + (query.beforeLt === undefined ? '' : '&before_lt=' + encodeURIComponent(query.beforeLt)), {
      headers: { accept: 'application/json' },
      ...(typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function' ? { signal: AbortSignal.timeout(7_000) } : {})
    });
    const observation = response.ok && observeInvoice(await readBoundedJson(response), query);
    if (observation) return observation;
  } catch { /* do not expose upstream details or turn provider failures into misses */ }
  throw new EndpointError('Unavailable', { code: 'PROVIDER_UNAVAILABLE' });
}
