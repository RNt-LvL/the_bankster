/** Check the response against the raw account selected by TON Connect, not a previous wallet. */
export function isCurrentTonWalletResponse(value: unknown, rawAddress: string): boolean {
  if (!value || typeof value !== "object" || !rawAddress) return false;
  const data = value as Record<string, unknown>;
  const atomic = (v: unknown) => typeof v === "string" && /^[0-9]+$/.test(v);
  return data.address === rawAddress.toLowerCase() && atomic(data.balanceNano) &&
    (data.usdtBalance === null || atomic(data.usdtBalance)) &&
    Array.isArray(data.transactions) && typeof data.fetchedAt === "string" &&
    Number.isFinite(Date.parse(data.fetchedAt));
}
