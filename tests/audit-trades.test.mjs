import {test} from 'node:test';
import assert from 'node:assert/strict';
import {parseCSV,audit} from '../tools/audit-trades.mjs';
test('audit separates accounts/currency, ignores unclosed and duplicate trades, handles quoted text',()=>{
 const csv='contract_id,account_type,currency,origin,stake,profit,status,est_win_pct,breakeven_pct,proof_status\r\n1,demo,USD,"AI, test",1,-1,lost,40,60,PROVING\r\n1,demo,USD,"AI, test",1,-1,lost,40,60,PROVING\r\n2,demo,USD,"AI, test",1,.8,won,,,\r\n1,real,USD,"AI, test",1,.8,won,70,60,PROVEN\r\n3,demo,USD,"AI, test",1,,open,,,';
 const r=audit(parseCSV(csv));
 assert.equal(r.duplicates,1);assert.equal(r.skipped,1);assert.equal(r.groups.length,2);
 assert.equal(r.groups[0].net,-.2);assert.equal(r.groups[0].estimatedBelowBreakeven,1);assert.equal(r.groups[0].estimateKnown,1);assert.equal(r.groups[1].provenRecorded,1);
});
