// Offline ledger audit. No broker login, credentials, API calls or order submission.
// Usage: node tools/audit-trades.mjs /path/to/nexus-trades.csv
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

export function parseCSV(input) {
  const rows=[]; let row=[], field='', quoted=false;
  input=String(input).replace(/^\uFEFF/,'');
  for(let i=0;i<input.length;i++){
    const c=input[i];
    if(quoted){if(c==='"' && input[i+1]==='"'){field+='"';i++;}else if(c==='"')quoted=false;else field+=c;}
    else if(c==='"' && !field)quoted=true;
    else if(c===','){row.push(field);field='';}
    else if(c==='\n'){row.push(field.replace(/\r$/,''));rows.push(row);row=[];field='';}
    else field+=c;
  }
  if(quoted) throw Error('Unterminated quoted CSV field');
  if(row.length||field){row.push(field.replace(/\r$/,''));rows.push(row);}
  const header=rows.shift()||[];
  if(!header.includes('profit') || !header.includes('status')) throw Error('Expected Nexus trade CSV with profit and status columns');
  return rows.filter(r=>r.some(Boolean)).map(r=>{
    if(r.length!==header.length)throw Error('CSV row has unexpected field count');
    return Object.fromEntries(header.map((k,i)=>[k,r[i]]));
  });
}
const num=v=>v==null||String(v).trim()===''?NaN:Number(v);
const round=v=>Number(v.toFixed(4));
export function audit(rows){
  const groups=new Map(), seen=new Set(); let duplicates=0, skipped=0;
  for(const r of rows){
    const id=r.contract_id||r.id;
    const keyId=id?JSON.stringify([r.account_type||'unknown',r.currency||'unknown',id]):null;
    if(!['won','lost','sold','closed','settled'].includes(String(r.status).toLowerCase())||!Number.isFinite(num(r.profit))){skipped++;continue;}
    if(keyId&&seen.has(keyId)){duplicates++;continue;} if(keyId)seen.add(keyId);
    const account=r.account_type||'unknown',currency=r.currency||'unknown',origin=r.origin||'unknown';
    const key=JSON.stringify([account,currency,origin]);
    let g=groups.get(key);
    if(!g){g={account,currency,origin,trades:0,wins:0,losses:0,flat:0,net:0,stake:0,stakeKnown:0,estimatedBelowBreakeven:0,estimateKnown:0,proofRecorded:0,provenRecorded:0};groups.set(key,g);}
    const pl=num(r.profit),stake=num(r.stake),est=num(r.est_win_pct),be=num(r.breakeven_pct);
    g.trades++;g.net+=pl;if(pl>0)g.wins++;else if(pl<0)g.losses++;else g.flat++;
    if(Number.isFinite(stake)&&stake>0){g.stake+=stake;g.stakeKnown++;}
    if(Number.isFinite(est)&&Number.isFinite(be)){g.estimateKnown++;if(est<be)g.estimatedBelowBreakeven++;}
    if(r.proof_status){g.proofRecorded++;if(r.proof_status==='PROVEN')g.provenRecorded++;}
  }
  return {rows:rows.length,duplicates,skipped,groups:[...groups.values()].map(g=>({...g,net:round(g.net),stake:round(g.stake),returnPerStake:g.stakeKnown===g.trades&&g.stake>0?round(g.net/g.stake):null,winRate:round(g.wins/g.trades)})),note:'Observed outcomes only. Demo and real, currencies and origins are kept separate. Unknown values are not zero; no profitability prediction.'};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  if(!process.argv[2]){console.error('Usage: node tools/audit-trades.mjs <ledger.csv>');process.exitCode=1;}
  else console.log(JSON.stringify(audit(parseCSV(readFileSync(process.argv[2],'utf8'))),null,2));
}
