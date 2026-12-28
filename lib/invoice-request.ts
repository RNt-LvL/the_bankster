import { paymentRequestDetails, receiveLink, telegramRequest } from "./receive-link.ts";

export type InvoiceRequestInput = {
  amount: string; currency: "TON" | "USDT"; status: string;
};

// A draft is not payable automatically. No client info or internal IDs go to Telegram.
export function invoiceRequest(invoice: InvoiceRequestInput, address: string, chain: string | undefined, role: string | undefined, title: string, reference?: string) {
  if (role !== "owner" || invoice.status !== "Draft" || !/^\d{1,13}(?:\.\d{1,9})?$/.test(invoice.amount)) return null;
  const amount = invoice.amount.includes(".") ? invoice.amount.replace(/0+$/, "").replace(/\.$/, "") : invoice.amount;
  const link = receiveLink(address, chain, invoice.currency, amount);
  const share = telegramRequest(address, chain, invoice.currency, amount, title);
  if (!link || !share) return null;
  if (!reference) return { amount, link, share, details: paymentRequestDetails(address, invoice.currency, amount, title) };
  if (!/^BK-[a-f0-9]{32}$/.test(reference)) return null;
  const target = new URL(link);
  target.searchParams.set("text", reference);
  const caption = new URL(share);
  caption.searchParams.set("url", target.href);
  const details = paymentRequestDetails(address, invoice.currency, amount, title, reference);
  caption.searchParams.set("text", details);
  return { amount, link: target.href, share: caption.href, details };
}

// The public transfer reference is opaque and reveals no customer data or internal ID.
export async function paymentReference(workspace: string, invoice: string, address: string) {
  if (!workspace || !invoice || !address) throw new Error('Missing invoice scope');
  const bytes = new TextEncoder().encode(JSON.stringify(['bankster-mainnet-v1', workspace, invoice, address]));
  const digest = new Uint8Array(await globalThis.crypto.subtle.digest('SHA-256', bytes));
  return 'BK-' + Array.from(digest.subarray(0,16), b => b.toString(16).padStart(2,'0')).join('');
}
