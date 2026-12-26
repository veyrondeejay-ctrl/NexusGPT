import {validSettlement} from './settlement-time.js';
import {latestForExport} from './export-snapshot.js';
function panel(title){
 const d=document.createElement('dialog');
 d.setAttribute('aria-label',title);
 d.style.cssText='margin:auto;width:min(640px,94vw);max-height:84dvh;overflow:auto;border:1px solid #355460;border-radius:16px;padding:22px;background:#101820;color:#eef7ff;box-shadow:0 0 0 100vmax #03070dbb;font:14px/1.55 system-ui';
 d.innerHTML='<div style="display:flex;align-items:center;justify-content:space-between;gap:10px"><strong style="color:#52e7ce;letter-spacing:.08em"></strong><button type="button" class="btn sm" aria-label="Close">×</button></div>';
 d.querySelector('strong').textContent='NEXUS  /  '+title;
 d.querySelector('button').onclick=()=>d.close();
 d.addEventListener('close',()=>d.remove());
 document.body.append(d);return d;
}
export function ask(message,kind='confirm',value=''){
 return new Promise(resolve=>{
  const d=panel(kind==='notice'?'Notice':'Confirm');
  const form=document.createElement('form');
  form.innerHTML='<p style="white-space:pre-wrap;overflow-wrap:anywhere;margin:18px 0"></p><div style="display:flex;gap:12px;justify-content:flex-end"><button type="button" class="btn">Cancel</button><button class="btn" style="background:#50e6cf;color:#051918;padding:10px 20px;border-radius:8px">Continue</button></div>';
  form.querySelector('p').textContent=message;
  const [cancel,ok]=form.querySelectorAll('button'),input=document.createElement('input');
  if(kind==='input'){input.className='input';input.value=value;input.style.marginBottom='16px';form.querySelector('p').after(input)}
  if(kind==='notice'){cancel.remove();ok.textContent='OK'}
  cancel.onclick=()=>d.close();
  form.onsubmit=e=>{e.preventDefault();d.close('yes')};
  d.onclose=()=>resolve(kind==='input'?(d.returnValue==='yes'?input.value:null):d.returnValue==='yes');
  d.append(form);d.showModal();(kind==='input'?input:kind==='notice'?ok:cancel).focus();
 });
}
export const dayKey=(t=Date.now())=>{
 const d=new Date(t);
 return [d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-');
};
export const dateOf=t=>t.closedAt||(t.status==='open'?(t.openedAt||t.placed_at):('account_type' in t?(validSettlement(t.settled_at,t.placed_at)?t.settled_at:null):t.settled_at||t.openedAt||t.placed_at));
export function sessions(rows,date){
 const groups=new Map();
 for(const t of rows.filter(t=>dateOf(t)!=null&&dayKey(dateOf(t))===date).sort((a,b)=>new Date(dateOf(b))-new Date(dateOf(a)))){
  const key=JSON.stringify([t.account_type||t.env,t.account_id||t.accountId,t.session_id||t.sessionId||null,t.currency||"USD"]);
  if(!groups.has(key))groups.set(key,[]);
  groups.get(key).push(t);
 }
 return [...groups.values()];
}
function result(t){return t.status==='open'?null:t.profit??t.pl}
export function totals(rows){
 const values=rows.map(result).filter(Number.isFinite);
 return {net:values.reduce((a,b)=>a+b,0),wins:values.filter(v=>v>0).length,losses:values.filter(v=>v<0).length,count:values.length};
}
const time=t=>new Date(t).toLocaleTimeString([],{hour:'2-digit',minute:'2-digit',hour12:false});
function line(parent,tag,value,css=''){
 const el=document.createElement(tag);el.textContent=value;el.style.cssText=css;parent.append(el);return el;
}
function money(n,c){return (n<0?'−':n>0?'+':'')+(c==='USD'?'$':c+' ')+Math.abs(n).toFixed(2)}
const tone=n=>n<0?'#ff555d':n>0?'#38db9e':'#a0afc0';
export function journal(date,read,save,cached=()=>[]){
 const d=panel('Day’s profit / loss');d.style.width='min(760px,94vw)';d.style.background='#121418';
 const tools=document.createElement('div');tools.style.cssText='display:flex;gap:8px;flex-wrap:wrap;margin:16px 0';
 tools.innerHTML='<input type="date" aria-label="Trading date" style="color-scheme:dark;padding:8px;border-radius:6px"><button class="btn sm">Refresh</button><button class="btn sm">Day CSV</button>';
 const input=tools.querySelector('input'),[refresh,csv]=tools.querySelectorAll('button');
 input.value=date;
 const body=document.createElement('div');d.append(tools,body);d.showModal();
 let seq=0;
 async function update(download=false){
  const current=++seq,key=input.value;
  if(!key)return;
  const draw=(groups,note)=>{
   body.replaceChildren();
   if(note)line(body,'div',note,'color:#eac373;font-size:12px');
   if(!groups.length){if(!note)line(body,'div','No transactions on this date.');return}
   const buckets=new Map();
   for(const group of groups){
    const t=group[0],id=JSON.stringify([t.account_type||t.env,t.account_id||t.accountId,t.currency||'USD']);
    if(!buckets.has(id))buckets.set(id,[]);
    buckets.get(id).push(group);
   }
   for(const [id,list] of buckets){
    const [env,account,currency]=JSON.parse(id),all=list.flat(),sum=totals(all);
    line(body,'div',[env,account?'•••'+String(account).slice(-3):'',key].filter(Boolean).join(' · '),'margin-top:10px;color:#a7b0bc;font-size:11px;letter-spacing:1px;text-transform:uppercase');
    line(body,'strong',sum.count?money(sum.net,currency):'—','font:bold 30px/1.3 system-ui;color:'+tone(sum.net));
    line(body,'div',sum.wins+' won　 '+sum.losses+' lost　 '+all.length+' trades　 '+list.length+(list.every(g=>g[0].session_id||g[0].sessionId)?' sessions':' groups')+(all.length>sum.count?'　 '+(all.length-sum.count)+' pending':'') ,'font-size:13px;color:#c3cbd6;margin:4px 0 12px');
    for(const [i,rows] of list.entries()){
     const first=rows[0],details=document.createElement('details'),stats=totals(rows);
     const head=line(details,'summary','','cursor:pointer;display:flex;gap:8px;align-items:center;flex-wrap:wrap;padding:10px 0;border-top:1px solid #292e35;font:13px system-ui;font-variant-numeric:tabular-nums');
     const color=tone(stats.net);
     line(head,'span',first.session_id||first.sessionId?'#'+(list.length-i):'Ungrouped','border-left:4px solid '+color+';padding-left:8px;color:#99a5b5');
     const start=Math.min(...rows.map(t=>+new Date(t.placed_at||t.openedAt||dateOf(t))));
     line(head,'b',time(start)+'–'+time(dateOf(first)),'color:'+color);
     line(head,'span',rows.length+' trades · '+(stats.count?Math.round(stats.wins*100/stats.count)+'% won':'pending'),'margin-left:auto;color:#acb6c3');
     line(head,'b',(stats.count?money(stats.net,currency):'—')+'  ›','color:'+color);
    for(const t of rows){
     const row=document.createElement('div');
     row.style.cssText='padding:9px 0;border-top:1px solid #263747;font-variant-numeric:tabular-nums';
     row.textContent=[new Date(dateOf(t)).toLocaleTimeString(),t.symbol||t.epic,t.label||(t.dir>0?'Buy':'Sell'),window.nexusAccount?.admin?t.origin:'',t.status,result(t)?.toFixed?.(2)??'—'].join('  ·  ');
     details.append(row);
    }
    body.append(details);
   }
   }
  };
  const local=()=>sessions(cached(),key);
  draw(local(),'Checking for updates…');
  try{
   const snapshot=download?await latestForExport(read,cached):{rows:await read(),fresh:true};
   const groups=sessions(snapshot.rows,key);
   if(seq!==current||!d.open)return;
   draw(groups,snapshot.fresh?'':'Sync pending. Export uses the saved transactions only.');
   if(download&&groups.length)save(groups.flat(),key,!snapshot.fresh);
  }catch{if(seq===current)draw(local(),'Sync unavailable. Showing saved trades only. Refresh before downloading.')}
 }
 input.onchange=refresh.onclick=()=>update();csv.onclick=()=>update(true);update();
}