import { isTonAddress, parseTonAmountToNano } from "./ton-transfer.ts";

// https://docs.ton.org/onboarding/wallet-apps/deep-links — only a transfer request, not a payment confirmation.
const USDT_MASTER = "EQCxE6mUtQJKFnGfaROTKOt1lZbDiiX1kCixRv7Nw2Id_sDs";

export function receiveLink(address: string, chain: string | undefined, asset: "TON" | "USDT", amount: string): string | null {
  if (chain !== "-239" || address.length !== 48 || !isTonAddress(address) || !/^[EU]Q/.test(address)) return null;
  if (asset !== "TON" && asset !== "USDT") return null;
  const value = amount.trim().replace(",", ".");
  if (value.length > 30 || (asset === "USDT" && /\.\d{7,}/.test(value))) return null;
  const nano = parseTonAmountToNano(value);
  if (nano === null) return null;
  const query = asset === "USDT" ? `jetton=${USDT_MASTER}&amount=${nano / 1000n}` : `amount=${nano}`;
  return `https://app.tonkeeper.com/transfer/${address}?${query}`;
}
