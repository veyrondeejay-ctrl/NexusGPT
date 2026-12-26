// Reporting only: retain the raw statistical result, but don't label estimated quotes as verified.
const finite = (v) => typeof v === 'number' && Number.isFinite(v);
const fixed = (v, places = 2) => finite(v) ? v.toFixed(places) : '';
const pct = v => finite(v) ? fixed(v * 100) : '';
export const evidenceStatus = r => r.provisional ? 'AWAITING QUOTE' : r.payoutOk === false ? 'LOW PAYOUT' : (r.status || 'NO DATA').replace(/_/g, ' ');
export const SHADOW_COLUMNS = ['level','market','setup','family','status','pays_pct','shadow_trades','win_pct','cautious_win_pct','recent_half_win_pct','breakeven_pct','net_per_dollar','setup_key','proof_status','payout_source','historical_trades','historical_win_pct','live_trades','live_win_pct','confirmation_stage','proof_gate_passed','quoted_at','quote_age_seconds','snapshot_source'];
export function evidenceRow(r, level, now=Date.now()) {
  const at=Number.isFinite(r.quotedAt)&&r.quotedAt>0&&r.quotedAt<=now?r.quotedAt:null;
  return {
    level, market: level === 'type' ? 'ALL' : r.symbol, setup: r.label, family: r.family || '',
    status: evidenceStatus(r).replace(/ /g,'_'), pays_pct: fixed(r.profitPct,1), shadow_trades: r.n,
    win_pct: r.n ? pct(r.winRate) : '', cautious_win_pct: r.n ? pct(r.lb) : '',
    recent_half_win_pct: pct(r.recentWinRate), breakeven_pct: pct(r.breakeven), net_per_dollar: r.n ? fixed(r.netPerStake,4) : '',
    setup_key: r.key, proof_status: r.status, payout_source: r.payoutSource || (r.provisional ? 'estimated' : 'unspecified'),
    historical_trades: r.histN ?? '', historical_win_pct: pct(r.histWin),
    live_trades: r.liveN ?? '', live_win_pct: pct(r.liveWin ?? (r.histN === 0 ? r.winRate : NaN)),
    confirmation_stage: r.stage || '', proof_gate_passed: r.provisional || r.payoutOk === false ? 'no' : (r.provenAny ?? r.proven) ? 'yes' : 'no',
    quoted_at:at?new Date(at).toISOString():'',quote_age_seconds:at?Math.floor((now-at)/1000):'',snapshot_source:'browser'
  };
}
