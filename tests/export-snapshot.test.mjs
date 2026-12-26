import {test} from 'node:test';
import assert from 'node:assert/strict';
import {latestForExport} from '../js/export-snapshot.js';
test('fresh trades are preferred over cached trades',async()=>{
 assert.deepEqual(await latestForExport(async()=>[1,2],()=>[1]),{rows:[1,2],fresh:true});
});
test('slow server returns saved trades within the export budget',async()=>{
 let finish;
 const pending=new Promise(r=>finish=r);
 const out=await latestForExport(()=>pending,()=>[1],20);
 assert.deepEqual(out,{rows:[1],fresh:false});finish([1,2]);
});
test('failed sync does not prevent an export of the latest local rows',async()=>{
 assert.deepEqual(await latestForExport(async()=>{throw Error('offline')},()=>[1,2,3]),{rows:[1,2,3],fresh:false});
});
