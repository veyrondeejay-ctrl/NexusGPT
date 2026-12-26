import {test} from 'node:test';
import assert from 'node:assert/strict';
import {missingTradeBatch} from '../js/trade-backfill.js';
const time=n=>new Date(1700000000000+n*1000).toISOString();
const row=(id,n,status='won')=>({id,placed_at:time(n),status});
test('ledger catch-up is bounded and prioritizes open contracts',()=>{
 const own=Array.from({length:600},(_,i)=>row(i,i));
 own.push(row('open',0,'open'));
 const b=missingTradeBatch(own,[]);
 assert.equal(b.length,5);
 assert.equal(b[0].id,'open');
 assert.equal(b[1].id,599);
});
test('records older than the server retention window are not endlessly republished',()=>{
 const remote=Array.from({length:2000},(_,i)=>row(i+1,i+1));
 assert.deepEqual(missingTradeBatch([row('old',0),row('new',3000),row('open',0,'open'),remote[0]],remote).map(t=>t.id),['open','new']);
});
