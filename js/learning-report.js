import {needsSettlementReview,validSettlement} from './settlement-time.js';
import {quoteCoverage} from './quote-health.js';
// Analytics only: never feeds order logic. Keep currencies and money modes separated.
export function learningReport(trades, scope, now=Date.now()) {
  const rows=trades.filter(t=>t.account_type===scope);
  const byCurrency=new Map();
  for(const t of rows) {
    if(!['won','lost','sold','even'].includes(t.status)||t.profit==null||t.profit===''||!Number.isFinite(Number(t.profit))) continue;
    const currency=t.currency||'Unknown';
    if(!byCurrency.has(currency))byCurrency.set(currency,[]);
    byCurrency.get(currency).push(t);
  }
  const summarize=xs=>{
    let net=0,stake=0,wins=0,losses=0,peak=0,dd=0,datedNet=0;
    for(const t of xs.slice().sort((a,b)=>String(a.settled_at).localeCompare(String(b.settled_at)))){
      const p=Number(t.profit);net+=p;stake+=Math.max(0,Number(t.stake)||0);wins+=p>0;losses+=p<0;
      if(!needsSettlementReview(t,now)){datedNet+=p;peak=Math.max(peak,datedNet);dd=Math.max(dd,peak-datedNet)}
    }
    return {n:xs.length,net,stake,wins,losses,roi:stake?net/stake:null,win:xs.length?wins/xs.length:null,drawdown:dd,uncertain:xs.filter(t=>needsSettlementReview(t,now)).length};
  };
  const groups=(xs,key)=>[...xs.reduce((m,t)=>{const k=t[key]||'unknown';if(!m.has(k))m.set(k,[]);m.get(k).push(t);return m},new Map())].map(([key,list])=>({key,...summarize(list)})).sort((a,b)=>b.n-a.n);
  return [...byCurrency].map(([currency,xs])=>{
    const verified=xs.filter(t=>validSettlement(t.settled_at,t.placed_at,now)&&t.settlement_source!=='observed');
    const recent=verified.filter(t=>Date.parse(t.settled_at)>=now-24*3600000);
    return {currency,all:summarize(xs),recent:summarize(recent),byOrigin:groups(xs,'origin'),byFamily:groups(xs,'family'),recentFamily:groups(recent,'family'),byVersion:groups(xs,'nexus_version')};
  });
}
export {quoteCoverage};
