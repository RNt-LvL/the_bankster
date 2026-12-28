import test from 'node:test';
import assert from 'node:assert/strict';
import { mergeReceiptPage } from '../lib/receipt-pages.ts';
const hit = {eventId:'a'.repeat(64), timestamp:1770000000};
const page = {scanned:20,matches:[hit],nextCursor:'40'};
test('a boundary replay is not a second payment; conflicts are unavailable',()=>{
  const next = {scanned:1,matches:[{...hit,eventId:hit.eventId.toUpperCase()}]};
  assert.deepEqual(mergeReceiptPage(next,[hit],'40'),[hit]);
  assert.equal(mergeReceiptPage({...next,matches:[{...hit,timestamp:hit.timestamp+1}]},[hit],'40'),null);
  assert.equal(mergeReceiptPage({...next,matches:[hit,hit]},[hit],'40'),null);
  assert.equal(mergeReceiptPage({...next,matches:[hit,{...hit,timestamp:hit.timestamp+1}]},[]),null);
  assert.deepEqual(mergeReceiptPage({...page,matches:[hit,hit]},[]),[hit,hit]);
  assert.deepEqual(mergeReceiptPage({...next,matches:[{...hit,eventId:'b'.repeat(64)}]},[hit],'40')?.length,2);
  assert.deepEqual(mergeReceiptPage({...next,matches:[]},[hit]),[]);
});
test('reject impossible event counts and unsafe cursors',()=>{
  for (const invalid of [{...page,scanned:0},{...page,scanned:1},{...page,scanned:21},{...page,nextCursor:'41'},{...page,nextCursor:'40'},{...page,nextCursor:'1e2'},{scanned:1,matches:[hit,{...hit,eventId:'b'.repeat(64)}]}]) {
    assert.equal(mergeReceiptPage(invalid,[hit],'40'),null);
  }
  assert.deepEqual(mergeReceiptPage({...page,nextCursor:'39'},[hit],'40'),[hit]);
});
