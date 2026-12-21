import http from 'node:http';
import {boot,control,reserved,workerRequest} from './control.mjs';
import {liveAccount} from '../../server/_lib/account.js';
import {readFile} from 'node:fs/promises';
import {Readable} from 'node:stream';

export function nexusHttp(handler){
 const server=http.createServer((req,res)=>{
  serve(req,res,handler).catch(err=>{
   if(req.aborted||res.destroyed||res.writableEnded)return;
   if(res.headersSent)return res.destroy();
   res.statusCode=err instanceof SyntaxError||err instanceof URIError||err.code==='ERR_INVALID_URL'?400:500;
   res.end(JSON.stringify({error:res.statusCode===400?'Invalid request':'Request failed'}));
  });
 });
 server.once('listening',()=>{if(process.env.NEXUS_VPS==='1')boot()});
 return server;
}
async function serve(req,res,handler){
 const url=new URL(req.url,'http://localhost');
 const path=decodeURIComponent(url.pathname).replace(/^\/api\/vps-page(?=\/|$)/,'/vps');
 if(path.split('/').some(p=>p.startsWith('.'))||path.includes('\\')||/^\/(server|ops|tools|tests|node_modules|db|drizzle|worker|netlify)(\/|$)/i.test(path)){
  res.statusCode=404;return res.end('Not found');
 }
 if(/^\/+vps(?:\/|$)/i.test(path)){
  res.setHeader('Cache-Control','private, no-store, max-age=0');
  res.setHeader('Vercel-CDN-Cache-Control','no-store');
  res.setHeader('Vary','Cookie');
  const user=await liveAccount(req);
  const file=path==='/vps/control.js'?'control.js':['/vps','/vps/','/vps/index.html'].includes(path)?'index.html':null;
  if(!file||!user?.rec.admin||user.rec.demo||!['GET','HEAD'].includes(req.method)){
   res.statusCode=404;return res.end('Not found');
  }
  const data=await readFile(new URL('../../vps/'+file,import.meta.url));
  res.setHeader('Content-Type',file==='index.html'?'text/html; charset=utf-8':'text/javascript; charset=utf-8');
  return res.end(req.method==='HEAD'?undefined:data);
 }
 if(req.headers['x-nexus-worker']&&!await workerRequest(path,req)){res.statusCode=403;return res.end('{"error":"Worker inactive"}');}
 if(path==='/api/vps')return control(req,res);
 if(path.startsWith('/api/')&&req.headers['content-type']?.includes('json')){
  const buffers=[];let size=0;
  for await(const b of req){
   size+=Buffer.byteLength(b);
   if(size>4194304){res.statusCode=413;return res.end('Request too large');}
   buffers.push(Buffer.from(b));
  }
  const raw=Buffer.concat(buffers).toString('utf8');
  const body=raw?JSON.parse(raw):{};
  if(path==='/api/sync/lease'&&body&&reserved(body,req)){
   res.setHeader('Content-Type','application/json');return res.end(JSON.stringify({controller:false,ok:true}));
  }
  const replay=Readable.from([raw]);
  req[Symbol.asyncIterator]=replay[Symbol.asyncIterator].bind(replay);
 }
 return handler(req,res);
}
