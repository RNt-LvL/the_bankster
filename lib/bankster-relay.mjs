const origin='https://bankster-cdn.onrender.com';
const upstream='https://app8830868593.tgcloud.ai';
const routes=new Set('getTelegramProfile getTonAccount checkInvoiceTransfer b2bWorkspace b2bOrganizations b2bCustomers b2bInvoices b2bAudit b2bMembers b2bInvitations b2bAcceptInvitation b2bTransferOwnership b2bMigrationImport tonTestnetDeposits tonTestnetObservations tonTestnetObservationCheck'.split(' '));
const cors={'access-control-allow-origin':origin,'access-control-allow-methods':'POST, OPTIONS','access-control-allow-headers':'authorization, content-type','access-control-max-age':'600','vary':'Origin','cache-control':'no-store','content-type':'application/json; charset=utf-8','x-content-type-options':'nosniff'};
const fail=(status)=>new Response(JSON.stringify({ok:false,error_code:status,error_type:status===401?'TG_REJECTED':'TG_RELAY'}),{status,headers:cors});
export default {async fetch(req){
  const prefix='/api/bankster-relay/';
  const url=new URL(req.url), name=url.pathname.slice(prefix.length);
  if(req.headers.get('origin')!==origin||!url.pathname.startsWith(prefix)||!routes.has(name))return fail(403);
  if(req.method==='OPTIONS')return new Response(null,{status:204,headers:cors});
  if(req.method!=='POST')return fail(405);
  let auth=req.headers.get('authorization')||'';
  const simple=req.headers.get('content-type')?.split(';')[0].trim().toLowerCase()==='text/plain';
  if(!simple&&!/^TMA [A-Za-z0-9+/]+={0,2}$/.test(auth))return fail(401);
  try{
    const raw=await req.text();
    if(raw.length>45000)return fail(413);
    let input=JSON.parse(raw);
    if(simple){
      // CORS-safelisted body transport; never accept two identity sources.
      if(auth||!input||typeof input!=='object'||Array.isArray(input))return fail(400);
      auth=typeof input.authorization==='string'?input.authorization:'';
      input=input.input;
    }
    if(auth.length>11000||!/^TMA [A-Za-z0-9+/]+={0,2}$/.test(auth))return fail(401);
    if(!input||typeof input!=='object'||Array.isArray(input))return fail(400);
    const body=JSON.stringify(input);
    if(body.length>32768)return fail(413);
    const res=await fetch(upstream+'/api/'+name,{method:'POST',headers:{authorization:auth,'content-type':'application/json',accept:'application/json'},body,redirect:'error',signal:AbortSignal.timeout(17000)});
    const text=await res.text();
    if(text.length>2000000)return fail(502);
    return new Response(text,{status:res.status,headers:cors});
  }catch{return fail(502);}
}};
