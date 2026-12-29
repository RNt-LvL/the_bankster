const { chromium, webkit, devices } = require('playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
// Use the production origin to exercise the exact transport. Interception below
// serves every request from local fixture files; there is no production traffic.
const canonical = 'https://app8830868593.tgcloud.ai';
const render = 'https://bankster-cdn.onrender.com';
const relay = 'https://br-little-pond-bg08380j-banksterrelay.compute.c-9.eu-central-1.aws.neon.tech';
const renderGateway = 'https://the-bankster-preview.onrender.com';
// All application routes and wallet callbacks below are isolated fixtures.
const build = path.resolve(__dirname, '../../dist');
const types = {'.js':'text/javascript','.css':'text/css','.html':'text/html','.json':'application/json','.svg':'image/svg+xml'};
const modes = [['direct', canonical], ['relay', render], ['gateway', render], ['frame', render]];
const sizes = [[390, {...devices['iPhone 13']}], [320, {viewport:{width:320,height:680}}], [1440, {viewport:{width:1440,height:900}}]];
const modeFilter = process.env.BANKSTER_SMOKE_MODE;
const sizeFilter = process.env.BANKSTER_SMOKE_WIDTH;
const selectedModes = modes.filter(([mode]) => !modeFilter || modeFilter === mode);
const selectedSizes = sizes.filter(([width]) => !sizeFilter || sizeFilter === String(width));
if (!selectedModes.length || !selectedSizes.length) throw Error('Invalid Bankster browser smoke selection');
(async()=>{
const browser=await (process.env.BANKSTER_WEBKIT === "1" ? webkit : chromium).launch();
try {
for (const [mode, base] of selectedModes) for (const [width, config] of selectedSizes) {
  const context = await browser.newContext({...config,ignoreHTTPSErrors:true,reducedMotion:"reduce"});
  const page = await context.newPage();
  page.setDefaultTimeout(9_000);
  try {
  const errors = [];
  const testnet = process.env.BANKSTER_SMOKE_TESTNET === "1";
  let denied=false, delay=false, release, late=false;
  let gatewayProbes = 0;
  const checkNew = process.env.BANKSTER_SMOKE_NEW_WORKSPACE === '1';
  const ambiguousCreate = checkNew && process.env.BANKSTER_SMOKE_CREATE_RESPONSE_LOST === '1';
  page.on('pageerror', e=>errors.push(e.message));
  await page.route('**/*',async r=>{
    const u=new URL(r.request().url());
    if(u.href === 'https://config.ton.org/wallets-v2.json') return r.fulfill({json:[{app_name:'tonkeeper',name:'Tonkeeper fixture',image:base+'/bankster-icon.svg',about_url:'https://example.test',platforms:['ios','browser'],bridge:[{type:'js',key:'tonkeeper'}]}]});
    if(u.pathname.startsWith('/api/')) {
      if ((mode === 'frame' || mode === 'gateway') && u.origin === relay) {
        assert.equal(u.pathname,'/api/getTelegramProfile','non-login requests must use the selected transport');
        return r.abort('failed');
      }
      if (mode === 'frame' && u.origin === renderGateway) throw Error('A working Telegram frame must skip the cold gateway');
      if (mode === 'gateway' && u.origin === canonical) return r.abort('failed');
      if (mode === 'gateway' && u.origin === renderGateway && r.request().method() === 'GET') {
        assert.equal(u.pathname,'/api/bankster-relay/getTelegramProfile');
        assert.equal(r.request().postData(),null);
        assert.equal(r.request().headers().authorization,undefined);
        gatewayProbes++;
        if (gatewayProbes === 1) {
          if (width < 700) await page.locator('.mobile-workspace-controls select').first().selectOption('business');
          else await page.getByRole('button',{name:'B2B',exact:true}).click();
          await page.getByText(/Starting the backup connection to Telegram/).waitFor();
          assert.equal(await page.evaluate(()=>window.fixture.calls.length),0);
          if (width < 700) await page.locator('.mobile-workspace-controls select').first().selectOption('personal');
          else await page.getByRole('button',{name:'B2C',exact:true}).click();
        }
        return r.fulfill({json:{ready:true,service:'bankster-telegram-relay'},headers:{'access-control-allow-origin':base}});
      }
      assert.equal(u.origin,mode==='relay'?relay:mode==='gateway'?renderGateway:canonical);
      const relayed = mode === 'relay' || mode === 'gateway';
      const cors={'access-control-allow-origin':base,'access-control-allow-methods':'POST, OPTIONS','access-control-allow-headers':'authorization,content-type'};
      assert.notEqual(r.request().method(),'OPTIONS','relay must avoid CORS preflight');
      const body=JSON.parse(r.request().postData());
      const auth=relayed?body.authorization:r.request().headers().authorization;
      assert.equal(auth, 'TMA ' + Buffer.from('synthetic-no-credentials').toString('base64'));
      const name = u.pathname.slice(mode==='gateway'?'/api/bankster-relay/'.length:5);
      if (name === 'getTelegramProfile') {
        // Force wallet restoration to win the startup race. A balance request
        // must not be dispatched until the server confirms the session.
        await page.getByRole('button',{name:'Wallet connected',exact:true}).waitFor();
        assert.equal(await page.evaluate(()=>window.fixture.calls.some(x=>x.name==='getTonAccount')),false);
      }
      if (name === 'getTonAccount' && await page.evaluate(()=>window.fixture.balanceUnavailable === true)) {
        return r.fulfill({status:503,headers:cors,json:{ok:false,error_type:'TON_PROVIDER_UNAVAILABLE'}});
      }
      if (name === 'checkInvoiceTransfer' && await page.evaluate(()=>window.fixture.receiptUnavailable === true)) {
        return r.fulfill({status:503,headers:cors,json:{ok:false,error_type:'PROVIDER_UNAVAILABLE'}});
      }
      if (name.startsWith('tonTestnet')) {
        if (delay && name==='tonTestnetObservationCheck') { await new Promise(resolve=>{release=resolve}); late=true; }
        if (denied) return r.fulfill({json:{ok:true,result:{status:404,payload:{error:'organization_not_found'}}},headers:cors});
        const {dispatchBanksterApiCore}=await import('../../tgcloud/lib/bankster-api-core.js');
        const identity={telegramUserId:42};
        const data={network:'ton-testnet',observationOnly:true,ledgerCredited:false,finalityStatus:'unverified'};
        const orgId=(relayed?body.input:body).query?.organizationId;
        if(name==='tonTestnetObservations') data.observations=[{transactionHash:(orgId==='second-org'?'c':'a').repeat(64),amountNano:'1000000000',observedAt:'2026-01-01T00:00:00.000Z',destination:'0:'+'b'.repeat(64),finalityStatus:'unverified'}];
        if(name==='tonTestnetDeposits') Object.assign(data,{newlyStored:1,observed:1,pageTransactions:1,historyPageComplete:true});
        if(name==='tonTestnetObservationCheck') data.checkResult='provider_seen';
        const result=await dispatchBanksterApiCore(name,relayed?body.input:body,{initData:{user:{id:42}}},{db:{get:async()=>({config_value:'neon_fallback'})},cache:{add:async()=>true},fetch:async()=>({ok:true,status:200,json:async()=>({identity,data})})});
        return r.fulfill({json:{ok:true,result},headers:cors});
      }
      const result = await page.evaluate(({name,input}) => window.fixture.call(name,input), {name,input:relayed?body.input:body});
      if (name==='b2bInvitations' && (relayed?body.input:body).method==='GET' && await page.evaluate(()=>window.fixture.inviteListUnavailable)) {
        return r.fulfill({status:503,headers:cors,json:{ok:false,error_type:'TG_RELAY'}});
      }
      if (name==='b2bTransferOwnership' && process.env.BANKSTER_SMOKE_TRANSFER_RESPONSE_LOST==='1') {
        return r.fulfill({status:503,headers:cors,json:{ok:false,error_type:'TG_RELAY'}});
      }
      if (ambiguousCreate && name === 'b2bWorkspace' && (relayed?body.input:body).method === 'POST') {
        return r.fulfill({status:503,headers:cors,json:{ok:false,error_type:'TG_RELAY'}});
      }
      return r.fulfill({json:{ok:true,result},headers:cors});
    }
    if(u.origin !== base && !((mode === 'frame' || mode === 'gateway') && u.origin === canonical && ['/telegram-bridge','/telegram-bridge.js'].includes(u.pathname))) return r.abort();
    const file = path.join(build,u.pathname==='/'?'index.html':u.pathname==='/telegram-bridge'?'/telegram-bridge.html':u.pathname);
    if(!fs.existsSync(file)) return r.fulfill({status:404,body:''});
    return r.fulfill({path:file,contentType:types[path.extname(file)]||'application/octet-stream'});
  });
  const testLimit = process.env.BANKSTER_SMOKE_LIMIT === "1";
  await context.addInitScript(({checkNew,testLimit,testnet})=>{
    const customers=[{id:'sample1',name:'Example Customer',email:'first@example.test',createdAt:'2026-03-01T00:00:00Z'},{id:'sample2',name:'Example Customer',email:'second@example.test',createdAt:'2026-03-01T00:00:00Z'}];
    const org={organizationId:'synthetic-org',name:'Example organization',role:'owner'};
    const members=[
      {userId:'neon-owner-uuid',displayName:'Fixture Owner',role:'owner',joinedAt:null},
      {userId:'neon-admin-uuid',displayName:'Fixture Admin',role:'admin',joinedAt:null},
      {userId:'neon-viewer-uuid',displayName:'Fixture Viewer',role:'viewer',joinedAt:null}
    ];
    const address='0:'+'1'.repeat(64);
    const invoice={id:'synthetic-invoice',customerId:'sample2',amount:'1.234567',currency:'USDT',status:'draft',description:'Synthetic UI test',dueDate:null,createdAt:'2026-03-01T00:00:00Z'};
    window.fixture={testnet,calls:[],shared:null,receiptMatches:[],role:'owner',walletRequests:[],hasWorkspace:!checkNew};
    window.Telegram={WebApp:{ready(){},expand(){},initData:'stale-synthetic',openTelegramLink(u){window.fixture.shared=u;}}};
    window.fixture.call=(name,input)=>{window.fixture.calls.push({name,input});
      if(name==='b2bInvitations' && input.method==='POST') {
        return {status:201,data:{id:'fixture-invitation',role:input.body.role,expiresAt:'2030-01-01T00:00:00Z',token:'A'.repeat(43)}};
      }
      if(name==='b2bInvitations' && input.method==='DELETE')return {data:{revoked:true}};
      if(name==='b2bTransferOwnership') {
        members.find(m=>m.role==='owner').role='admin';
        members.find(m=>m.userId===input.body.targetUserId).role='owner';
        window.fixture.role='admin';
        return {data:{transferred:true,newOwnerUserId:input.body.targetUserId}};
      }
      if(name==='b2bWorkspace'&&input.method==='POST')window.fixture.hasWorkspace=true; const result={getTelegramProfile:{telegramUserId:42},b2bWorkspace:{...org,organizationId:input.query?.organizationId||org.organizationId,role:window.fixture.role},b2bMembers:{data:members},b2bInvitations:{data:[]},b2bOrganizations:{data:window.fixture.hasWorkspace?[{...org,role:window.fixture.role},...(window.fixture.testnet?[{...org,organizationId:"second-org",name:"Second organization"}]:[])]:[]},b2bCustomers:{data:customers},b2bInvoices:{data:testLimit?[invoice,{...invoice,id:"older-invoice",customerId:"older-customer"}]:[invoice]},b2bMigrationImport:window.fixture.replicaFailure ?? {matches:true,organizationId:org.organizationId},getTonAccount:{address,balanceNano:window.fixture.partial?null:'1100000001',usdtBalance:'2000001',priceUsd:null,usdtPriceUsd:null,transactions:window.fixture.txRows ?? [],transactionsAvailable:window.fixture.historyAvailable === true,fetchedAt:window.fixture.partial?null:new Date().toISOString()},checkInvoiceTransfer:{matches:window.fixture.receiptMatches,scanned:input.beforeLt?6:20,...(input.beforeLt?{}:{nextCursor:"25713146000001"})}}; return result[name];};
    window.tonkeeper={tonconnect:{deviceInfo:{appName:'tonkeeper'},isWalletBrowser:true,walletInfo:{name:'Synthetic Wallet',app_name:'tonkeeper',image:'',about_url:'https://example.test',platforms:['browser'],features:['SendTransaction']},restoreConnection: async()=>{return ({event:'connect',id:1,payload:{device:{platform:'browser',appName:'synthetic',appVersion:'1.0',maxProtocolVersion:2,features:['SendTransaction']},items:[{name:'ton_addr',address,network:'-239',publicKey:'0'.repeat(64),walletStateInit:''}]}});},listen(){return ()=>{};},send(request){window.fixture.walletRequests.push(request);return {id:request.id,error:{code:300,message:'Synthetic wallet rejects all transfers'}};}}};
    localStorage.setItem('ton-connect-storage_bridge-connection',JSON.stringify({type:'injected',jsBridgeKey:'tonkeeper'}));
  }, {checkNew,testLimit,testnet});
  await page.goto(base + '/#tgWebAppData=synthetic-no-credentials'); await page.locator('main').waitFor();
  const widths=async()=>await page.evaluate(()=>[document.documentElement.clientWidth,document.documentElement.scrollWidth]);
  const exportOnly = testnet || process.env.BANKSTER_SMOKE_EXPORT_ONLY === '1';
  let personal;
  if (exportOnly) await page.getByText("Toncoin",{exact:true}).waitFor();
  if (!exportOnly) {
  await page.getByText('Toncoin',{exact:true}).waitFor();
  assert.equal((await page.locator('.page-heading .demo-pill').innerText()).trim(),'TON · MAINNET');
  assert.equal(await page.locator('.mobile-header .preview-tag').count(),0);
  assert.equal(gatewayProbes, mode === 'gateway' ? 1 : 0);
  await page.locator('.asset-rows').getByText('1.100000001 TON',{exact:true}).waitFor();
  await page.locator('.asset-rows').getByText('2.000001 USDT',{exact:true}).waitFor();
  assert.equal(await page.evaluate(()=>window.fixture.calls.filter(x=>x.name==='getTonAccount').length),1);
  const assets = page.locator('.asset-card');
  await page.evaluate(()=>{window.fixture.historyAvailable=true;});
  await page.locator('.transactions-card').getByText('No recent transactions returned by TON.',{exact:true}).waitFor({timeout:11000});
  assert.equal(await page.evaluate(()=>window.fixture.calls.filter(x=>x.name==='getTonAccount' && x.input.historyOnly).length),1);
  assert.equal(await page.evaluate(()=>window.fixture.calls.filter(x=>x.name==='getTonAccount' && !x.input.historyOnly).length),1);
  await assets.getByText('1.100000001 TON',{exact:true}).waitFor();
  await page.evaluate(()=>{window.fixture.historyAvailable=false;});
  await page.evaluate(()=>{window.fixture.balanceUnavailable=true;});
  await assets.locator('.refresh-button').evaluate(button=>button.click());
  await assets.getByText('Unavailable',{exact:true}).waitFor();
  assert.equal(await assets.locator('.count').innerText(),'—');
  assert.equal(await assets.locator('.asset-rows').count(),0);
  await assets.getByText(/W_PROVIDER/).waitFor();
  await page.evaluate(()=>{window.fixture.balanceUnavailable=false;window.fixture.partial=true;});
  await assets.locator('.refresh-button').evaluate(button=>button.click());
  await assets.getByText('2.000001 USDT',{exact:true}).waitFor();
  await assets.getByText('Unavailable',{exact:true}).waitFor();
  assert.equal(await assets.locator('.count').innerText(),'1 ASSET');
  assert.equal(await page.locator('.total-value').innerText(),'— TON');
  await assets.getByText(/W_PROVIDER/).waitFor();
  await page.locator('.quick-actions button').filter({hasText:'Withdraw'}).click();
  const partialSend=page.locator('.wallet-action-panel');
  await partialSend.getByRole('textbox',{name:'Recipient TON address'}).fill('0:'+'0'.repeat(64));
  await partialSend.getByRole('textbox',{name:'Amount (TON)',exact:true}).fill('0.01');
  await partialSend.getByRole('button',{name:'Review in wallet'}).click();
  await partialSend.getByText(/Unable to verify the current wallet balance/).waitFor();
  assert.equal(await page.evaluate(()=>window.fixture.walletRequests.length),0);
  await partialSend.getByRole('button',{name:'Close',exact:true}).click();
  await assets.getByText('2.000001 USDT',{exact:true}).waitFor();
  await page.evaluate(()=>{window.fixture.partial=false;});
  await assets.locator('.refresh-button').evaluate(button=>button.click());
  await assets.getByText('1.100000001 TON',{exact:true}).waitFor();
  assert.equal(await assets.locator('.count').innerText(),'2 ASSETS');
  await page.getByRole('button',{name:'Stablecoins',exact:true}).click();
  assert.equal(await page.getByText('Toncoin',{exact:true}).count(),0);
  await page.getByText('Tether USD',{exact:true}).waitFor();
  await page.getByRole('button',{name:'Crypto',exact:true}).click();
  await page.getByText('Toncoin',{exact:true}).waitFor();
  assert.equal(await page.getByText('Tether USD',{exact:true}).count(),0);
  await page.getByRole('button',{name:'All',exact:true}).click();
  const isMobile = await page.locator('.mobile-workspace-controls').isVisible();
  if (isMobile) await page.locator('.mobile-workspace-controls select').last().selectOption('Activity');
  else await page.getByRole('button',{name:/Activity$/}).click();
  const activity = page.locator('.activity-page');
  await activity.getByText('Unavailable',{exact:true}).waitFor();
  assert.equal(await activity.getByText('No verified transactions',{exact:true}).count(),0);
  await page.evaluate(()=>{window.fixture.historyAvailable=true;});
  await activity.getByRole('button',{name:'Refresh ↻',exact:true}).click();
  await activity.getByText('No recent transactions returned by TON.',{exact:true}).waitFor();
  await page.evaluate(()=>{window.fixture.txRows=[{hash:'a'.repeat(64),timestamp:1770000000,incomingNano:'1000000001',outgoing:[]},{hash:window.btoa('\xbb'.repeat(32)),timestamp:1770000000,incomingNano:'0',outgoing:[{nano:'999999999'}]}];});
  await activity.locator('.refresh-button').evaluate(button=>button.click());
  await activity.locator('.live-transaction').first().waitFor();
  assert.deepEqual(await activity.locator('.live-transaction a').evaluateAll(links=>links.map(a=>a.href)), ['a','b'].map(x=>'https://tonviewer.com/transaction/'+x.repeat(64)));
  assert.deepEqual(await activity.locator('.transaction-head span').allInnerTexts(),['TYPE / DATE','AMOUNT','LINK']);
  assert.ok(await activity.evaluate(el=>{const head=el.querySelector('.transaction-head');return [...el.querySelectorAll('.live-transaction')].every(row=>row.scrollWidth<=row.clientWidth && [...row.children].every((c,i)=>Math.abs(c.getBoundingClientRect().right-head.children[i].getBoundingClientRect().right)<1));}));
  if (isMobile) await page.locator('.mobile-workspace-controls select').last().selectOption('Accounts');
  else await page.getByRole('button',{name:/Accounts$/}).click();
  await page.locator('.quick-actions button').filter({hasText:'Receive'}).click();
  const receive = page.locator('.wallet-action-panel');
  await receive.getByRole('textbox',{name:'Amount',exact:true}).fill('0.000000001');
  await receive.getByRole('button',{name:/Request payment · Telegram/}).click();
  const tonShare = new URL(await page.evaluate(()=>window.fixture.shared));
  assert.equal(tonShare.origin,'https://t.me');
  assert.equal(tonShare.pathname,'/share/url');
  assert.equal(new URL(tonShare.searchParams.get('url')).searchParams.get('amount'),'1');
  await receive.getByRole('combobox',{name:'TON / USDT'}).selectOption('USDT');
  assert.equal(await receive.getByRole('button',{name:/Request payment · Telegram/}).count(),0);
  await receive.getByRole('textbox',{name:'Amount',exact:true}).fill('2,000001');
  await receive.getByRole('button',{name:/Request payment · Telegram/}).click();
  const usdtLink = new URL(new URL(await page.evaluate(()=>window.fixture.shared)).searchParams.get('url'));
  assert.equal(usdtLink.searchParams.get('amount'),'2000001');
  assert.ok(usdtLink.searchParams.has('jetton'));
  await receive.getByText('Comment and receipt lookup',{exact:true}).click();
  await receive.getByRole('button',{name:'New transfer comment'}).click();
  const reference = await receive.getByRole('textbox',{name:'Transfer comment'}).inputValue();
  assert.match(reference,/^BK-[0-9a-f]{32}$/);
  await receive.getByRole('button',{name:/Request payment · Telegram/}).click();
  const referenced = new URL(await page.evaluate(()=>window.fixture.shared));
  assert.equal(new URL(referenced.searchParams.get('url')).searchParams.get('text'),reference);
  await page.evaluate(()=>{window.fixture.receiptMatches=[{eventId:'a'.repeat(64),timestamp:1770000000}];});
  await receive.getByRole('button',{name:'Check transfer'}).click();
  await receive.getByText(/Incoming transfer found/).waitFor();
  await page.evaluate(()=>{window.fixture.receiptMatches=[{eventId:'A'.repeat(64),timestamp:1770000000}];});
  await receive.getByRole('button',{name:'Check earlier events'}).click();
  await receive.getByRole('button',{name:'Check earlier events'}).waitFor({state:'hidden'});
  assert.equal(await receive.getByText(/Incoming transfer found/).count(),1);
  assert.equal(await receive.getByText(/Multiple matches/).count(),0);
  await receive.getByRole('button',{name:'Check transfer'}).click();
  await receive.getByRole('button',{name:'Check earlier events'}).waitFor();
  await page.evaluate(()=>{window.fixture.receiptMatches=[{eventId:'a'.repeat(64),timestamp:1770000001}];});
  await receive.getByRole('button',{name:'Check earlier events'}).click();
  await receive.getByText(/Check unavailable/).waitFor();
  assert.equal(await receive.getByText(/Incoming transfer found/).count(),0);
  await page.evaluate(()=>{window.fixture.receiptMatches=[{eventId:'a'.repeat(64),timestamp:1770000000},{eventId:'a'.repeat(64),timestamp:1770000000}];});
  await receive.getByRole('button',{name:'Check transfer'}).click();
  await receive.getByText(/Multiple matches/).waitFor();
  const receiptQuery = await page.evaluate(()=>window.fixture.calls.filter(x=>x.name==='checkInvoiceTransfer').at(-1).input);
  assert.equal(receiptQuery.reference,reference);
  assert.equal(receiptQuery.currency,'USDT');
  assert.equal(receiptQuery.amount,'2000001');
  assert.deepEqual(await widths(),[width,width]);
  assert.ok(await receive.evaluate(node=>node.scrollWidth<=node.clientWidth),'receipt panel must not be clipped');
  await receive.getByRole('textbox',{name:'Amount',exact:true}).fill('2,000002');
  assert.equal(await receive.getByText(/Multiple matches/).count(),0);
  await page.evaluate(()=>{window.fixture.receiptMatches=[];});
  await receive.getByRole('button',{name:'Close',exact:true}).click();
  await page.locator('.quick-actions button').filter({hasText:'Withdraw'}).click();
  const send = page.locator('.wallet-action-panel');
  await send.getByRole('textbox',{name:'Recipient TON address'}).fill('0:'+'0'.repeat(64));
  await send.getByRole('textbox',{name:'Amount (TON)',exact:true}).fill('1.000000002');
  await send.getByRole('button',{name:'Review in wallet'}).click();
  await send.getByText(/Insufficient TON balance/).waitFor();
  assert.equal(await page.evaluate(()=>window.fixture.walletRequests.length),0);
  await send.getByRole('textbox',{name:'Amount (TON)',exact:true}).fill('1.000000001');
  await send.getByRole('button',{name:'Review in wallet'}).click();
  await send.getByText(/wallet did not confirm the result/).waitFor();
  const requests = await page.evaluate(()=>window.fixture.walletRequests);
  assert.equal(requests.length,1);
  assert.equal(requests[0].method,'sendTransaction');
  const transaction = JSON.parse(requests[0].params[0]);
  assert.equal(transaction.network,'-239');
  assert.equal(transaction.from,'0:'+'1'.repeat(64));
  assert.deepEqual(transaction.messages,[{address:'EQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAM9c',amount:'1000000001'}]);
  await send.getByRole('button',{name:'Close',exact:true}).click();
  personal = await widths(); assert.equal(personal[0],personal[1]);
  }
  const workspaceCalls = () => page.evaluate(()=>window.fixture.calls.filter(x=>x.name==='b2bWorkspace').map(x=>x.input.method));
  assert.deepEqual(await workspaceCalls(), [], 'personal mode does not contact the business workspace');
  const mobile = await page.locator('.mobile-workspace-controls').isVisible();
  if(mobile) await page.locator('.mobile-workspace-controls select').first().selectOption('business');
  else await page.getByRole('button',{name:'B2B',exact:true}).click();
  if (checkNew) {
    await page.getByText('You do not belong to an organization yet.').waitFor();
    assert.deepEqual(await workspaceCalls(), [], 'the empty workspace does not create an organization');
    await page.getByRole('button',{name:'Create organization',exact:true}).click();
    if (ambiguousCreate) {
      await page.getByText('Could not confirm creation. Refresh the organization list first.').waitFor();
      assert.equal(await page.getByRole('button',{name:'Create organization',exact:true}).isEnabled(),false);
      assert.deepEqual(await workspaceCalls(), ['POST']);
      await page.getByRole('button',{name:'Refresh organizations',exact:true}).click();
    }
  }
  await page.getByRole('button',{name:'Compare with Telegram'}).waitFor();
  await page.getByText('Your role: Owner',{exact:true}).waitFor();
  assert.deepEqual(await workspaceCalls(), checkNew ? ['POST','GET'] : ['GET']);
  const exportButton = page.getByRole('button',{name:'Customers & invoices ↓'});
  let data;
  if (process.env.BANKSTER_WEBKIT === '1') {
    // WebKit's simulator cannot persist a blob download. Inspect the requested
    // file without assuming that a Telegram webview can save it.
    await page.evaluate(()=>{
      const click = HTMLAnchorElement.prototype.click;
      const create = URL.createObjectURL;
      URL.createObjectURL = function(blob) {
        const url = create.call(this,blob);
        window.fixture.blob = blob;
        return url;
      };
      HTMLAnchorElement.prototype.click = function() {
        if (!this.download.startsWith('bankster-customers-invoices-')) return click.call(this);
        window.fixture.file = window.fixture.blob.text().then(JSON.parse);
      };
    });
    await exportButton.click();
    data = await page.evaluate(()=>window.fixture.file);
  } else {
    const [download] = await Promise.all([page.waitForEvent('download',{timeout:9000}),exportButton.click()]);
    data = JSON.parse(fs.readFileSync(await download.path(),'utf8'));
  }
  assert.equal(data.organizationId,'synthetic-org');
  assert.equal(data.scope,'loaded_customers_and_invoices');
  assert.equal(data.customers.length,2);
  assert.equal(data.invoices.length,testLimit?2:1);
  if(testLimit){
    assert.equal(data.invoices[1].customerId,'older-customer');
    assert.equal(data.invoices[1].customer,'Customer not loaded');
    await page.getByText(/Some data may be missing/).waitFor();
  }
  assert.deepEqual(Object.keys(data).sort(),['customers','exportedAt','format','invoices','organizationId','scope','version']);
  await page.getByRole('button',{name:'Compare with Telegram'}).click();
  await page.getByText('Checked organization records match. Storage unchanged.').waitFor({timeout:4000});
  assert.equal(await page.evaluate(()=>window.fixture.calls.filter(x=>x.name==='b2bMigrationImport' && x.input.body.verifyOnly===true).length),1);
  await page.evaluate(()=>{window.fixture.replicaFailure={status:409,payload:{error:'replica_not_ready'}};});
  await page.getByRole('button',{name:'Compare with Telegram'}).click();
  await page.getByText('This organization has no completed Telegram copy. Neon remains the active database.').waitFor({timeout:4000});
  assert.equal(await page.evaluate(()=>window.fixture.calls.filter(x=>x.name==='b2bMigrationImport' && x.input.body.verifyOnly===true).length),2);
  if (testLimit) {
    if(mobile) await page.locator('.mobile-workspace-controls select').last().selectOption('Invoices');
    else await page.getByRole('button',{name:/Invoices$/}).click();
    await page.getByText('Customer not loaded',{exact:true}).waitFor();
    if(process.env.BANKSTER_WEBKIT !== '1') {
      const download = page.waitForEvent('download');
      await page.getByRole('button',{name:'Export CSV ↓'}).click();
      const csv = require('node:fs').readFileSync(await (await download).path(),'utf8');
      assert.match(csv,/Customer ID/);
      assert.match(csv,/Customer not loaded.*older-customer/);
    }
  }
  if (testnet) {
    const go = tab => mobile ? page.locator('.mobile-workspace-controls select').last().selectOption(tab) : page.getByRole('button',{name:new RegExp(tab+'$')}).click();
    await go('Deposits');
    await page.getByText('TON testnet deposits',{exact:true}).waitFor();
    await page.getByText('a'.repeat(18)+'…',{exact:true}).waitFor();
    await page.getByLabel('TON testnet address').fill('0:'+'b'.repeat(64));
    await page.getByRole('button',{name:'Sync next page'}).click();
    await page.getByText(/New observations saved: 1/).waitFor();
    await page.getByRole('button',{name:'Re-check provider'}).click();
    await page.getByText(/Provider returned the exact transaction/).waitFor();
    console.log('PASS testnet observations, sync, recheck, no credit');
    denied=true;
    await page.getByRole('button',{name:'Refresh history'}).click();
    await page.getByText('Could not load saved observations.').waitFor();
    assert.equal(await page.getByText('a'.repeat(18)+'…',{exact:true}).count(),0);
    assert.equal(await page.getByText('No testnet observations saved yet.').count(),0);
    console.log('PASS revoked history cleared, not reported empty');
    denied=false;
    await page.getByRole('button',{name:'Refresh history'}).click();
    await page.getByText('a'.repeat(18)+'…',{exact:true}).waitFor();
    delay=true;
    await page.getByRole('button',{name:'Re-check provider'}).click();
    await page.getByText('Checking…',{exact:true}).waitFor();
    await go('Overview');
    await page.locator('.organization-switcher select').selectOption('second-org');
    await page.locator('.organization-switcher select:enabled').waitFor();
    await go('Deposits');
    await page.getByText('c'.repeat(18)+'…',{exact:true}).waitFor();
    assert.equal(await page.getByText('a'.repeat(18)+'…',{exact:true}).count(),0);
    release();
    await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
    await page.waitForFunction(()=>window.fixture.calls.some(c=>c.name==='b2bWorkspace' && c.input.query?.organizationId==='second-org'));
    assert.ok(late);
    assert.equal(await page.getByText(/Provider returned the exact transaction/).count(),0);
    assert.deepEqual(errors,[]);
    const [viewport,content] = await widths();
    assert.equal(viewport,content);
    console.log('PASS late check ignored after switching organizations');
    continue;
  }
  if (exportOnly) {
    assert.deepEqual(errors,[]);
    const [viewport,content] = await widths();
    assert.equal(viewport,content);
    console.log(`${mode} ${width}px: scoped export and comparison checked`);
    continue;
  }
  if(mobile) await page.locator('.mobile-workspace-controls select').last().selectOption('Invoices');
  else await page.getByRole('button',{name:/Invoices$/}).click();
  await page.getByRole('button',{name:'View invoice',exact:true}).click();
  const dialog=page.getByRole('dialog');
  assert.equal(await dialog.getByText('second@example.test',{exact:true}).count(),1);
  assert.equal(await dialog.getByText('first@example.test',{exact:true}).count(),0);
  const check=dialog.getByRole('checkbox'); await check.waitFor({timeout:6000});
  assert.equal(await dialog.getByRole('button',{name:'Check transfer'}).count(),0);
  await check.check();
  await dialog.getByRole('button',{name:'Telegram ↗',exact:true}).click();
  const share = await page.evaluate(()=>window.fixture.shared);
  const link=new URL(new URL(share).searchParams.get('url'));
  assert.equal(link.searchParams.get('amount'),'1234567');
  assert.match(link.searchParams.get('text'),/^BK-[0-9a-f]{32}$/);
  const caption = new URL(share).searchParams.get('text');
  assert.ok(caption.includes('1.234567 USDT · TON mainnet'));
  assert.ok(caption.includes(link.pathname.split('/').at(-1)));
  assert.ok(caption.includes(link.searchParams.get('text')));
  assert.ok(!caption.includes('second@example.test'));
  await page.evaluate(()=>Object.defineProperty(navigator,'clipboard',{value:{writeText:async()=>{throw Error('Synthetic clipboard unavailable');}},configurable:true}));
  await dialog.getByRole('button',{name:'Copy payment details'}).click();
  assert.equal(await dialog.locator('.payment-details').textContent({timeout:4000}),caption);
  await dialog.getByRole('button',{name:'Check transfer'}).click();
  await dialog.getByText(/No match in recent events/).waitFor();
  await page.evaluate(()=>{window.fixture.receiptUnavailable=true;});
  await dialog.getByRole('button',{name:'Check earlier events'}).click();
  await dialog.getByText(/Check unavailable/).waitFor();
  assert.equal(await dialog.getByText(/No match in recent events/).count(),0);
  await page.evaluate(()=>{window.fixture.receiptUnavailable=false;});
  await page.evaluate(()=>{window.fixture.receiptMatches=[{eventId:'f'.repeat(64),timestamp:1770000000}];});
  await dialog.getByRole('button',{name:'Check earlier events'}).click();
  await dialog.getByText(/Incoming transfer found/).waitFor();
  assert.equal(await page.evaluate(()=>window.fixture.calls.filter(x=>x.name==='checkInvoiceTransfer'&&x.input.beforeLt==='25713146000001').length),3);
  assert.equal(await dialog.getByText('Draft',{exact:true}).count(),1);
  await dialog.getByRole('button',{name:'Close',exact:true}).click();
  if(mobile) await page.locator('.mobile-workspace-controls select').last().selectOption('Team');
  else await page.getByRole('button',{name:/Team$/}).click();
  const ownerRow=page.locator('.demo-record').filter({hasText:'Fixture Owner'});
  const adminRow=page.locator('.demo-record').filter({hasText:'Fixture Admin'});
  const viewerRow=page.locator('.demo-record').filter({hasText:'Fixture Viewer'});
  await adminRow.getByRole('button',{name:'Transfer ownership',exact:true}).waitFor();
  assert.equal(await ownerRow.getByRole('button').count(),0);
  assert.equal(await adminRow.getByRole('combobox',{name:'Change role'}).count(),1);
  assert.equal(await viewerRow.getByRole('combobox',{name:'Change role'}).count(),1);
  await page.evaluate(()=>{window.fixture.inviteListUnavailable=true;});
  await page.getByRole('button',{name:'Create invitation',exact:true}).click();
  await page.getByText('A'.repeat(43),{exact:true}).waitFor();
  await page.getByRole('button',{name:'Revoke',exact:true}).click();
  await page.getByText('Invitation revoked.',{exact:true}).waitFor();
  assert.equal(await page.getByText('A'.repeat(43),{exact:true}).count(),0);
  assert.equal(await page.getByRole('button',{name:'Copy code'}).count(),0);
  assert.deepEqual(await page.evaluate(()=>window.fixture.calls.filter(x=>x.name==='b2bInvitations').map(x=>x.input.method)),['GET','POST','DELETE']);
  const teamTab=async tab=>mobile ? page.locator('.mobile-workspace-controls select').last().selectOption(tab) : page.getByRole('button',{name:new RegExp(tab+'$')}).click();
  await teamTab('Overview');
  await teamTab('Team');
  await page.getByText('Could not load invitations.',{exact:true}).waitFor();
  assert.equal(await page.getByRole('button',{name:'Create invitation',exact:true}).isEnabled(),false);
  assert.equal(await page.getByText('No invitations yet.').count(),0);
  await page.evaluate(()=>{window.fixture.inviteListUnavailable=false;});
  await page.getByRole('button',{name:'Refresh list',exact:true}).click();
  await page.getByText('No invitations yet.').waitFor();
  page.once('dialog',dialog=>dialog.accept());
  await adminRow.getByRole('button',{name:'Transfer ownership',exact:true}).click();
  const lost=process.env.BANKSTER_SMOKE_TRANSFER_RESPONSE_LOST==='1';
  await page.getByText(lost ? 'Transfer not confirmed. Check roles before trying again.' : 'Ownership transferred. You are now an Administrator.',{exact:true}).waitFor();
  await ownerRow.getByText('Administrator',{exact:true}).waitFor();
  if(lost) assert.equal((await workspaceCalls()).filter(m=>m==='GET').length,2);
  assert.equal(await ownerRow.getByText('Administrator',{exact:true}).count(),1);
  assert.equal(await adminRow.getByText('Owner',{exact:true}).count(),1);
  assert.equal(await page.getByRole('button',{name:'Transfer ownership',exact:true}).count(),0);
  assert.equal(await ownerRow.getByRole('combobox').count(),0);
  assert.equal(await adminRow.getByRole('combobox').count(),0);
  assert.equal(await viewerRow.getByRole('combobox',{name:'Change role'}).count(),1);
  const transferCalls=await page.evaluate(()=>window.fixture.calls.filter(x=>x.name==='b2bTransferOwnership'));
  assert.equal(transferCalls.length,1);
  assert.deepEqual(transferCalls[0].input.body,{targetUserId:'neon-admin-uuid'});
  if(mobile) await page.locator('.mobile-workspace-controls select').last().selectOption('Overview');
  else await page.getByRole('button',{name:/Overview$/}).click();
  await page.getByText('Your role: Administrator',{exact:true}).waitFor();
  const b2b = await widths(); assert.equal(b2b[0],b2b[1]);
  assert.deepEqual(errors,[]);
  assert.equal(personal[0], width);
  console.log(`${mode} ${width}px: exact TON/USDT, simulated share, transfer and receipt; no overflow`);
  } finally {
    if (!page.isClosed()) await page.unrouteAll({behavior:'ignoreErrors'}).catch(()=>{});
    await context.close();
  }
}
} finally { await browser.close(); }
})().catch(e=>{console.error(e.stack);process.exit(1);});
