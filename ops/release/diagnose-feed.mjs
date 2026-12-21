// No broker authentication. Only public market data and filtered local telemetry.
import {readdirSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import {WS_PUBLIC} from '../../js/config.js';
const root='/var/lib/nexus/controllers';
const summarize=msg=>String(msg).match(/timed out|timeout|disconnected|rate limit|not open|closed|unauthorized|invalid|failed|unsupported|too many|too large|connecting|connected|available|reconnecting|error|forbidden|unavailable/ig)?.join(' ')||'other';
for(const file of readdirSync(root).filter(x=>/^[a-f0-9]{64}\.db$/.test(x))){
 let db;
 try{
  db=new DatabaseSync(root+'/'+file,{readOnly:true});
  const rows=JSON.parse(db.prepare('SELECT v FROM state WHERE k=?').get('nexus.log.v1')?.v||'[]');
  const market=rows.filter(e=>['market','ws'].includes(e.cat));
  if(!market.length) continue;
  const saved=db.prepare("SELECT length(v) AS bytes FROM state WHERE k='nexus.trades'").get();
  console.log('Binary ledger size',saved?.bytes||0);
  console.log('Recent binary connection events');
  for(const e of market.slice(-16))console.log(new Date(e.t).toISOString(),e.cat==='market'?'feed':'socket',summarize(e.msg),String(e.data?.code||'').replace(/[^a-zA-Z0-9_]/g,'').slice(0,24));
 }catch{console.log('Log unavailable')}finally{db?.close()}
}
globalThis.location=new URL('http://localhost/deriv/');
globalThis.window=globalThis;
const events=new EventTarget();
globalThis.addEventListener=events.addEventListener.bind(events);
globalThis.dispatchEvent=events.dispatchEvent.bind(events);
globalThis.document={body:null,visibilityState:'visible',addEventListener(){}};

const {MarketFeed}=await import('../../js/market.js');
const {DerivSocket}=await import('../../js/ws.js');
const original=DerivSocket.prototype.send;
DerivSocket.prototype.send=async function(req,opt){
 if(this.url!==WS_PUBLIC||!['active_symbols','ticks_history','contracts_for','ping','forget'].some(k=>k in req))throw Error('Public data only');
 try{return await original.call(this,req,opt)}
 catch(e){console.log('Request failed',Object.keys(req)[0],e.code||summarize(e.message));throw e}
};
const feed=new MarketFeed();
feed.extra=()=>({jump:true,step:true});
const ticks=new Set();
feed.on('tick',({symbol})=>ticks.add(symbol));
feed.on('state',state=>console.log('Market feed',state));
feed.on('symbols',list=>console.log('Selected',list.length));
function report(){
 const s=feed.socket;
 console.log('Selected / loaded / ticking',feed.symbols.length,feed.buffers.size,ticks.size,'socket',s?.state,'sent / received',s?.sent,s?.received,'pending',s?.pending.size,'ping ms',s?.latency);
 if(feed.state==='live'&&ticks.size&&s.latency!=null)process.exit(0);
}
setInterval(report,5000);
setTimeout(()=>{report();process.exit(2)},45000);
await feed.start();
if(feed.socket?.isOpen)await feed.socket.ping();
