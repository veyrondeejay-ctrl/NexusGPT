// Preserve VPS-specific middleware, storage and binding configuration.
const fs=require('node:fs'),file='tools/devserver.mjs';
let s=fs.readFileSync(file,'utf8');
const target=/\bhttp\.createServer\(\s*async\s*\(\s*req\s*,\s*res\s*\)\s*=>/g;
if((s.match(target)||[]).length!==1)throw Error('Unexpected VPS server layout. Nothing installed.');
s="import {nexusHttp} from '../ops/runtime/http.mjs';\n"+s.replace(target,'nexusHttp(async (req, res) =>');
s=s.replace('fs.createReadStream(file).pipe(res);',"const stream=fs.createReadStream(file); stream.on('error',()=>res.destroy()); res.once('close',()=>stream.destroy()); stream.pipe(res);");
fs.writeFileSync(file,s);
