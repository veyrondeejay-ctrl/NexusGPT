import {test} from 'node:test';
import assert from 'node:assert/strict';
import {brokerSettlement,validSettlement,needsSettlementReview} from '../js/settlement-time.js';
import {parseQuote,choosePooled,quoteCoverage} from '../js/quote-health.js';
import {learningReport} from '../js/learning-report.js';
const now=Date.parse('2026-12-27T00:00:00Z'), placed_at='2026-12-26T23:00:00Z';
test('settlement uses actual broker time over scheduled expiry, rejects future timestamps',()=>{
 const t={placed_at,status:'won'};
 assert.equal(brokerSettlement({sell_time:now/1000-60,date_expiry:now/1000+1e9},t,now).source,'sell_time');
 assert.equal(brokerSettlement({date_expiry:now/1000},t,now),null);
 assert.equal(validSettlement('2038-01-01',placed_at,now),false);
 assert.equal(needsSettlementReview({...t,settled_at:new Date(now).toISOString(),settlement_source:'observed'},now),true);
});
test('quote validation and pooled rotation respect availability and cooldown',()=>{
 assert.throws(()=>parseQuote({payout:0,ask_price:1}));
 assert.throws(()=>parseQuote({payout:2,ask_price:Infinity}));
 assert.equal(parseQuote({payout:'1.8',ask_price:'1'}).ratio,1.8);
 const specs=[{key:'x',type:'X'},{key:'y',type:'Y'},{key:'a',family:'accu'}];
 const select=(cursor,prices=new Map(),fails=new Map())=>choosePooled(specs,['A','B'],(s,t)=>s==='B'||t==='X',prices,fails,now,30000,cursor);
 assert.equal(select(0).spec.key,'x');
 assert.equal(select(1).symbol,'B');
 assert.equal(select(0,new Map([['x',{at:now}]]),new Map([['B|y',now+1000]])),null);
 assert.deepEqual(quoteCoverage([{provisional:true,proven:true,payoutOk:true},{payoutSource:'market_quote',proven:true,payoutOk:true}]),{total:2,estimated:1,market:1,pooled:0,other:0,ready:1});
});
test('recent analytics exclude uncertain dates and separate demo, real, currencies',()=>{
 const t={account_type:'demo',currency:'USD',status:'won',profit:2,stake:1,placed_at,settled_at:new Date(now-1000).toISOString(),origin:'jev',family:'digits'};
 const rows=[t,{...t,profit:-1,status:'lost',settled_at:'2038-01-01'}, {...t,profit:-1,status:'lost',settlement_source:'observed'}, {...t,account_type:'real',profit:100},{...t,currency:'EUR',profit:4}];
 const r=learningReport(rows,'demo',now);
 assert.equal(r.length,2);assert.equal(r[0].all.net,0);assert.equal(r[0].all.uncertain,2);assert.equal(r[0].recent.net,2);assert.equal(r[0].recent.n,1);assert.equal(r[1].all.net,4);
});
