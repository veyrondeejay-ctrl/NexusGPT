import {ask} from '/js/nexus-ui.js';
import {ensureUnlocked} from '/js/gate.js';
const identity=await ensureUnlocked();
if(!identity?.unlocked||!identity.admin||identity.demo){document.body.replaceChildren();location.replace('/');throw Error('Access denied');}
addEventListener('pagehide',()=>document.body.hidden=true);
addEventListener('pageshow',e=>{if(e.persisted)location.reload()});
const $=s=>document.querySelector(s);
const out=$('output'),host=$('#host');
const platforms={binary:['Deriv Binary','deriv','nexus.settings.v2'],capital:['Capital CFDs','capital','nexus.cap.settings.v1']};
let polling=false,busy=false,seq=0;
const current={};
async function api(path,body){
 const r=await fetch('/api/'+path,{method:body?'POST':'GET',cache:'no-store',signal:AbortSignal.timeout(18000),headers:{'X-Nexus':'1','Content-Type':'application/json'},body:body?JSON.stringify(body):undefined});
 if([401,403].includes(r.status)){document.body.replaceChildren();location.replace('/');throw Error('Access denied');}
 const result=await r.json().catch(()=>null);
 if(!r.ok||!result)throw Error(result?.error||'Server unavailable. Check your connection and PIN.');
 return result;
}
async function command(platform,action){
 if(busy)return;
 busy=true;seq++;out.textContent='';
 document.querySelectorAll('button').forEach(b=>b.disabled=true);
 try{
  const job=current[platform];
  const body={platform,action,run:job.run};
  if(action==='resume'){
   if(!await ask('Resume automatic '+(job.environment==='demo'?'DEMO':'REAL MONEY')+' trading on '+job.account+' with the original Server settings?'))return;
   body.confirmation=job.environment+' '+job.account;
  }

  await api('vps',body);
 }catch(e){out.textContent=e.message;}
 finally{busy=false;await refresh();}
}
function render(data){
 if(!data?.instance)throw Error('Server control service not installed.');
 host.textContent='Server '+data.instance+' · '+new Date().toLocaleTimeString();
 const cards=[];
 for(const [p,[name,slug]] of Object.entries(platforms)){
  const j=data[p],m=j.info||{},running=j.mode!=='stop',paused=j.mode==='pause';
  const seconds=Math.max(0,Math.round((Date.now()-j.updatedAt)/1000));
  const card=document.createElement('article');
  card.innerHTML='<header><h2></h2><strong></strong></header><div class="row"><b></b><a>Open trader ↗</a></div><dl></dl><small></small><footer></footer>';
  const find=s=>card.querySelector(s);
  find('h2').textContent=name;current[p]=j;
  find('strong').textContent=running?(j.environment==='demo'?'DEMO':'LIVE · REAL MONEY')+' '+j.account:'OFF';
  if(running&&j.environment!=='demo')find('strong').style.color='#ffab92';
  find('a').href='/'+slug+'/';find('b').textContent=running&&seconds>20?'Heartbeat overdue · '+j.state:j.state;
  for(const [k,v] of [['Balance',m.balance],[p==='binary'?'Session P/L':'Open P/L',m.pl],['Open positions',m.open],['Markets',m.markets]]){
   const cell=document.createElement('div');
   cell.innerHTML='<dt></dt><dd></dd>';cell.firstChild.textContent=k;
   cell.lastChild.textContent=v==null?'—':typeof v==='number'&&(k==='Balance'||k.includes('P/L'))?v.toFixed(2)+' '+(m.currency||''):String(v);
   find('dl').append(cell);
  }
  if(running && seconds<=20){
   const detail=document.createElement('p');
   detail.textContent=[m.reason,Number.isFinite(m.ping)?'Server round trip '+m.ping+' ms':null].filter(Boolean).join(' · ');
   card.insertBefore(detail,find('small'));
  }
  const stats=m.analysis;
  if(stats&&running){
   const line=document.createElement('div'),top=stats.leader;
   line.textContent=stats.observed+' simulated outcomes · '+(top?top.name+' · '+(top.n<30?'Collecting evidence ('+top.n+'/30)':top.n+' samples · '+(top.adjustment?'ranking adjusted':'no adjustment')):'Waiting for qualified setups');
   card.insertBefore(line,find('small'));
  }
  find('small').textContent=running?'Last update '+seconds+'s ago'+(j.expires<8e15?' · Ends '+new Date(j.expires).toLocaleString():' · Until stopped or access expires'):'Choose your account and press Start inside the trader.';
  for(const action of running?[paused?'resume':'pause','stop']:['start']){
   const button=document.createElement('button');
   button.textContent=action==='start'?'Open trader to start':action[0].toUpperCase()+action.slice(1);
   button.onclick=()=>{
    if(action==='start')return location.assign('/'+slug+'/');
    if(action!=='stop')return command(p,action);
    const dialog=document.createElement('dialog');
    dialog.style.cssText='max-width:min(400px,90vw);color:white;background:#121a26;border:1px solid #52637b;border-radius:16px';
    dialog.innerHTML='<h2></h2><p>Open positions will stay open without Server management.</p><footer><button>Cancel</button><button>Confirm stop</button></footer>';
    dialog.querySelector('h2').textContent='Stop '+name+' · '+j.environment+'?';
    dialog.querySelector('button').onclick=()=>dialog.close();
    dialog.querySelector('button:last-child').onclick=()=>{dialog.close();if(current[p].run===j.run)command(p,action);};
    dialog.onclose=()=>dialog.remove();
    document.body.append(dialog);dialog.showModal();
   };find('footer').append(button);
  }
  cards.push(card);
 }
 $('section').replaceChildren(...cards);
}
async function refresh(){
 if(busy||polling)return;
 polling=true;
 const n=++seq;
 try{const result=await api('vps');if(n===seq)render(result);}
 catch(e){if(n===seq){host.textContent='Offline · status unknown';$('section').replaceChildren();out.textContent=e.message;}}finally{polling=false;}
}
await refresh();setInterval(refresh,5000);
