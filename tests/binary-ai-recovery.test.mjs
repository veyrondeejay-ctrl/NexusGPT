import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import {Worker} from 'node:worker_threads';
test('Binary waits safely through AI status outage then recovers on the same run', {timeout:50000}, async t=>{
 const root=fs.mkdtempSync(os.tmpdir()+'/nx-ai-');
 const w=new Worker(new URL('vps-fixture.mjs',import.meta.url),{workerData:{platform:'binary',environment:'demo',live:false,root,account:'A1',mode:'start',expires:Date.now()+60000,settings:{turbo:true,aiReview:true,aiEngine:'groq'},port:3000,token:'test',run:'test',jar:{},aiOffline:true}});
 t.after(async()=>{await w.terminate();fs.rmSync(root,{recursive:true,force:true})});
 let waiting=0;
 await new Promise((resolve,reject)=>{
  w.on('error',reject);
  w.on('exit',()=>reject(Error('early exit')));
  w.on('message',m=>{
   if(m.stop)return reject(Error(m.stop));
   if(m.state==='Checking AI connection'){
    try{assert.equal(m.ready,false);assert.equal(m.info.providerStatus.groq,'timeout');}catch(e){return reject(e)}
    if(++waiting===5)w.postMessage({aiOffline:false});
   }else if(m.state==='Running'){
    try{assert.ok(waiting>=5);resolve()}catch(e){reject(e)}
   }
  });
 });
});
