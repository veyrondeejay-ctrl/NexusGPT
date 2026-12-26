import { isAdmin } from './role.js';

const css = `.nx-latency{background:linear-gradient(145deg,#111a24,#0b1119);border:1px solid #263747;border-radius:14px;padding:14px;color:#e8f1f8;margin-bottom:12px}.nx-lg-head{display:flex;justify-content:space-between;align-items:center;gap:10px}.nx-lg-title{font-size:13px;font-weight:800;letter-spacing:.04em}.nx-lg-badge{border-radius:99px;padding:5px 10px;font-size:11px;font-weight:800;background:#123528;color:#78e6ad}.nx-lg-badge.warn{background:#3b2d12;color:#ffd274}.nx-lg-badge.bad{background:#431b21;color:#ff7c83}.nx-lg-body{display:flex;align-items:center;gap:18px;flex-wrap:wrap}.nx-lg-svg{width:172px;height:105px}.nx-lg-copy{font-size:12px;color:#a7b7c5;display:grid;grid-template-columns:repeat(2,minmax(100px,1fr));gap:8px}.nx-lg-copy b{display:block;color:#eef6fc;font-size:15px}.nx-lg-btn{background:#1b2b3a;color:#dcebf5;border:1px solid #354b5c;border-radius:8px;padding:7px 10px;cursor:pointer;font-size:11px}`;
function ensureStyle(){if(!isAdmin()||document.getElementById('nx-lg-style'))return;const s=document.createElement('style');s.id='nx-lg-style';s.textContent=css;document.head.append(s)}
export class LatencyGauge {
  constructor({getSample, label='Browser'}){this.getSample=getSample;this.label=label;this.samples=[];this.events=[];this.lastEvent=false;this.timer=null;this.root=null;this.onCopy=null}
  start(root){this.stop();if(!isAdmin()||!root)return;ensureStyle();this.root=root;this.draw();this.timer=setInterval(()=>{if(!isAdmin()||!this.root?.isConnected){this.stop();return}const v=this.getSample();
 const label=v?.label==='Server'?'Server':'Browser';
 if(label!==this.label){this.samples=[];this.events=[];this.lastEvent=false;this.label=label}
 if(v?.rtt==null)this.samples=[];
 if(v?.rtt!=null&&Number.isFinite(Number(v.rtt)))this.samples.push({t:Date.now(),v:Number(v.rtt)});if(v?.event){const eventTime=typeof v.event==='number'?v.event:(!this.lastEvent?Date.now():null);if(eventTime&&this.events.at(-1)!==eventTime)this.events.push(eventTime)}this.lastEvent=!!v?.event;this.samples=this.samples.slice(-20);this.events=this.events.filter(t=>Date.now()-t<300000);this.draw()},15000);this.root.addEventListener('click',this.onCopy=e=>{if(e.target.closest('[data-lg-copy]'))this.copy()})}
  stop(){clearInterval(this.timer);this.timer=null;if(this.root&&this.onCopy)this.root.removeEventListener('click',this.onCopy);this.root?.replaceChildren();this.root=null;this.onCopy=null}
  draw(){if(!isAdmin()||!this.root)return;const a=this.samples.map(x=>x.v),avg=a.length?a.reduce((x,y)=>x+y,0)/a.length:0,min=a.length?Math.min(...a):0,max=a.length?Math.max(...a):0,jitter=a.length>1?Math.sqrt(a.reduce((s,x)=>s+(x-avg)**2,0)/a.length):0;const bad=avg>180||this.events.length>=2, zone=bad?'bad':avg>80?'warn':'', status=!a.length?'Waiting for timing':bad?'High latency':avg>80?'Watch latency':'Optimal', current=a.at(-1), deg=Math.min(180,Math.max(0,(current||0)/300*180)), color=bad?'#ff5b65':avg>80?'#ffc44d':'#50dfa0';
 this.root.innerHTML=`<section class="nx-latency" style="padding:12px 16px">
 <div class="nx-lg-head" style="flex-wrap:wrap;gap:8px">
 <b>${this.label} · ${a.length?Math.round(current)+' ms':'—'}</b>
 <span class="nx-lg-badge ${zone}">${status}</span>
 <small style="margin-left:auto">Avg / min / max / jitter · ${a.length?[avg,min,max,jitter].map(Math.round).join(' / ')+' ms':'—'} · ${this.events.length} drops / 5m</small>
 <button type="button" class="btn sm" data-lg-copy>Copy snapshot</button></div>
 <div style="position:relative;margin:10px 0 5px;height:7px;background:linear-gradient(90deg,#50dfa0 26.66%,#ffc44d 26.66% 60%,#ff5b65 60%);border-radius:6px;opacity:${a.length?1:.35}">
 ${a.length?`<i style="position:absolute;left:${deg/1.8}%;top:50%;transform:translate(-50%,-50%);border:3px solid white;background:#101820;width:14px;height:14px;border-radius:50%"></i>`:''}</div>
 <div style="display:grid;grid-template-columns:26.66% 33.34% auto;font-size:11px;color:#adbdce"><span>≤80 ms</span><span>81–180 ms</span><span>Over 180 ms</span></div></section>`;}
  async copy(){if(!isAdmin())return;const a=this.samples.map(x=>x.v),avg=a.length?a.reduce((x,y)=>x+y,0)/a.length:0,jitter=a.length>1?Math.sqrt(a.reduce((s,x)=>s+(x-avg)**2,0)/a.length):0;const text=JSON.stringify({timestamp:new Date().toISOString(),host:this.label,avgMs:Math.round(avg),minMs:a.length?Math.round(Math.min(...a)):null,maxMs:a.length?Math.round(Math.max(...a)):null,jitterMs:Math.round(jitter),disconnects5m:this.events.length});try{await navigator.clipboard.writeText(text);this.root.querySelector('[data-lg-copy]').textContent='Snapshot copied'}catch{}}
}
