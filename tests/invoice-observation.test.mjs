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
 for (const patch of [{in_progress:true},{is_scam:true},{actions:[{...action,status:'failed'}]}]) assert.equal(check({...event,...patch}),0);
 for (const patch of [{jetton:{...jetton,address}},{amount:'1234501'},{recipient:sender},{comment:'other'},{refund:true},{sender:{address}}]) assert.equal(check({...event,actions:[{...action,JettonTransfer:{...transfer,...patch}}]}),0);
});
test('TON retains exact integer and rejects ambiguous precision',()=>{
 const ton=(amount)=>check({...event,actions:[{type:'TonTransfer',status:'ok',TonTransfer:{comment:reference,recipient:{address},sender,amount}}]}, {...query,currency:'TON',amount:String(amount)});
 assert.equal(ton(1234500),1);
 assert.equal(observeInvoice({events:[event,event]},query).matches.length,1);
 assert.equal(observeInvoice({events:[{...event,actions:[action,action]}]},query).matches.length,2);
});

test('receipt page cursor is exact and must move backwards; invalid cursors cannot reach provider',()=>{
 const events=Array(20).fill(event);
 assert.equal(observeInvoice({events,next_from:25713146000001},query).nextCursor,'25713146000001');
 assert.equal(observeInvoice({events,next_from:25713146000001},{...query,beforeLt:'25713146000001'}).nextCursor,undefined);
 for(const next_from of [0,-5,1.5,Number.MAX_SAFE_INTEGER+1,'1e9','1&limit=100']) assert.equal(observeInvoice({events,next_from},query).nextCursor,undefined);
 assert.equal(observeInvoice({events:[]},{...query,beforeLt:'2&limit=100'}),null);
 assert.equal(observeInvoice({events:[event],next_from:10},query).nextCursor,undefined);
});


test('invalid or ambiguous provider evidence is unavailable, not an empty page',()=>{
 for(const row of [null, {...event,event_id:'no'}, {...event,in_progress:null}, {...event,account:sender},
   {...event,timestamp:8_640_000_000_001}, {...event,actions:[null]}, {...event,actions:[{...action,JettonTransfer:null}]},
   {...event,actions:[{...action,JettonTransfer:{...transfer,amount:'1e9'}}]}]) {
   assert.equal(observeInvoice({events:[row]},query),null);
 }
 const value=Number.MAX_SAFE_INTEGER+1;
 const ton={type:'TonTransfer',status:'ok',TonTransfer:{...transfer,amount:value}};
 assert.equal(observeInvoice({events:[{...event,actions:[ton]}]},{...query,currency:'TON',amount:String(value)}),null);
});

test('oversized pages and conflicting versions of the same event cannot prove a receipt',()=>{
 assert.equal(observeInvoice({events:Array(21).fill(event)},query),null);
 for (const other of [{...event,in_progress:true},{...event,is_scam:true},{...event,actions:[]},
   {...event,timestamp:event.timestamp+1},{...event,actions:[{...action,status:'failed'}]}]) {
   assert.equal(observeInvoice({events:[event,other]},query),null);
   assert.equal(observeInvoice({events:[other,event]},query),null);
 }
 assert.equal(observeInvoice({events:[event,{...event,event_id:event.event_id.toUpperCase()}]},query).matches.length,1);
});
