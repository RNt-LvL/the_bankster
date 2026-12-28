import { normalizeTonAddress } from './ton-address.js';

// Read-only evidence for the UI, never an authorization to credit an account.
const master = normalizeTonAddress('EQCxE6mUtQJKFnGfaROTKOt1lZbDiiX1kCixRv7Nw2Id_sDs');
// TonAPI exposes next_from as int64. Never round a cursor or advance forever.
export function receiptCursor(value) {
  const text = typeof value === 'string' ? value : Number.isSafeInteger(value) ? String(value) : '';
  return /^[1-9]\d{0,15}$/.test(text) && Number.isSafeInteger(Number(text)) ? text : null;
}
export function observeInvoice(payload, { address, amount, reference, currency, beforeLt }) {
  if (!Array.isArray(payload?.events) || payload.events.length > 20 || !normalizeTonAddress(address) ||
      !/^BK-[0-9a-f]{32}$/.test(reference) || !/^[1-9]\d{0,19}$/.test(amount) || !['TON','USDT'].includes(currency) || (beforeLt !== undefined && !receiptCursor(beforeLt))) return null;
  const kind = currency === 'TON' ? 'TonTransfer' : 'JettonTransfer';
  const matches = [];
  const seen = new Map();
  for (const event of payload.events) {
    if (!event || typeof event.in_progress !== 'boolean' || typeof event.is_scam !== 'boolean' ||
        !Array.isArray(event.actions) || typeof event.event_id !== 'string' ||
        !/^[a-f0-9]{64}$/i.test(event.event_id) || normalizeTonAddress(event.account?.address) !== address ||
        !Number.isSafeInteger(event.timestamp) || event.timestamp <= 0 ||
        event.timestamp > 8_640_000_000_000) return null;
    const eventId = event.event_id.toLowerCase();
    // Identical repeats are harmless. Conflicting evidence for the same ID
    // must not depend on which version arrived first.
    const evidence = JSON.stringify([event.timestamp, event.in_progress, event.is_scam, event.actions]);
    if (seen.has(eventId)) {
      if (seen.get(eventId) !== evidence) return null;
      continue;
    }
    seen.set(eventId, evidence);
    if (event.in_progress || event.is_scam) continue;
    for (const action of event.actions) {
      if (!action || typeof action.type !== 'string' || !['ok', 'failed'].includes(action.status)) return null;
      if (action.type !== kind || action.status !== 'ok') continue;
      const transfer = action[kind];
      if (!transfer || typeof transfer !== 'object' || Array.isArray(transfer)) return null;
      if (transfer.comment !== undefined && typeof transfer.comment !== 'string') return null;
      if (transfer.comment !== reference || transfer.refund) continue;
      const recipient = normalizeTonAddress(transfer.recipient?.address);
      const sender = normalizeTonAddress(transfer.sender?.address);
      if (!recipient || !sender) return null;
      if (recipient !== address || sender === address) continue;
      if (currency === 'USDT') {
        const token = normalizeTonAddress(transfer.jetton?.address);
        if (!token || !Number.isSafeInteger(transfer.jetton?.decimals)) return null;
        if (token !== master || transfer.jetton.decimals !== 6) continue;
      }
      if (!(typeof transfer.amount === 'string' && /^\d+$/.test(transfer.amount)) &&
          !(Number.isSafeInteger(transfer.amount) && transfer.amount >= 0)) return null;
      if (String(transfer.amount) !== amount) continue;
      // A repeated event on the same page is counted once; two matching
      // actions within one event still require manual review.
      matches.push({ eventId, timestamp: event.timestamp });
    }
  }
  const result = { matches, scanned: payload.events.length };
  const next = receiptCursor(payload.next_from);
  if (result.scanned === 20 && next && (beforeLt === undefined || BigInt(next) < BigInt(beforeLt))) result.nextCursor = next;
  return result;
}
