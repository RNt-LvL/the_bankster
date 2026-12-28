import { receiveLink, telegramRequest } from "./receive-link.ts";

export type InvoiceRequestInput = {
  amount: string; currency: "TON" | "USDT"; status: string;
};

// A draft is not payable automatically. No client info or internal IDs go to Telegram.
export function invoiceRequest(invoice: InvoiceRequestInput, address: string, chain: string | undefined, role: string | undefined, title: string) {
  if (role !== "owner" || invoice.status !== "Draft" || !/^\d{1,13}(?:\.\d{1,9})?$/.test(invoice.amount)) return null;
  const amount = invoice.amount.includes(".") ? invoice.amount.replace(/0+$/, "").replace(/\.$/, "") : invoice.amount;
  const link = receiveLink(address, chain, invoice.currency, amount);
  const share = telegramRequest(address, chain, invoice.currency, amount, title);
  return link && share ? { amount, link, share } : null;
}
