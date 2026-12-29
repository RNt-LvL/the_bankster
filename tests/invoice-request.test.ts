import { test } from 'node:test';
import assert from 'node:assert/strict';
import { invoiceRequest } from '../lib/invoice-request.ts';
const wallet = 'UQDYzZmfsrGzhObKJUw4gzdeIxEai3jAFbiGKGwxvxHinf4K';
const draft = { status: 'Draft', amount: '100.000001000', currency: 'USDT' as const, customer: 'confidential', id: 'secret-id' };
test('USDT invoice keeps precision, avoids sharing PII and leaves status unchanged', () => {
  const request = invoiceRequest(draft, wallet, '-239', 'owner', 'Запросить перевод')!;
  assert.equal(new URL(request.link).searchParams.get('amount'), '100000001');
  assert.equal(new URL(request.share).searchParams.get('url'), request.link);
  assert.ok(!request.share.includes('confidential') && !request.share.includes('secret-id'));
  assert.equal(draft.status, 'Draft');
});
test('no links for void invoices, nonowners, other networks, rounding or invalid amounts', () => {
  for (const role of ['admin','accountant','viewer',undefined]) assert.equal(invoiceRequest(draft, wallet, '-239', role, 'test'), null);
  for (const amount of ['0.000000001','0','-1','1e3','1.2&amount=0','1.234567890']) assert.equal(invoiceRequest({...draft, amount}, wallet, '-239','owner','test'), null);
  assert.equal(invoiceRequest({...draft,status:'Void'},wallet,'-239','owner','test'),null);
  assert.equal(invoiceRequest(draft,wallet,'-3','owner','test'),null);
  assert.equal(invoiceRequest(draft,'','-239','owner','test'),null);
  const ton = invoiceRequest({...draft,currency:'TON',amount:'0.000000001'},wallet,'-239','owner','test')!;
  assert.equal(new URL(ton.link).search, '?amount=1');
});
import { paymentReference } from '../lib/invoice-request.ts';
test('invoice references are stable, isolated and embedded in the wallet link', async()=>{
 const ref=await paymentReference('business','secret-id',wallet);
 assert.equal(ref,await paymentReference('business','secret-id',wallet));
 assert.notEqual(ref,await paymentReference('business','second',wallet));
 const r=invoiceRequest(draft,wallet,'-239','owner','test',ref)!;
 assert.equal(new URL(r.link).searchParams.get('text'),ref);
 assert.equal(new URL(r.share).searchParams.get('url'),r.link);
 assert.equal(new URL(r.share).searchParams.get('text'), `test: 100.000001 USDT · TON mainnet\n→ ${wallet}\n💬 ${ref}`);
 assert.equal(r.details, new URL(r.share).searchParams.get('text'));
 assert.ok(!r.share.includes('secret-id'));
 assert.ok(!r.details.includes('confidential'));
});
