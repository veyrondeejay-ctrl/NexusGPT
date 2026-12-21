import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {capCall} from '../server/_lib/capital.js';
globalThis.window = {addEventListener(){}, __nexusTransport:()=>({close(){}})};
globalThis.location = {pathname:'/deriv/'};
const {DerivSocket} = await import('../js/ws.js');
const source = (await readFile('capital/js/capi.js','utf8')).replace("'/js/log.js'", JSON.stringify(new URL('../js/log.js',import.meta.url).href));
const {CapApi} = await import('data:text/javascript;base64,'+Buffer.from(source).toString('base64'));
test('silent socket emits one close even when the handshake stalls',async()=>{
 const s=new DerivSocket('test','mock');
 let closes=0;
 s.on('close',()=>closes++);
 const ready=s.open(); s.ws.onopen(); await ready;
 s.send=async()=>{throw Object.assign(new Error(),{code:'Timeout'})};
 await s.ping(); s.ws.onclose({code:1006});
 assert.equal(closes,1);
 assert.equal(s.isOpen,false);
});
test('failed CFD switch blocks order replay, successful switch uses new token',async()=>{
 for(const ok of [false,true]){
  const calls=[];
  globalThis.fetch=async(_,opts)=>{
   calls.push(opts);
   if(calls.length===1)return new Response(null,{status:401});
   if(calls.length===2)return Response.json({currentAccountId:'other'},{headers:{CST:'c','X-SECURITY-TOKEN':'old'}});
   if(calls.length===3)return new Response(null,{status:ok?200:403,headers:{'X-SECURITY-TOKEN':'new'}});
   return Response.json({dealReference:'mock'});
  };
  const result=capCall({env:'demo',accountId:'selected'},'POST','/api/v1/positions',{});
  if(ok){await result; assert.equal(calls[3].headers['X-SECURITY-TOKEN'],'new')}
  else {await assert.rejects(result,{status:409});assert.equal(calls.length,3)}
 }
});
test('invalid positions cannot masquerade as a flat account',async()=>{
 for(const body of ['<html>', '{}', 'null','']){
  globalThis.fetch=async()=>new Response(body);
  await assert.rejects(capCall({env:'demo'},'GET','/api/v1/positions'),{status:502});
 }
});
test('retry gateway failure once on reads only',async()=>{
 for(const method of ['GET','POST','DELETE','PUT']){
  let n=0;
  window.__capApi=async()=>({status:++n===1?503:200,json:{positions:[]}});
  const p=new CapApi().call(method,'/api/v1/positions');
  if(method==='GET'){await p;assert.equal(n,2)}
  else {await assert.rejects(p,{status:503});assert.equal(n,1)}
 }
});
import {createServer} from '../tools/devserver.mjs';
import {Readable} from 'node:stream';
test('aborted API upload is contained and next malformed request returns 400',async()=>{
 const srv=createServer();
 for(const aborted of [true,false]){
  const req=Readable.from((async function*(){
   yield '{';
   if(aborted) throw Object.assign(new Error('aborted'),{code:'ECONNRESET'});
  })());
  Object.assign(req,{aborted,url:'/api/capital/proxy',headers:{host:'localhost','content-type':'application/json'}});
  const res={end(){this.ended=true}};
  srv.emit('request',req,res);
  await new Promise(r=>setImmediate(r));
  if(aborted)assert.equal(res.ended,undefined);
  else assert.equal(res.statusCode,400);
 }
});
