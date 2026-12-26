import assert from 'node:assert/strict';
import {test} from 'node:test';
import {sessions,dayKey} from '../js/nexus-ui.js';
import {recoveryFor,earlyExit} from '../capital/js/exits.js';
const t={id:'n',openedAt:100,mode:'SCALP',riskAmount:8,source:'auto',env:'demo',accountId:'1'};
const loss={...t,id:'loss',status:'closed',openedAt:10,closedAt:90,pl:-2};
test('claim only the most recent loss once on this account',()=>{
 const rec=recoveryFor([loss],t);
 assert.equal(rec.recoveryTarget,2.1);
 assert.deepEqual(recoveryFor([loss,{...t,...rec}],{...t,openedAt:120}),{});
 for(const change of [{env:'live'},{accountId:'2'},{pl:2},{source:'manual'}])assert.deepEqual(recoveryFor([{...loss,...change}],t),{});
 assert.equal(earlyExit({...t,...rec},2.1,{recoverExit:true},101),'RECOVERY_TARGET');
 assert.equal(earlyExit({...t,...rec},2.09,{recoverExit:true},101),null);
});
test('fast exits are opt-in and skip manual, other modes and adds',()=>{
 const s={quickScalp:true};
 assert.equal(earlyExit(t,2,s,200),'QUICK_PROFIT');
 assert.equal(earlyExit(t,-1,s,60100),'QUICK_TIME_LIMIT');
 for(const change of [{source:'manual'},{mode:'DAY'},{parentId:'x'}])assert.equal(earlyExit({...t,...change},2,s,60100),null);
 assert.equal(earlyExit(t,2,{},60100),null);
 assert.equal(earlyExit(t,8,{firstExit:true},200),'FIRST_TARGET');
});
test('group local settlement day by account, mode and session',()=>{
 const a={...t,sessionId:'1',openedAt:new Date(2026,11,24,23).getTime(),closedAt:new Date(2026,11,25,1).getTime()};
 const rows=[a,a,{...a,env:'live'},{...a,sessionId:'2'},{...a,accountId:'2'}];
 assert.equal(sessions(rows,'2026-12-24').length,0);
 assert.deepEqual(sessions(rows,'2026-12-25').map(x=>x.length),[2,1,1,1]);
 assert.equal(dayKey(a.closedAt),'2026-12-25');
});
