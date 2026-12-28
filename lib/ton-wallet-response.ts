/** Check the response against the raw account selected by TON Connect, not a previous wallet. */
export function isCurrentTonWalletResponse(value: unknown, rawAddress: string): boolean {
  if (!value || typeof value !== "object" || !rawAddress) return false;
  const data = value as Record<string, unknown>;
  const native = data.balanceNano === null ? data.fetchedAt === null :
    typeof data.balanceNano === 'string' && /^[0-9]+$/.test(data.balanceNano) && typeof data.fetchedAt === "string" && Number.isFinite(Date.parse(data.fetchedAt));
  return native && (data.usdtBalance === null || (typeof data.usdtBalance === 'string' && /^[0-9]+$/.test(data.usdtBalance))) &&
    isCurrentTonHistory(value, rawAddress);
}

export function isCurrentTonHistory(value: unknown, rawAddress: string): boolean {
  if (!value || typeof value !== 'object' || !rawAddress) return false;
  const data = value as Record<string, unknown>;
  const atomic = (v: unknown) => typeof v === "string" && /^[0-9]+$/.test(v);
  const txShape = (value: unknown) => {
    if (!value || typeof value !== 'object') return false;
    const tx = value as Record<string, unknown>;
    const timestamp = tx.timestamp;
    return atomic(tx.incomingNano) && (timestamp === null || (typeof timestamp === 'number' && Number.isFinite(timestamp) && timestamp > 0)) &&
      Array.isArray(tx.outgoing) && tx.outgoing.every((item: unknown) => item !== null && typeof item === 'object' && atomic((item as Record<string,unknown>).nano));
  };
  return data.address === rawAddress.toLowerCase() &&
    Array.isArray(data.transactions) && data.transactions.length <= 10 && data.transactions.every(txShape) &&
    (data.transactionsAvailable === undefined || typeof data.transactionsAvailable === 'boolean') &&
    (data.transactionsAvailable !== false || data.transactions.length === 0);
}

/** Render the on-chain amount without float rounding or suppression of dust. */
export function formatAtomicAmount(atomic: string | bigint, decimals: 6 | 9, locale: string): string {
  const value = typeof atomic === 'bigint' ? atomic : BigInt(atomic);
  const scale = 10n ** BigInt(decimals);
  const whole = (value / scale).toLocaleString(locale);
  const fraction = (value % scale).toString().padStart(decimals, '0').replace(/0+$/, '');
  if (!fraction) return whole;
  const separator = new Intl.NumberFormat(locale).formatToParts(1.1).find((part) => part.type === 'decimal')?.value ?? '.';
  const digits = new Intl.NumberFormat(locale, {useGrouping:false,minimumIntegerDigits:fraction.length}).format(Number(fraction));
  return whole + separator + digits;
}

/** TonAPI uses hex; TON Center v2 returns the same 32 bytes as base64. */
export function transactionExplorerLink(hash: unknown): string | undefined {
  if (typeof hash !== 'string') return undefined;
  let hex: string;
  if (/^[0-9a-f]{64}$/i.test(hash)) {
    hex = hash.toLowerCase();
  } else {
    if (!/^[A-Za-z0-9+/]{43}=$/.test(hash)) return undefined;
    const bytes = atob(hash);
    if (bytes.length !== 32 || btoa(bytes) !== hash) return undefined;
    hex = Array.from(bytes, c => c.charCodeAt(0).toString(16).padStart(2, '0')).join('');
  }
  return `https://tonviewer.com/transaction/${hex}`;
}
