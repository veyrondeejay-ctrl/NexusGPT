import {ask} from './nexus-ui.js';
// One control surface per broker. Never infer the money mode from a saved preference.
export function bridge(platform,selection,changed){
 const enabled=!new URLSearchParams(location.search).has('sim')&&window.nexusAccount?.unlocked===true&&window.nexusAccount?.admin===true&&!window.nexusAccount.demo;
 let job=null,seq=0,busy=false,polling=false;
 const current=()=>!!job&&job.mode!=='stop'&&job?.account===String(selection().account)&&job?.environment===selection().environment;
 async function request(body){
  for(let attempt=0;attempt<2;attempt++){
   let r,data;
   try{
    r=await fetch('/api/vps',{method:body?'POST':'GET',credentials:'same-origin',cache:'no-store',headers:{'X-Nexus':'1','Content-Type':'application/json'},body:body?JSON.stringify(body):undefined,signal:AbortSignal.timeout(body?30000:8500)});
    data=await r.json().catch(()=>null);
   }catch(e){
    if(body)throw Object.assign(Error('Command status unknown'),{name:'AbortError'});
    if(attempt)throw Error('Server status timed out. No command was sent. Check the Server connection and retry.');
   }
   if(r?.ok&&data?.instance&&data[platform]?.mode)return data[platform];
   if(data?.error)throw Error(data.error);
   if(body)throw Object.assign(Error('Command status unknown'),{name:'AbortError'});
   if(attempt||[401,403].includes(r?.status))throw Error('Server status failed (HTTP '+r.status+'). No command was sent. '+([401,403].includes(r.status)?'Unlock Nexus again.':'Check the Server connection.'));
   await new Promise(resolve=>setTimeout(resolve,650));
  }
 }
 function show(j){
  job=j;
  // After a reload the browser can acquire the lease before the worker reconnects.
  if(current()&&j.state!=='Status unavailable'){selection().release?.();document.getElementById('nexus-sync-state')?.remove?.();}
  let link=document.getElementById('admin-vps-link');
  if(!j||!enabled){link?.remove();changed();return;}
  if(!link){
   link=document.createElement('a');
   link.id='admin-vps-link';link.href='/api/vps-page/index.html';
   link.style.cssText='position:fixed;z-index:9800;right:14px;bottom:calc(82px + env(safe-area-inset-bottom));background:#101b2b;color:#9bf5db;padding:9px 14px;border:1px solid #315a59;border-radius:24px;font:600 13px system-ui;text-decoration:none';
   document.body.append(link);
  }
  if(link)link.textContent=j&&j.mode!=='stop'?'Server · '+j.environment.toUpperCase()+' · '+j.state+' ↗':j?'Server control ↗':'Server · Check connection';
  changed();
 }
 async function refresh(){
  if(busy||polling)return;
  polling=true;
  const n=++seq;
  try{const j=await request();if(n===seq)show(j);}catch{if(n===seq)show(job?{...job,state:'Status unavailable',info:{}}:null);}finally{polling=false;}
 }
 if(enabled){setInterval(refresh,6000);setTimeout(refresh,0);addEventListener('pagehide',()=>document.getElementById('admin-vps-link')?.remove());}
 async function command(action){
  if(!enabled)return false;
  if(busy)return true;
  busy=true;seq++;
  try{
   const j=await request();show(j);
   const {account,environment,settings}=selection();
   if(!account||!environment)throw Error('Connect your account first.');
   if(j.mode!=='stop'&&!current())throw Error('Another account is active on the Server. Stop that worker in Server control first.');
   if(j.mode==='stop'&&action!=='start')return false;
   if(action==='start'&&j.mode==='start')return true;
   if(action==='start'&&j.mode==='pause')action='resume';
   const body={action,platform,account:String(account),environment,settings,run:j.run};
   if(['start','resume'].includes(action)){
    const s=action==='resume'?j.risk:settings;
    const risk=platform==='binary'?(s.smartStake?'Balance-based stake '+s.smartStakePct+'%, session stop '+s.smartStopPct+'%':'Base stake '+s.stake+', session stop '+s.stopLoss)+', daily limit '+s.dailyLossLimit:'Daily loss '+s.dailyLossPct+'%, base positions '+s.maxOpen+', risk % '+JSON.stringify(s.riskPct)+(s.quickScalp?' · Quick scalp exits at 0.25R or 60 seconds, even at a loss':'')+(s.firstExit?' · TP1 enabled':'')+(s.recoverExit?' · Previous loss + 5% early exit enabled':'');
    if(!await ask('Start automatic '+(environment==='demo'?'DEMO':'REAL MONEY')+' trading on the Server for '+platform+' '+account+'? '+risk+'. It continues after you disconnect.'))return true;
    body.confirmation=environment+' '+account;
   }
   if(String(selection().account)!==body.account||selection().environment!==environment)throw Error('Account changed. Try again.');
   show(await request(body));

   return true;
  }catch(e){
   if(e.name==='TimeoutError'||e.name==='AbortError'){
    // A timed-out POST may still have reached the VPS. Refresh status, but never replay the command.
    try{show(await request())}catch{show(job?{...job,state:'Status unavailable',info:{}}:null)}
    await ask('The Server did not confirm the command. Current status: '+(job?.state||'unknown')+'. Check before trying again.', 'notice');
   }else await ask(e.message,'notice');
   return true;
  }
  finally{busy=false;}
 }
 const state=()=>current()?(Date.now()-job.updatedAt>24000?'Heartbeat overdue':job.state):null;
 return {get reason(){return current()?(state()==='Heartbeat overdue'?state():job.info?.reason||state()):null},
 get metrics(){
  if(!current()||!Number.isFinite(job.updatedAt)||!['Running','Paused'].includes(state()))return null;
  return job.info||null;
 },
 get sample(){return current()?{label:'Server',rtt:['Running','Paused'].includes(state())?job.info?.ping:null,event:state()==='Reconnecting'}:null},
 enabled,command,get stoppedReason(){return job?.mode==='stop'&&job.account===String(selection().account)&&job.environment===selection().environment?job.state:null},get active(){return current()},get running(){return state()==='Running'&&job.mode==='start'},get state(){return state()}};
}

// The controller discards its live snapshot at Stop. Keep settled results visible
// on a new device without restoring any automation or combining accounts.
export function lastResults(engine) {
 if (!engine.remote?.enabled || engine.remote.active || engine.running || engine.rs) return null;
 const id=engine.conn?.account?.account_id;
 if(!id || !engine.conn.connected)return null;
 let latest=null;
 const records=engine.ledger.trades.filter(t=>{
  if(!t.session_id || t.account_type!==engine.conn.type || String(t.account_id)!==String(id))return false;
  if(!latest || t.placed_at>latest.placed_at)latest=t;
  return true;
 });
 if(!latest)return null;
 const rows=records.filter(t=>t.session_id===latest.session_id);
 const closed=rows.filter(t=>t.status!=='open'&&Number.isFinite(t.profit));
 return {placed:rows.length,wins:closed.filter(t=>t.profit>0).length,
  losses:closed.filter(t=>t.profit<0).length,sessionPL:closed.reduce((n,t)=>n+t.profit,0),
  rows,stopped:'Last session'};
}
