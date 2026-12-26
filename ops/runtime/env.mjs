import {registerHooks} from 'node:module';
import {DatabaseSync} from 'node:sqlite';
import {createHash} from 'node:crypto';
export function runtime(data){
 registerHooks({resolve(spec,ctx,next){
  if(spec.startsWith('/js/'))return next(new URL('../..'+spec,import.meta.url).href,ctx);
  return next(spec,ctx);
 }});
 const id=createHash('sha256').update(data.platform+':'+data.environment+':'+data.account).digest('hex');
 const db=new DatabaseSync(data.root+'/'+id+'.db');
 db.exec('PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA busy_timeout=3000; CREATE TABLE IF NOT EXISTS state(k TEXT PRIMARY KEY,v TEXT)');
 const get=db.prepare('SELECT v FROM state WHERE k=?'),put=db.prepare('INSERT INTO state(k,v) VALUES(?,?) ON CONFLICT(k) DO UPDATE SET v=excluded.v WHERE state.v<>excluded.v'),del=db.prepare('DELETE FROM state WHERE k=?');
 const storage={getItem:k=>get.get(k)?.v??null,setItem:(k,v)=>put.run(k,String(v)),removeItem:k=>del.run(k)};
 const session=new Map();
 const events=new EventTarget();
 Object.defineProperty(globalThis,'localStorage',{value:storage,configurable:true});
 Object.defineProperty(globalThis,'sessionStorage',{value:{getItem:k=>session.get(k),setItem:(k,v)=>session.set(k,v)},configurable:true});
 Object.assign(globalThis,{window:globalThis,document:{body:null,addEventListener(){},visibilityState:'visible'},location:new URL('http://127.0.0.1:'+data.port+(data.platform==='binary'?'/deriv/':'/capital/')),addEventListener:events.addEventListener.bind(events),dispatchEvent:events.dispatchEvent.bind(events)});
 return storage;
}
export async function engines(data){
 const {shared}=await import('../../js/shared.js');
 if(data.platform==='capital'){
  const {CapEngine}=await import('../../capital/js/engine.js');
  const engine=new CapEngine();engine.runId=data.run;
  engine.saveSettings({...data.settings,automation:'signals'});
  return {shared,engine};
 }
 const [{MarketFeed},{Scanner},{AccountConnection},{Ledger},{Engine},{settings}]=await Promise.all(['market','scanner','connection','ledger','engine','settings'].map(n=>import('../../js/'+n+'.js')));
 settings.update(data.settings);
 const market=new MarketFeed(),scanner=new Scanner(market,settings),conn=new AccountConnection(),ledger=new Ledger();
 const engine=new Engine({market,scanner,conn,ledger,settings});
 scanner.tradeSocket=()=>conn.socket;
 conn.on('connected',()=>scanner.setAccount(conn.type,conn.currency));
 market.extra=()=>({jump:settings.get().mktJump,step:settings.get().mktStep});
 engine.turboCfg=()=>({configured:false});
 return {shared,engine,market,scanner,conn,ledger};
}

