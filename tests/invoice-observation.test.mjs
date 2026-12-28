import test from 'node:test';
import assert from 'node:assert/strict';
import { observeInvoice } from '../tgcloud/lib/invoice-observation.js';
import { normalizeTonAddress } from '../tgcloud/lib/ton-address.js';
const address = '0:'+'1'.repeat(64), sender = {address:'0:'+'2'.repeat(64)};
const reference='BK-'+'9'.repeat(32);
const query={address,amount:'1234500',currency:'USDT',reference};
const jetton={address: normalizeTonAddress('EQCxE6mUtQJKFnGfaROTKOt1lZbDiiX1kCixRv7Nw2Id_sDs'), decimals:6};
const transfer={comment:reference,recipient:{address},sender,jetton,amount:'1234500'};
const action={type:'JettonTransfer',status:'ok',JettonTransfer:transfer};
const event={account:{address},timestamp:1770000000,event_id:'b'.repeat(64),in_progress:false,is_scam:false,actions:[action]};
const check=(e,q=query)=>observeInvoice({events:[e]},q).matches.length;
test('USDT matches only final incoming exact master, amount and comment',()=>{
 assert.ok(jetton.address); assert.equal(check(event),1);
 for (const patch of [{in_progress:true},{is_scam:true},{actions:[{...action,status:'failed'}]},{event_id:'no'}]) assert.equal(check({...event,...patch}),0);
 for (const patch of [{jetton:{...jetton,address}},{amount:'1234501'},{recipient:sender},{comment:'other'},{refund:true},{sender:{address}}]) assert.equal(check({...event,actions:[{...action,JettonTransfer:{...transfer,...patch}}]}),0);
});
test('TON retains exact integer and rejects ambiguous precision',()=>{
 const ton=(amount)=>check({...event,actions:[{type:'TonTransfer',status:'ok',TonTransfer:{comment:reference,recipient:{address},sender,amount}}]}, {...query,currency:'TON',amount:String(amount)});
 assert.equal(ton(1234500),1);assert.equal(ton(Number.MAX_SAFE_INTEGER+1),0);
 assert.equal(observeInvoice({events:[event,event]},query).matches.length,2);
});

test('receipt page cursor is exact and must move backwards; invalid cursors cannot reach provider',()=>{
 const events=Array(20).fill(event);
 assert.equal(observeInvoice({events,next_from:25713146000001},query).nextCursor,'25713146000001');
 assert.equal(observeInvoice({events,next_from:25713146000001},{...query,beforeLt:'25713146000001'}).nextCursor,undefined);
 for(const next_from of [0,-5,1.5,Number.MAX_SAFE_INTEGER+1,'1e9','1&limit=100']) assert.equal(observeInvoice({events,next_from},query).nextCursor,undefined);
 assert.equal(observeInvoice({events:[]},{...query,beforeLt:'2&limit=100'}),null);
 assert.equal(observeInvoice({events:[event],next_from:10},query).nextCursor,undefined);
});
