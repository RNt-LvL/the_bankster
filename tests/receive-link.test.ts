import test from "node:test";
import assert from "node:assert/strict";
import { newPaymentReference, receiveLink, telegramRequest } from "../lib/receive-link.ts";

const address = "UQDYzZmfsrGzhObKJUw4gzdeIxEai3jAFbiGKGwxvxHinf4K";
const prefix = `https://app.tonkeeper.com/transfer/${address}?`;
test("payment requests preserve exact amounts and pin the official USDT master", () => {
  assert.equal(receiveLink(address, "-239", "USDT", "0,005"), prefix + "jetton=EQCxE6mUtQJKFnGfaROTKOt1lZbDiiX1kCixRv7Nw2Id_sDs&amount=5000");
  assert.equal(receiveLink(address, "-239", "TON", "1.000000001"), prefix + "amount=1000000001");
});
test("rejects testnet, invalid recipients, zero and excess precision", () => {
  assert.equal(receiveLink(address, "-3", "USDT", "1"), null);
  assert.equal(receiveLink(address + "?", "-239", "TON", "1"), null);
  for (const amount of ["", "-1", "0", "1.0000001", "1e3", "1,2.3", "1&amount=4"]) {
    assert.equal(receiveLink(address, "-239", "USDT", amount), null);
  }
});

test("Telegram keeps the full nested URL and exact asset in the share dialog", () => {
  for (const [asset, amount] of [["TON", "0.000000001"], ["USDT", "2,000001"]] as const) {
    const share = new URL(telegramRequest(address, "-239", asset, amount, "Запросить перевод")!);
    assert.equal(share.origin + share.pathname, "https://t.me/share/url");
    assert.deepEqual([...share.searchParams.keys()], ["url", "text"]);
    assert.equal(share.searchParams.get("url"), receiveLink(address, "-239", asset, amount));
    assert.equal(share.searchParams.get("text"), `Запросить перевод: ${amount.replace(",", ".")} ${asset} · TON mainnet\n→ ${address}`);
  }
  assert.equal(telegramRequest(address, "-3", "TON", "1", "Request"), null);
  assert.equal(telegramRequest(address, "-239", "USDT", "0.0000001", "Request"), null);
});


test("optional personal comment is retained exactly in both the link and manual details", () => {
  const reference = newPaymentReference();
  assert.match(reference, /^BK-[0-9a-f]{32}$/);
  assert.notEqual(newPaymentReference(), reference);
  const share = new URL(telegramRequest(address, "-239", "USDT", "2,000001", "Request", reference)!);
  const link = new URL(share.searchParams.get("url")!);
  assert.equal(link.searchParams.get("text"), reference);
  assert.equal(link.searchParams.get("amount"), "2000001");
  assert.ok(share.searchParams.get("text")?.endsWith(`💬 ${reference}`));
  assert.equal(receiveLink(address, "-239", "USDT", "1", `${reference}&amount=1`), null);
});
