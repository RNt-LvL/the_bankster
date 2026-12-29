import { isTonAddress, parseTonAmountToNano } from "./ton-transfer.ts";

// https://docs.ton.org/onboarding/wallet-apps/deep-links — only a transfer request, not a payment confirmation.
const USDT_MASTER = "EQCxE6mUtQJKFnGfaROTKOt1lZbDiiX1kCixRv7Nw2Id_sDs";

export function receiveLink(address: string, chain: string | undefined, asset: "TON" | "USDT", amount: string, reference?: string): string | null {
  if (chain !== "-239" || address.length !== 48 || !isTonAddress(address) || !/^[EU]Q/.test(address)) return null;
  if (asset !== "TON" && asset !== "USDT") return null;
  if (reference !== undefined && !/^BK-[a-f0-9]{32}$/.test(reference)) return null;
  const value = amount.trim().replace(",", ".");
  if (value.length > 30 || (asset === "USDT" && /\.\d{7,}/.test(value))) return null;
  const nano = parseTonAmountToNano(value);
  if (nano === null) return null;
  const query = asset === "USDT" ? `jetton=${USDT_MASTER}&amount=${nano / 1000n}` : `amount=${nano}`;
  return `https://app.tonkeeper.com/transfer/${address}?${query}${reference ? `&text=${reference}` : ""}`;
}

// Keep manual payment details usable when the recipient cannot open Tonkeeper.
export function paymentRequestDetails(address: string, asset: "TON" | "USDT", amount: string, title: string, comment?: string): string {
  const lines = [`${title}: ${amount.trim().replace(",", ".")} ${asset} · TON mainnet`, `→ ${address}`];
  if (comment) lines.push(`💬 ${comment}`);
  return lines.join("\n");
}

// Derive the caption from the same validated inputs as the transfer URL.
export function telegramRequest(address: string, chain: string | undefined, asset: "TON" | "USDT", amount: string, title: string, reference?: string) {
  const url = receiveLink(address, chain, asset, amount, reference);
  if (!url) return null;
  const text = paymentRequestDetails(address, asset, amount, title, reference);
  return `https://t.me/share/url?${new URLSearchParams({ url, text })}`;
}

export function newPaymentReference(): string {
  const bytes = globalThis.crypto.getRandomValues(new Uint8Array(16));
  return "BK-" + Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}
