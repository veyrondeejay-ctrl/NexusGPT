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
export const dateOf=t=>t.closedAt||t.settled_at||t.openedAt||t.placed_at;
export function sessions(rows,date){
 const groups=new Map();
 for(const t of rows.filter(t=>dayKey(dateOf(t))===date).sort((a,b)=>new Date(dateOf(b))-new Date(dateOf(a)))){
  const key=JSON.stringify([t.account_type||t.env,t.account_id||t.accountId,t.session_id||t.sessionId||null]);
  if(!groups.has(key))groups.set(key,[]);
  groups.get(key).push(t);
 }
 return [...groups.values()];
}
export function journal(date,read,save){
 const d=panel('Daily transactions');
 const tools=document.createElement('div');tools.style.cssText='display:flex;gap:8px;flex-wrap:wrap;margin:16px 0';
 tools.innerHTML='<input type="date" aria-label="Trading date" style="color-scheme:dark;padding:8px;border-radius:6px"><button class="btn sm">Refresh</button><button class="btn sm">Day CSV</button>';
 const input=tools.querySelector('input'),[refresh,csv]=tools.querySelectorAll('button');
 input.value=date;
 const body=document.createElement('div');d.append(tools,body);d.showModal();
 let seq=0;
 async function update(download=false){
  const current=++seq,key=input.value;
  if(!key)return;
  body.textContent='Updating transactions…';
  try{
   const groups=sessions(await read(),key);
   if(seq!==current||!d.open)return;
   body.textContent=groups.length?'Local time · Settled trades use their closing date.':'No transactions on this date.';
   for(const [i,rows] of groups.entries()){
    const first=rows[0], details=document.createElement('details'),head=document.createElement('summary');
    const result=t=>t.status==='open'?null:t.profit??t.pl;
    const net=rows.reduce((v,t)=>v+(Number(result(t))||0),0);
    const label=first.session_id||first.sessionId?'Session '+(groups.length-i):'Older trades · session unknown';
    head.textContent=[label,first.account_type||first.env,'•••'+String(first.account_id||first.accountId||'').slice(-3),rows.length+' trades',net.toFixed(2)+' '+(first.currency||'')].join('  ·  ');
    head.style.cssText='padding:14px 0;cursor:pointer;font-weight:650;color:'+(net<0?'#ff858b':'#60e6c2');
    details.append(head);details.open=i===0;
    for(const t of rows){
     const row=document.createElement('div');
     row.style.cssText='padding:9px 0;border-top:1px solid #263747;font-variant-numeric:tabular-nums';
     row.textContent=[new Date(dateOf(t)).toLocaleTimeString(),t.symbol||t.epic,t.label||(t.dir>0?'Buy':'Sell'),window.nexusAccount?.admin?t.origin:'',t.status,result(t)?.toFixed?.(2)??'—'].join('  ·  ');
     details.append(row);
    }
    body.append(details);
   }
   if(download&&groups.length)save(groups.flat(),key);
  }catch{if(seq===current)body.textContent='Sync unavailable. Refresh before downloading.'}
 }
 input.onchange=refresh.onclick=()=>update();csv.onclick=()=>update(true);update();
}
