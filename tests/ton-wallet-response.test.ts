import test from "node:test";
import assert from "node:assert/strict";
import { isCurrentTonWalletResponse, transactionExplorerLink } from "../lib/ton-wallet-response.ts";

const address = "0:" + "a".repeat(64);
const account = { address, balanceNano: "123456789", usdtBalance: null, transactions: [], fetchedAt: "2026-12-27T00:00:00Z" };

test("accepts decimal nanoTON strings including a real zero balance", () => {
  assert.ok(isCurrentTonWalletResponse(account, address.toUpperCase()));
  assert.ok(isCurrentTonWalletResponse({ ...account, balanceNano: "0", usdtBalance: "1000000" }, address));
});

test("rejects malformed or stale wallet data", () => {
  for (const balanceNano of ["", "-1", "12.3", "\\d", 1, null]) {
    assert.equal(isCurrentTonWalletResponse({ ...account, balanceNano }, address), false);
  }
  assert.equal(isCurrentTonWalletResponse(account, "0:" + "b".repeat(64)), false);
  assert.equal(isCurrentTonWalletResponse({ ...account, usdtBalance: "invalid" }, address), false);
  assert.equal(isCurrentTonWalletResponse({ ...account, fetchedAt: "invalid" }, address), false);
});

import { formatAtomicAmount } from "../lib/ton-wallet-response.ts";
test('renders exact TON and USDT atomic amounts, including dust and unsafe integers', () => {
  assert.equal(formatAtomicAmount('1',9,'en-US'),'0.000000001');
  assert.equal(formatAtomicAmount('1',6,'en-US'),'0.000001');
  assert.equal(formatAtomicAmount('1200010',6,'ru-RU'),'1,20001');
  assert.equal(formatAtomicAmount('9007199254740993000001',6,'en-US'),'9,007,199,254,740,993.000001');
  assert.equal(formatAtomicAmount('0',9,'en-US'),'0');
});
test('rejects malformed atomic amounts in transaction replies', () => {
  const tx = {incomingNano:'1',timestamp:12345,outgoing:[{nano:'5'}]};
  assert.equal(isCurrentTonWalletResponse({...account,transactions:[tx]},address),true);
  assert.equal(isCurrentTonWalletResponse({...account,transactions:[{...tx,incomingNano:'not-a-number'}]},address),false);
  assert.equal(isCurrentTonWalletResponse({...account,transactions:[{...tx,outgoing:[null]}]},address),false);
});


test('partial snapshots distinguish unavailable balances from zero and never imply fresh native funds', () => {
  const partial = {...account, balanceNano:null, fetchedAt:null, usdtBalance:'123', transactionsAvailable:false};
  assert.ok(isCurrentTonWalletResponse(partial, address));
  assert.equal(isCurrentTonWalletResponse({...partial, fetchedAt:account.fetchedAt},address),false);
  assert.equal(isCurrentTonWalletResponse({...partial, balanceNano:'0'},address),false);
  assert.equal(isCurrentTonWalletResponse({...partial, transactions:[{incomingNano:'0',timestamp:null,outgoing:[]}]},address),false);
});

test('explorer links use only canonical 32-byte hashes from either provider', () => {
  const bytes = Buffer.from(Array.from({length:32}, (_,i) => 255-i));
  const hex = bytes.toString('hex');
  const base64 = bytes.toString('base64');
  const expected = 'https://tonviewer.com/transaction/' + hex;
  assert.equal(transactionExplorerLink(hex.toUpperCase()), expected);
  assert.equal(transactionExplorerLink(base64), expected);
  for (const bad of [null, 1, 'abc', '../account', hex + '?a=1', base64.slice(0,-1), 'A'.repeat(42)+'B=']) {
    assert.equal(transactionExplorerLink(bad), undefined);
  }
});
