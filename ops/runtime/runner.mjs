import {quoteCoverage} from '../../js/quote-health.js';
import {analyse} from './analysis.mjs';
import {parentPort,workerData as d} from 'node:worker_threads';
import {runtime,engines} from './env.mjs';
const store=runtime(d);
const post=m=>parentPort.postMessage(m);
const stop=reason=>{post({stop:reason});process.exit(0)};
let mode=d.mode,verified=false,lastPositions=0,lastTick=0,downSince=Date.now();
const binary=d.platform==='binary';
const request=globalThis.fetch;
const {engine:e,shared,market,scanner,conn,ledger}=await engines(d);
const pace=binary?(await import('../../js/turbo.js')).groqPace:null;
const analysis=analyse({engine:e,scanner},store);
const held=()=>verified&&shared.controller&&shared.expiresAt>Date.now()&&Date.now()<d.expires;
const fresh=()=>Date.now()-(binary?lastTick:lastPositions)<15000;
const allowed=()=>held()&&fresh()&&mode==='start';
parentPort.on('message',m=>{
 mode=m.mode;
 if(mode==='pause'){
  if(binary)e.stop('manual');else e.saveSettings({automation:'signals'});
 }
});
const oldAssert=shared.assert.bind(shared);
shared.assert=async()=>{
 await oldAssert();
 if(!held())throw Error('Lease unavailable');
 return true;
};
globalThis.fetch=async(path,init={})=>{
 const url=new URL(path,location);
 if(url.origin!==location.origin||!url.pathname.startsWith('/api/'))throw Error('External request blocked');
 const body=init.body?JSON.parse(init.body):{};
 if(url.pathname==='/api/deriv/otp'&&(!verified||String(body.accountId)!==d.account))stop('Broker identity mismatch');
 if(url.pathname==='/api/capital/proxy'&&body.method!=='GET'){
  if(!held()||!fresh()||!/^\/api\/v1\/positions(?:\/|$)/.test(body.path)||(body.method==='POST'&&!allowed()))throw Error('Order blocked');
 }
 const headers=new Headers(init.headers);
 headers.set('cookie',Object.entries(d.jar).map(([k,v])=>k+'='+v).join('; '));
 headers.set('X-Nexus-Worker',d.token);
 const writing=url.pathname==='/api/capital/proxy'&&body.method!=='GET';
 if(writing){
  const check=await fetch('/api/capital/proxy',{method:'POST',headers:{'Content-Type':'application/json','X-Nexus':'1'},body:JSON.stringify({method:'GET',path:'/api/v1/session'})});
  if(!check.ok||!held()||!fresh())throw Error('Session unavailable');
  headers.set('cookie',Object.entries(d.jar).map(([k,v])=>k+'='+v).join('; '));
  if(body.method==='POST'){
   if(!allowed()||store.getItem('uncertain')||!Number.isFinite(body.body?.stopLevel))throw Error('Entry blocked');
   store.setItem('uncertain','1');
  }
 }
 const r=await request(url,{...init,headers,redirect:'error',signal:init.signal||AbortSignal.timeout(20000)});
 let changed=false;
 for(const line of r.headers.getSetCookie()){
  const [k,v]=line.split(';')[0].split('=');
  if((binary?/^nexus_s[0-3]$/:/^nexus_c[0-3]$/).test(k)){
   if(v)d.jar[k]=v;else delete d.jar[k];changed=true;
  }
 }
 if(changed)post({jar:d.jar});
 if([401,403].includes(r.status)&&/^\/api\/(deriv|capital|sync)\//.test(url.pathname))stop('Unlock and reconnect account');
 if(!binary&&url.pathname==='/api/capital/proxy'&&r.ok){
  const json=await r.clone().json();
  if(json.env!==d.environment||(body.path==='/api/v1/session'&&String(json.accountId)!==d.account))stop('Broker identity mismatch');
  if(body.path?.startsWith('/api/v1/confirms/')&&['ACCEPTED','REJECTED'].includes(json.dealStatus))store.removeItem('uncertain');
  if(body.path==='/api/v1/positions'&&body.method==='GET'&&Array.isArray(json.positions))lastPositions=Date.now();
 }
 return r;
};
if(d.settings.aiReview||d.settings.turbo){
 const {turboStatus}=await import('../../js/turbo.js');
 let cfg;
 for(let attempt=0;;attempt++){
  if(Date.now()>=d.expires)stop('Authorization expired');
  cfg=await turboStatus();
  if(cfg.configured)break;
  if(!cfg.probeError)stop('No AI providers configured on Server');
  const statuses=Object.values(cfg.providerStatus||{});
  if(statuses.length===3&&statuses.every(s=>[401,403].includes(s)))stop('AI authorization expired. Unlock Nexus again');
  post({state:'Checking AI connection',connected:false,ready:false,info:{reason:'AI status unavailable: '+cfg.probeError,providerStatus:cfg.providerStatus}});
  // A server outage must not permanently kill an otherwise valid session. No market
  // or order connection is started until a provider status is actually confirmed.
  if(!binary&&attempt>=3)stop('AI status unavailable: '+cfg.probeError);
  await new Promise(resolve=>setTimeout(resolve,Math.min(30000,1000*2**Math.min(attempt,5))));
 }
 e.turboCfg=binary?()=>cfg:cfg;
}
const stateKey='vps.session';
if(binary){
 const {DerivSocket}=await import('../../js/ws.js');
 const send=DerivSocket.prototype.send;
 DerivSocket.prototype.send=async function(req,opts){
  if(req.buy){
   if(store.getItem('uncertain')||!allowed()||!e.running||!e.reconciled||this!==conn.socket||conn.type!==d.environment||String(conn.account?.account_id)!==d.account)throw Error('Account gate closed');
   this.beforePurchase=()=>{
    if(!allowed()||!e.running||!e.reconciled||this!==conn.socket||store.getItem('uncertain'))throw Error('Entry paused');
    store.setItem('uncertain','1');
   };
   const result=await send.call(this,req,opts);
   return result;
  }
  return send.call(this,req,opts);
 };
 const saved=JSON.parse(store.getItem(stateKey)||'null');
 if(saved?.run===d.run){
  if(saved.session?.rs?.stopped||store.getItem('uncertain'))stop('Review last session before restarting');
  e.session=saved.session;
 }else store.removeItem('uncertain');
 const persist=()=>store.setItem(stateKey,JSON.stringify({run:d.run,session:e.session}));
 e.on('bought',()=>store.removeItem('uncertain'));
 e.on('started',persist);
 e.on('stopped',({reason})=>{persist();if(reason!=='manual')stop('Risk stop: '+reason)});
 ledger.on('change',persist);
 market.on('tick',()=>{lastTick=Date.now()});
 conn.on('connected',()=>{void conn.socket?.ping()});
 await scanner.load();await ledger.load();
 if(!await conn.restore())throw Error('Account list unavailable');
 conn.accounts=conn.accounts.filter(a=>a.account_type===d.environment&&String(a.account_id)===d.account);
 if(!conn.accountFor(d.environment))stop('Choose the linked Deriv account');
 verified=true;
 scanner.start();market.start();
 await conn.connect(d.environment);
}else{
 if(store.getItem('vps.run')!==d.run){store.removeItem('uncertain');store.setItem('vps.run',d.run);}
 const status=await fetch('/api/capital/status').then(r=>r.json());
 if(!status.signedIn||status.env!==d.environment||String(status.accountId)!==d.account)stop('Connect selected Capital account');
 if(!await e.restore())throw Error('Capital offline');
 if(e.env!==d.environment||String(e.account?.accountId)!==d.account)stop('Account mismatch');
 verified=true;
}
function feedProgress(feed){
 const s=feed.socket;
 if(!s?.isOpen)return 'Market socket '+(s?.state||feed.state);
 const pending=[...s.pending.values()];
 if(pending.some(r=>r.type==='active_symbols'))return 'Waiting for Deriv market list';
 const total=feed.symbols.length;
 const count=feed.symbols.filter(({symbol})=>feed.buffers.has(symbol)).length;
 return 'Market feed '+feed.state+' · '+count+'/'+total+' histories loaded · '+pending.length+' pending';
}
let quoteSnapshot=null,quoteSnapshotAt=0;
function beat(){
 const connected=binary?Boolean(conn.connected&&market.state==='live'&&e.reconciled):e.signedIn;
 const ready=Boolean(connected&&held()&&fresh());
 if(ready)downSince=Date.now();
 if(Date.now()-downSince>120000)process.exit(1);
 if(binary){
  if(ready&&mode==='start'&&!e.running&&!e.start())stop('Risk limit reached');
  if((!ready||mode==='pause')&&e.running)e.stop('manual');
  if(e.session)store.setItem(stateKey,JSON.stringify({run:d.run,session:e.session}));
 }else{
  const automation=ready&&mode==='start'?'auto':'signals';
  if(e.s.automation!==automation)e.saveSettings({automation});
 }
 const state=store.getItem('uncertain')?'Awaiting order verification':!connected?'Reconnecting':!held()?'Waiting for controller':!fresh()?'Waiting for data':mode==='pause'?'Paused':'Running';
 const info=binary?{open:e.open.size,balance:conn.balance,currency:conn.currency,ping:conn.socket?.latency,markets:market.buffers.size,pl:e.rs?.sessionPL||0}
 :{open:e.positions.length,balance:e.account?.balance?.balance,currency:e.account?.currency,ping:e.api.stats.lastLatency,markets:e.markets.size,pl:e.positions.reduce((s,p)=>s+(p.upl||0),0)};
 if(binary){
  info.maxConcurrent=e.s.maxConcurrent;
  info.entryFilter=e.s.entryFilter;
  info.openContracts=Array.from(e.open.values(),({symbol,label,origin,role,stake,payout,placed_at,contract_type})=>
    ({symbol,label,origin,role,stake,payout,placed_at,contract_type,status:'open'}));
  if(e.rs){
   const {placed,wins,losses}=e.rs;
   info.counts={placed,wins,losses};
  }
  // Diagnostics must never delay the heartbeat on an unavailable provider.
  try{
   info.ai=e.activeLanes().map(([key])=>{
    const h=e.brainHealth[key];
    const a=e.s.turbo?e.aiStatus(Date.now(),key):null;
    return {key,ok:h?.ok,at:h?.at,progress:a?.progress,
     text:h?.ok===false?(h.reason || (h.keyProblem?'Check provider credentials':'Last call failed')):
      e.lane(key)?.ai?.error?'Last round failed':String(a?.text||'Reviewing qualified entries').replace(/https?:\/\/\S+/g,'').slice(0,180),
     used:key==='groq'?pace.used():undefined};
   });
  }catch{delete info.ai}
  try{if(!quoteSnapshot||Date.now()-quoteSnapshotAt>30000){quoteSnapshot=quoteCoverage([...scanner.proofBoard(),...scanner.marketBoard(Infinity)]);quoteSnapshotAt=Date.now()}info.quoteCoverage=quoteSnapshot;info.quoteSnapshotAt=quoteSnapshotAt;info.quoteHealth={...scanner.quoteHealth}}catch{}
  info.connection={account:conn.state,market:market.state,reconciled:e.reconciled,feedAgeMs:lastTick?Date.now()-lastTick:null,lease:held()};
  info.reason=state==='Running'?e.waitReason()?.text:
   state!=='Reconnecting'?state:!conn.connected?'Deriv account '+conn.state:
   market.state!=='live'?feedProgress(market):'Checking open contracts';
 }
 if(!binary)try{
  const open=[...e.markets.values()].filter(m=>m.status==='TRADEABLE').length;
  const scalp=[...e.shots.values()].filter(s=>s.mode==='SCALP' && e.markets.get(s.epic)?.status==='TRADEABLE');
  const counts=new Map();
  for(const s of scalp){
   const why=s.state==='PRIME' ? (e.validate(s).reasons[0] || 'Qualified') : (s.reasons?.[0] || s.state);
   counts.set(why,(counts.get(why)||0)+1);
  }
  info.scalp={enabled:!!e.s.modes.SCALP,quick:!!e.s.quickScalp,open,scanned:scalp.length,
   leading:[...counts].sort((a,b)=>b[1]-a[1])[0]?.[0] || 'Waiting for data'};
 }catch{delete info.scalp}
 info.analysis=analysis();
 post({state,connected,ready,info});
}
beat();setInterval(beat,3000);

