import {runtime,engines} from '../ops/runtime/env.mjs';
import fs from 'node:fs';
import os from 'node:os';
const root=fs.mkdtempSync(os.tmpdir()+'/nx-');
const d={platform:process.argv[2],root,port:3000,account:'test',settings:{}};
try{
 runtime(d);
 globalThis.fetch=async()=>{throw Error('offline fixture')};
 const {engine,scanner,ledger}=await engines(d);
 await ledger?.load();await scanner?.load();
 console.log(engine.constructor.name,'ready');
}finally{fs.rmSync(root,{recursive:true,force:true});}
process.exit(0);
