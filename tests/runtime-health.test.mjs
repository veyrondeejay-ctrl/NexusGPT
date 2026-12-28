import test from 'node:test';
import assert from 'node:assert/strict';
import {slots,settledCopy,failure,pauseLane} from '../js/runtime-health.js';
import {choosePooled} from '../js/quote-health.js';

test('19 stale entries cannot override Server counts or create negative capacity',()=>{
  const engine={open:new Map(Array.from({length:19},(_,i)=>[i,{}])),remote:{active:true}};
  assert.equal(slots(engine,4).count,null);
  engine.remote.metrics={open:0,maxConcurrent:1};
  assert.deepEqual(slots(engine,4),{count:0,rows:[],free:1,max:1});
  engine.remote.metrics.open=3;
  assert.equal(slots(engine,4).free,0);
});
test('settlements require matching account, environment, contract and timestamp',()=>{
  const t={account_id:'A',account_type:'demo',contract_id:'12'};
  const row={...t,status:'won',settled_at:'2026-12-28T13:00:00Z'};
  assert.ok(settledCopy(t,row));
  for(const patch of [{account_id:'B'},{account_type:'real'},{contract_id:13},{status:'open'},{settled_at:null}])
    assert.equal(settledCopy(t,{...row,...patch}),false);
});
test('provider cooldown respects retry delay and isolates lanes',()=>{
  const a={},b={};
  pauseLane(a,failure(429,'private'),80,1000);
  assert.equal(a.backoff,81000);
  assert.equal(b.backoff,undefined);
  assert.equal(failure(403,'private'),'Access denied');
  assert.equal(failure(0,'timed out'),'Request timed out');
});
test('unsupported duration leaves another duration on same symbol available',()=>{
  const specs=['1t','5t'].map(key=>({type:'DIGITEVEN',key}));
  assert.equal(choosePooled(specs,['R_10'],(s,t,spec)=>spec.key!=='1t',new Map(),new Map(),1,10).spec.key,'5t');
});
import {allowedEntry,entryFilter} from '../js/runtime-health.js';
test('default and malformed filters require proof on every automatic path',()=>{
  const c={state:'READY',proofStatus:'PROVEN',provisional:false};
  for(const filter of [undefined,'obsolete','constructor','proven']){
    const s={entryFilter:filter,turbo:true,turboFree:true};
    assert.equal(entryFilter(filter),'proven');
    for(const role of ['entry','recovery','turbo','burst','strategy','probation']){
      assert.equal(allowedEntry(s,c,role),true);
      for(const patch of [{proofStatus:'REJECTED'},{provisional:true},{state:'PROBATION'},{proofStatus:'NO_DATA'}])
        assert.equal(allowedEntry(s,{...c,...patch},role),false);
    }
    assert.equal(allowedEntry(s,null,'manual'),true);
    assert.equal(allowedEntry(s,null,'turbo'),false);
  }
});
test('source filters separate Nexus entries, Turbo picks and manual trades',()=>{
  const ok=(entryFilter,role,turbo=true)=>allowedEntry({entryFilter,turbo},{state:'SIGNAL'},role);
  assert.ok(ok('ai','turbo') && !ok('ai','entry') && !ok('ai','turbo',false));
  assert.ok(ok('nexus','entry') && !ok('nexus','turbo'));
  assert.ok(ok('all','turbo') && ok('all','strategy'));
});
test('old free rein toggle cannot bypass migration, explicit filters persist and reset',async()=>{
  const db=new Map();
  globalThis.localStorage={getItem:k=>db.get(k),setItem:(k,v)=>db.set(k,v)};
  const {settings,sanitize}=await import('../js/settings.js');
  assert.equal(sanitize({turboFree:true}).turboFree,false);
  for(const entryFilter of ['ai','all','nexus','free','proven']){
    settings.update({entryFilter});
    assert.equal(settings.tradingSnapshot().entryFilter,entryFilter);
    assert.equal(settings.get().turboFree,entryFilter==='free');
  }
  settings.reset();
  assert.equal(settings.get().entryFilter,'proven');
});
