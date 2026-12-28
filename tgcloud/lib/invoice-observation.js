import { normalizeTonAddress } from './ton-address.js';

// Read-only evidence for the UI, never an authorization to credit an account.
const master = normalizeTonAddress('EQCxE6mUtQJKFnGfaROTKOt1lZbDiiX1kCixRv7Nw2Id_sDs');
// TonAPI exposes next_from as int64. Never round a cursor or advance forever.
export function receiptCursor(value) {
  const text = typeof value === 'string' ? value : Number.isSafeInteger(value) ? String(value) : '';
  return /^[1-9]\d{0,15}$/.test(text) && Number.isSafeInteger(Number(text)) ? text : null;
}
export function observeInvoice(payload, { address, amount, reference, currency, beforeLt }) {
  if (!Array.isArray(payload?.events) || !normalizeTonAddress(address) ||
      !/^BK-[0-9a-f]{32}$/.test(reference) || !/^[1-9]\d{0,19}$/.test(amount) || !['TON','USDT'].includes(currency) || (beforeLt !== undefined && !receiptCursor(beforeLt))) return null;
  const kind = currency === 'TON' ? 'TonTransfer' : 'JettonTransfer';
  const matches = [];
  for (const event of payload.events.slice(0,20)) {
    if (event?.in_progress !== false || event.is_scam !== false || !Array.isArray(event.actions) ||
        !/^[a-f0-9]{64}$/i.test(event.event_id) || normalizeTonAddress(event.account?.address) !== address ||
        !Number.isSafeInteger(event.timestamp) || event.timestamp <= 0) continue;
    for (const action of event.actions) {
      if (action?.type !== kind || action.status !== 'ok') continue;
      const transfer = action[kind];
      if (!transfer || transfer.comment !== reference || transfer.refund || normalizeTonAddress(transfer.recipient?.address) !== address ||
          !normalizeTonAddress(transfer.sender?.address) || normalizeTonAddress(transfer.sender.address) === address) continue;
      if (currency === 'USDT' && (!master || normalizeTonAddress(transfer.jetton?.address) !== master || transfer.jetton.decimals !== 6)) continue;
      if (typeof transfer.amount !== 'string' && !Number.isSafeInteger(transfer.amount)) continue;
      if (String(transfer.amount) !== amount) continue;
      matches.push({ eventId: event.event_id, timestamp: event.timestamp });
    }
  }
  const result = { matches, scanned: Math.min(payload.events.length,20) };
  const next = receiptCursor(payload.next_from);
  if (result.scanned === 20 && next && (beforeLt === undefined || BigInt(next) < BigInt(beforeLt))) result.nextCursor = next;
  return result;
}
