import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {nexusHttp} from '../ops/runtime/http.mjs';
import {seal} from '../server/_lib/session.js';
import {bridge} from '../js/vps-bridge.js';
process.env.NEXUS_SESSION_SECRET='fixture-only-never-used-by-deployment';
globalThis.__nexusStore={get:async id=>({gen:1,admin:id==='admin'||id==='sim',demo:id==='sim',revoked:id==='revoked'})};
const server=nexusHttp((req,res)=>res.end('unexpected fallback'));
async function check(url,id){
 const cookie=id?'nexus_a0='+seal({id,gen:1,dk:'test',exp:Date.now()+(id==='expired'?-1:10000)}):'';
 return new Promise(resolve=>{
  const res={statusCode:200,setHeader(k,v){this[k]=v},end(data){resolve({code:this.statusCode,data:String(data),cache:this['Cache-Control']})}};
  server.emit('request',{url,method:'GET',headers:{cookie}},res);
 });
}
for(const id of [null,'user','sim','expired','revoked','admin']){
 for(const path of ['/api/vps-page/index.html','/api/vps-page/','/api/vps-page/control.js','/vps/','/vps','/vps/index.html','/vps/control.js','/%76ps/']){
  const r=await check(path,id);
  assert.equal(r.code,id==='admin'?200:404);
  assert.match(r.cache,/no-store/);
  if(id!=='admin')assert.equal(r.data,'Not found');
 }
}
for(const path of ['index.html','deriv/index.html','capital/index.html'])assert.doesNotMatch(readFileSync(path,'utf8'),/href="\/vps|(?:VPS|Server) control/i);
globalThis.location={search:''};
for(const account of [null,{unlocked:true,admin:false},{unlocked:true,admin:true,demo:true},{admin:true,unlocked:false}]){
 globalThis.window={nexusAccount:account};
 assert.equal(bridge('binary',()=>({}),()=>{}).enabled,false);
}
console.log('PASS: dashboard, controller script and navigation restricted to active admins');
