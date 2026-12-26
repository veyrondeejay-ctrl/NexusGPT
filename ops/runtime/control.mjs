import {validateStart} from './policy.mjs';
import {Worker} from 'node:worker_threads';
import fs from 'node:fs';
import {randomUUID} from 'node:crypto';
import {liveAccount,workerIdentity} from '../../server/_lib/account.js';
import {seal,unseal,parseCookies,getSession} from '../../server/_lib/session.js';

const jobs=new Map(), platforms=['binary','capital'];
const root=process.env.NEXUS_RUN_DIR || '/var/lib/nexus/controllers';
const file=p=>root+'/'+p+'.sealed';
const stamp=()=>Date.now();
const active=j=>j && ['start','pause'].includes(j.mode);
const fail=(status,message)=>Object.assign(new Error(message),{status});
function save(j){
 const f=file(j.platform);
 const tmp=f+'.tmp-'+randomUUID();
 fs.writeFileSync(tmp,seal({platform:j.platform,environment:j.environment,owner:j.owner,gen:j.gen,account:j.account,mode:j.mode,jar:j.jar,settings:j.settings,expires:j.expires,run:j.run}),{mode:0o600,flag:'wx'});
 fs.renameSync(tmp,f);
}
function finish(j,why){
 j.mode='stop'; j.state=why; j.at=Date.now();j.info={};
 clearTimeout(j.retry);
 try{fs.rmSync(file(j.platform),{force:true});}catch{console.error('[vps] Unable to remove session');}
 if(j.platform==='binary'){try{fs.rmSync(root+'/binary-health.json',{force:true});}catch{}}
 j.jar={}; j.token=null;
 j.worker?.terminate();
}
function launch(j){
 if(!active(j)||j.worker)return;
 if(j.expires<=stamp())return finish(j,'Unlock and start again');
 j.state='Connecting'; j.at=stamp(); j.token=randomUUID();
 const worker=new Worker(new URL('./runner.mjs',import.meta.url),{workerData:{
  platform:j.platform,environment:j.environment,account:j.account,jar:j.jar,mode:j.mode,settings:j.settings,run:j.run,
  token:j.token,expires:j.expires,port:Number(process.env.PORT||3000),root
 },resourceLimits:{maxOldGenerationSizeMb:192},stdout:true,stderr:true});
 worker.stdout.resume();worker.stderr.resume();
 j.worker=worker;
 worker.on('message',m=>{
  if(j.worker!==worker||!active(j))return;
  try{
   if(m.stop)return finish(j,m.stop);
   if(m.jar){j.jar=m.jar;save(j);return;}
   j.at=stamp(); j.state=m.state;j.info=m.info;
   if(m.ready)j.failures=0;
   if(j.platform==='binary'){
    const f=root+'/binary-health.json';
    fs.writeFileSync(f+'.tmp',JSON.stringify({connected:m.connected,updatedAt:j.at,pingMs:m.info?.ping,accounts:[]}),{mode:0o600});
    fs.renameSync(f+'.tmp',f);
   }
  }catch{finish(j,'Storage unavailable');}
 });
 worker.on('error',e=>console.error('[vps]',j.platform,e.code||e.name));
 worker.on('exit',()=>{
  j.worker=null;
  if(!active(j))return;

  if(++j.failures>6)return finish(j,'Repeated failure — review required');
  j.state='Retrying'; j.retry=setTimeout(()=>launch(j),Math.min(60000,2000*2**j.failures));
 });
}
let started=false,instance;
export function boot(){
 if(started)return;
 fs.mkdirSync(root,{recursive:true,mode:0o700});
 if(!fs.existsSync(root+'/instance'))fs.writeFileSync(root+'/instance',randomUUID().slice(0,8),{flag:'wx',mode:0o600});
 instance=fs.readFileSync(root+'/instance','utf8').trim();
 started=true;
 for(const p of platforms){
  if(!fs.existsSync(file(p)))continue;
  try{
   const j=unseal(fs.readFileSync(file(p),'utf8'));
   if(j.platform!==p||!active(j)||!['demo',p==='binary'?'real':'live'].includes(j.environment))throw Error();
   j.failures=0;jobs.set(p,j);launch(j);
  }catch{console.error('[vps] Cannot restore',p);}
 }
 setInterval(()=>{
  for(const j of jobs.values())if(active(j)){
   if(stamp()>=j.expires)finish(j,'Authorization expired');
   else if(j.worker&&stamp()-j.at>90000)j.worker.terminate();
  }
 },5000).unref();
}
export async function workerRequest(path,req){
 const token=req.headers['x-nexus-worker'];
 if(!token)return true;
 if(!['127.0.0.1','::1','::ffff:127.0.0.1'].includes(req.socket?.remoteAddress))return false;
 const j=[...jobs.values()].find(job=>active(job)&&job.token===token);
 if(!j||j.expires<=stamp())return false;
 const common=['/api/sync/lease','/api/sync/trades','/api/calendar','/api/lessons','/api/ai/jev','/api/ai/turbo','/api/ai/gemini'];
 const broker=j.platform==='binary'?['/api/deriv/accounts','/api/deriv/otp']:['/api/capital/proxy','/api/capital/status'];
 if(!common.includes(path)&&!broker.includes(path))return false;
 req[workerIdentity]={id:j.owner,gen:j.gen};
 return !!await liveAccount(req);
}
export function reserved(b,req){
 const j=jobs.get(b.platform);
 return active(j)&&j.account===String(b.account)&&b.environment===j.environment&&!b.release&&req.headers['x-nexus-worker']!==j.token;
}
export function selectSession(req,p,account,environment='demo'){
 const cap=p==='capital';
 const sess=getSession(req,cap?'nexus_c':'nexus_s');
 if(!sess || (cap&&(sess.env!==environment||String(sess.accountId)!==account)))throw fail(409,'Connect the selected account first.');
 const pattern=cap?/^nexus_c[0-3]$/:/^nexus_s[0-3]$/;
 return Object.fromEntries(Object.entries(parseCookies(req)).filter(([k])=>pattern.test(k)));
}
export function summary(j){
 const {quickScalp,firstExit,recoverExit,smartStake,smartStakePct,smartStopPct,stake,stopLoss,dailyLossLimit,takeProfit,dailyLossPct,maxOpen,riskPct}=j.settings;
 return {risk:{quickScalp,firstExit,recoverExit,smartStake,smartStakePct,smartStopPct,stake,stopLoss,dailyLossLimit,takeProfit,dailyLossPct,maxOpen,riskPct},environment:j.environment,run:j.run,state:j.state,mode:j.mode,updatedAt:j.at,expires:j.expires,account:j.account,info:j.info||{},retry:j.failures};
}
export async function control(req,res){
 res.setHeader('Cache-Control','private, no-store');
 if(started)res.setHeader('X-Nexus-Instance',instance);
 const reply=(code,v)=>{res.writeHead(code,{'Content-Type':'application/json'});res.end(JSON.stringify(v));};
 try{
  if(!started)throw fail(503,'Server service is offline');
  const who=await liveAccount(req);
  if(!who?.rec.admin||who.rec.demo)throw fail(403,'Unlock with your Nexus admin PIN.');
  const owner=who.a.id;
  if(req.method==='POST'){
   if(req.headers['x-nexus']!=='1')throw fail(403,'Missing Nexus header');
   let raw='';for await(const chunk of req){raw+=chunk;if(raw.length>32000)throw fail(413,'Settings too large');}
   const {platform:p,action,account,environment,confirmation,settings,run}=JSON.parse(raw);
   if(!platforms.includes(p)||!['start','pause','resume','stop'].includes(action))throw fail(400,'Invalid command');
   const j=jobs.get(p);
   if(j&&j.owner!==owner&&active(j))throw fail(409,'Another controller is active');
   if(action==='start'){
    const issue=validateStart(p,environment,account,confirmation,settings);
    if(issue)throw fail(400,issue);
    if(active(j)||j?.worker)throw fail(409,'Already started or still stopping');
    if(typeof account!=='string'||!/^[-\w]{1,64}$/.test(account))throw fail(400,'Select a demo account');
    const jar=selectSession(req,p,account,environment);
    const next={platform:p,environment,owner,gen:who.a.gen,account,jar,mode:'start',settings:settings||{},expires:who.rec.expiresAt||Number.MAX_SAFE_INTEGER,run:randomUUID(),failures:0};
    save(next);jobs.set(p,next);launch(next);
   }else{
    if(!active(j))throw fail(409,'No active worker');
    if(run!==j.run)throw fail(409,'The session has changed. Refresh before controlling it.');
    if(action==='resume'&&confirmation!==j.environment+' '+j.account)throw fail(403,'Confirm the selected account again');
    if(action==='stop')finish(j,'Stopped');
    else{
     j.mode=action==='pause'?'pause':'start';
     save(j);j.worker?.postMessage({mode:j.mode});j.state='Updating';
    }
   }
  }else if(req.method!=='GET') throw fail(405,'Invalid method');
  const result={instance};
  for(const p of platforms){
   const j=jobs.get(p);
   result[p]=j?.owner===owner?summary(j):{mode:'stop',state:'Stopped'};
  }
  reply(200,result);
 }catch(e){reply(e.status||500,{error:e.status?e.message:'Unable to update Server. Check disk and server configuration.'});}
}
