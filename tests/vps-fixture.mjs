import {workerData as d,parentPort} from 'node:worker_threads';
let offline=false, aiOffline=!!d.aiOffline;
parentPort.on('message',m=>{if(m.offline!=null)offline=m.offline;if(m.aiOffline!=null)aiOffline=m.aiOffline});
const env=d.live?'live':'demo';
globalThis.fetch=async(url,o)=>{
 const body=JSON.parse(o.body||'{}');
 if(aiOffline&&url.pathname.startsWith('/api/ai/'))throw new DOMException('Fixture timeout','TimeoutError');
 if(offline&&url.pathname.endsWith('/lease'))return Response.json({controller:false});
 if(body.method&&body.method!=='GET')throw Error('Fixture forbids orders');
 const response={
  '/api/ai/turbo':{configured:true},
  '/api/ai/jev':{configured:false},
  '/api/ai/gemini':{configured:false},
  '/api/deriv/accounts':{accounts:[{account_id:'A1',account_type:d.live?'real':'demo',currency:'USD'}]},
  '/api/deriv/otp':{url:'wss://mock.invalid'},
  '/api/sync/lease':{controller:true,expiresAt:Date.now()+40000},
  '/api/sync/trades':{trades:[]},
  '/api/capital/status':{signedIn:true,env,accountId:'A1'},
  '/api/capital/proxy':{env,accountId:'A1',accounts:[{accountId:'A1',balance:{balance:1000},currency:'USD'}],positions:[],markets:[{epic:'EURUSD',marketStatus:'CLOSED'}]}
 }[url.pathname]||{};
 return Response.json(response);
};
globalThis.WebSocket=class{
 constructor(){setImmediate(()=>this.onopen())}
 send(str){
  const b=JSON.parse(str),k=Object.keys(b)[0],id=String(b.req_id);
  if(b.buy)throw Error('Fixture forbids purchases');
  const emit=data=>this.onmessage({data:JSON.stringify({req_id:b.req_id,subscription:{id},...data})});
  setImmediate(()=>emit({msg_type:k==='ticks_history'?'history':k,active_symbols:[{underlying_symbol:'R_10',pip_size:2}],portfolio:{contracts:[]},balance:{balance:1000,currency:'USD'},history:{times:[],prices:[]}}));
  if(k==='ticks_history')setInterval(()=>emit({msg_type:'tick',tick:{quote:100,epoch:Date.now()/1000}}),600);
 }
 close(){}
};
await import('../ops/runtime/runner.mjs');
