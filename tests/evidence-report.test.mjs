import assert from 'node:assert/strict';
import {test} from 'node:test';
import {evidenceRow, evidenceStatus, SHADOW_COLUMNS} from '../js/evidence-report.js';
test('estimated payout does not appear verified even when statistical proof says proven',()=>{
 const row=evidenceRow({key:'X',symbol:'R_50',label:'Even',family:'Even/Odd',status:'PROVEN',proven:true,provisional:true,payoutOk:true,n:300,histN:250,liveN:50,winRate:.7,profitPct:90},'market');
 assert.equal(row.status,'AWAITING_QUOTE');
 assert.equal(row.proof_status,'PROVEN');
 assert.equal(row.proof_gate_passed,'no');
 assert.equal(row.historical_trades,250);
 assert.equal(row.live_trades,50);
 assert.deepEqual(Object.keys(row),SHADOW_COLUMNS);
});
test('unknown numbers remain blank; low payout is distinguished',()=>{
 const row=evidenceRow({status:'NO_DATA',n:0,breakeven:NaN},'type');
 assert.equal(row.breakeven_pct,'');
 assert.equal(row.win_pct,'');
 assert.equal(row.net_per_dollar,'');
 assert.equal(evidenceStatus({payoutOk:false,status:'PROVEN'}),'LOW PAYOUT');
});
