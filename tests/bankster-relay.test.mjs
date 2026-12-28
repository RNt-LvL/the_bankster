import { test } from 'node:test';
import assert from 'node:assert/strict';
import relay from '../lib/bankster-relay.mjs';
const origin='https://bankster-cdn.onrender.com';
function req(path,method='POST',headers={},body='{}'){
 return new Request('https://relay.example.test'+path,{ method,headers:{origin,'content-type':'application/json',...headers},...(['POST','PATCH'].includes(method)?{body}:{})});
}
test('relay exposes only explicit CORS origin and fixed routes; rejects missing or invalid credentials',async()=>{
 let res=await relay.fetch(req('/api/bankster-relay/getTelegramProfile','OPTIONS'));
 assert.equal(res.status,204);assert.equal(res.headers.get('access-control-allow-origin'),origin);
 assert.equal((await relay.fetch(req('/api/bankster-relay/getTelegramProfile','OPTIONS',{origin:'https://other.invalid'}))).status,403);
 assert.equal((await relay.fetch(req('/api/bankster-relay/unknown'))).status,403);
 assert.equal((await relay.fetch(req('/api/bankster-relay/getTelegramProfile'))).status,401);
});
test('relay forwards TMA authorization to Telegram without changing identity, and passes rejection back', async(t)=>{
 const auth='TMA '+btoa('synthetic invalid');
 const stub=t.mock.method(globalThis,'fetch',async(url,options)=>{
  assert.equal(url,'https://app8830868593.tgcloud.ai/api/getTelegramProfile');
  assert.equal(options.headers.authorization,auth);
  assert.equal(options.redirect,'error');
  assert.equal(options.body,'{}');
  return Response.json({ok:false,error_code:401,error_type:'UNAUTHORIZED'},{status:401});
 });
 const res=await relay.fetch(req('/api/bankster-relay/getTelegramProfile','POST',{authorization:auth}));
 assert.equal(res.status,401); assert.equal((await res.json()).ok,false);
 assert.equal(stub.mock.callCount(),1);
});

test('simple text POST preserves TMA and request body, rejecting foreign origins and ambiguous credentials',async(t)=>{
 const authorization='TMA '+btoa('opaque synthetic invalid');
 const input={method:'GET',body:{id:'fixture'}};
 const headers={'content-type':'text/plain;charset=UTF-8'};
 const body=JSON.stringify({authorization,input});
 const stub=t.mock.method(globalThis,'fetch',async(url,options)=>{
   assert.equal(url,'https://app8830868593.tgcloud.ai/api/b2bCustomers');
   assert.equal(options.headers.authorization,authorization);
   assert.deepEqual(JSON.parse(options.body),input);
   return Response.json({ok:false,error_code:401},{status:401});
 });
 assert.equal((await relay.fetch(req('/api/bankster-relay/b2bCustomers','POST',{...headers,origin:'https://other.invalid'},body))).status,403);
 assert.equal((await relay.fetch(req('/api/bankster-relay/b2bCustomers','POST',{...headers,authorization},body))).status,400);
 assert.equal((await relay.fetch(req('/api/bankster-relay/b2bCustomers','POST',headers,JSON.stringify({input})))).status,401);
 const res=await relay.fetch(req('/api/bankster-relay/b2bCustomers','POST',headers,body));
 assert.equal(res.status,401); assert.equal(res.headers.get('access-control-allow-origin'),origin);
 assert.equal(stub.mock.callCount(),1);
});
