// Public market data only. No broker credentials or trading socket.
import {WS_PUBLIC,SYMBOL_PATTERN} from '../../js/config.js';
export function check(ws, log=console.log) {
 let step='open', sent, done=false;
 const finish=reason=>{
  if(done)return;
  done=true;
  clearTimeout(timer);
  log('Deriv public feed:',step,reason);
  ws.close();
 };
 const timer=setTimeout(()=>finish('timeout'),25000);
 ws.onerror=()=>finish('connection failed');
 ws.onclose=ev=>finish('closed '+ev.code);
 ws.onopen=()=>{
  step='ping';sent=performance.now();
  ws.send(JSON.stringify({ping:1}));
 };
 ws.onmessage=({data})=>{
  if(done)return;
  let m;
  try{m=JSON.parse(data)}catch{return finish('invalid response')}
  if(m.error)return finish(String(m.error.code||'API error').slice(0,60));
  if(step==='ping'&&m.msg_type==='ping'){
   log('VPS to Deriv public ping',Math.round(performance.now()-sent),'ms');
   step='symbols';ws.send(JSON.stringify({active_symbols:'brief'}));
  }else if(step==='symbols'&&Array.isArray(m.active_symbols)){
   const available=m.active_symbols.filter(s=>SYMBOL_PATTERN.test(s.underlying_symbol)&&s.exchange_is_open!==0&&s.is_trading_suspended!==1);
   log('Eligible volatility markets',available.length);
   if(!available.length)return finish('no eligible symbols');
   step='history';ws.send(JSON.stringify({ticks_history:available[0].underlying_symbol,count:10,end:'latest',style:'ticks',adjust_start_time:1,subscribe:1}));
  }else if(m.history?.prices?.length)step='live tick';
  else if(m.tick&&step==='live tick')finish('received');
 };
}
if(import.meta.main)check(new WebSocket(WS_PUBLIC));
