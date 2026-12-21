import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import {Worker} from 'node:worker_threads';
import {selectSession} from '../ops/runtime/control.mjs';
import {seal} from '../server/_lib/session.js';
process.env.NEXUS_SESSION_SECRET='fixture-key-only-for-local-test';
test('reject live and mismatched Capital cookies, strip irrelevant cookies',()=>{
 const req=env=>({headers:{cookie:'nexus_c0='+seal({env,accountId:'A1'})+'; other=value; nexus_s0=unrelated'}});
 assert.throws(()=>selectSession(req('live'),'capital','A1'));
 assert.throws(()=>selectSession(req('demo'),'capital','A2'));
 assert.deepEqual(Object.keys(selectSession(req('demo'),'capital','A1')),['nexus_c0']);
});
for(const platform of ['binary','capital'])for(const [live,match] of [[true,false],[false,true],[true,true]]){
 const environment=live&&match?(platform==='binary'?'real':'live'):'demo';
 test(platform+(!match?' rejects wrong account mode':' '+environment+' fixture starts, pauses and resumes'),{timeout:38000,concurrency:true},async t=>{
  const root=fs.mkdtempSync(os.tmpdir()+'/nx-');
  const w=new Worker(new URL('vps-fixture.mjs',import.meta.url),{workerData:{platform,live,environment,root,account:'A1',mode:'start',expires:Date.now()+60000,settings:{watchlist:['EURUSD']},port:3000,token:'test',run:'test',jar:{}}});
  t.after(async()=>{await w.terminate();fs.rmSync(root,{recursive:true,force:true})});
  let phase=0;
  await new Promise((resolve,reject)=>{
   w.on('error',reject);
   w.on('exit',()=>reject(Error('early exit')));
   w.on('message',m=>{
    if(!match)return m.stop?resolve():reject(Error('expected refusal'));
    if(m.stop)return reject(Error(m.stop));
    if(m.state==='Running'&&phase===0){phase++;w.postMessage({mode:'pause'})}
    else if(m.state==='Paused'&&phase===1){phase++;w.postMessage({mode:'start'})}
    else if(m.state==='Running'&&phase===2){phase++;w.postMessage({mode:'start',offline:true})}
    else if(m.state==='Waiting for controller'&&phase===3){phase++;w.postMessage({mode:'start',offline:false})}
    else if(m.state==='Running'&&phase===4)resolve();
   });
  });
 });
}
import {validateStart} from '../ops/runtime/policy.mjs';
test('explicit confirmation cannot transfer across real accounts',()=>{
 const settings={stake:1,stopLoss:5,takeProfit:10};
 assert.equal(validateStart('binary','demo','A1','demo A1',settings),'');
 assert.ok(validateStart('binary','demo','A1','real A1',settings));
 assert.ok(validateStart('binary','real','A1',undefined,settings));
 assert.ok(validateStart('binary','real','A1','real A2',settings));
 assert.equal(validateStart('binary','real','A1','real A1',settings),'');
 assert.ok(validateStart('capital','real','A1','real A1',settings));
 assert.ok(validateStart('capital','live','A1','live A1',{}));
});
import {evidence} from '../ops/runtime/analysis.mjs';
test('ranking stays neutral on small, invalid or reversing samples and remains bounded',()=>{
 assert.equal(evidence(Array(29).fill(1)).adjustment,0);
 assert.equal(evidence([NaN,Infinity]).n,0);
 assert.equal(evidence([...Array(50).fill(1),...Array(12).fill(-1)]).adjustment,0);
 assert.equal(evidence(Array(200).fill(20)).adjustment,1);
 assert.ok(evidence(Array(50).fill(-1)).adjustment<0);
});
