// CSV export helpers — pure.
export const TRADE_COLUMNS = [
  'id', 'session_id', 'account_type', 'currency', 'placed_at', 'settled_at', 'symbol', 'contract_type', 'family',
  'barrier', 'duration_ticks', 'growth_rate', 'take_profit', 'stake', 'payout', 'profit', 'status', 'source', 'recovery_step', 'mode',
  'role', 'origin', 'strategy', 'strategy_reason', 'ai_mode', 'ai_brain', 'ai_verdict', 'ai_confidence', 'ai_reason', 'window_id', 'quality', 'est_win_pct', 'breakeven_pct', 'est_edge_pct', 'ev_cons_pct', 'payout_profit_pct',
  'proof_status', 'proof_level', 'state_at_entry', 'proof_n', 'proof_win_pct', 'proof_lb_pct', 'lift_pts', 'sample_n',
  'session_pl_after', 'balance_after', 'contract_id', 'transaction_id', 'entry_spot', 'exit_spot', 'quote_to_buy_ms',
  'settlement_source', 'device', 'nexus_version', 'settings_hash', 'settings',
];

// What a user PIN's CSV contains: their trades and results, none of Nexus's internal scoring.
export const USER_COLUMNS = ['placed_at', 'settled_at', 'account_type', 'currency', 'symbol', 'contract_type', 'barrier', 'duration_ticks', 'growth_rate', 'take_profit',
  'stake', 'payout', 'profit', 'status', 'origin', 'session_pl_after', 'balance_after', 'contract_id', 'entry_spot', 'exit_spot'];
const USER_ORIGIN = { nexus: 'Nexus', jev: 'AI 1', groq: 'AI 2', 'jev+groq': 'AI 1 + AI 2', 'nexus+jev': 'Nexus + AI 1', 'nexus+groq': 'Nexus + AI 2', 'nexus+jev+groq': 'Nexus + AI 1 + AI 2', 'nexus+turbo': 'Nexus + AI', turbo: 'AI' };
export const forUser = (t) => ({ ...t, origin: USER_ORIGIN[t.origin] || 'Nexus' });

export function csvEscape(v) {
  if (v === null || v === undefined) return '';
  const s = typeof v === 'object' ? JSON.stringify(v) : String(v);
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function toCSV(rows, columns = TRADE_COLUMNS) {
  const lines = [columns.join(',')];
  for (const r of rows) lines.push(columns.map((c) => csvEscape(r[c])).join(','));
  return lines.join('\n');
}
