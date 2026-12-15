// Strategy proof gate (v2.10) — pure, unit tested.
// Before v2.10 a strategy signal traded real stake UNLESS its shadow record was already losing ("innocent until
// proven guilty"). On fair ticks most signals are noise, so that leaked money every session. Now a strategy setup
// trades only once its own shadow record (history replay + fresh live shadows) is PROVEN at the same strict,
// multiple-testing-corrected bar as Nexus's other setups. Until then it keeps shadow-trading for free.
export function strategyGate({ rec, evCons, edgePct = 0.5, requireProof = true }) {
  if (!rec) return { trade: false, state: 'PROVING', why: 'no_record' };
  const be = rec.breakeven;
  const benched = rec.n >= 30 && rec.netPerStake < 0 && rec.winRate < be;
  if (benched || rec.status === 'REJECTED') return { trade: false, state: 'BENCHED', why: 'losing_record' };
  if (requireProof && !rec.proven) return { trade: false, state: 'PROVING', why: rec.n < 60 ? 'needs_shadow_trades' : 'not_proven' };
  // Expected value is judged on the PROVEN record's lower bound, not the walk-forward guess.
  const evProof = requireProof ? rec.lb / be - 1 : evCons;
  if (Math.min(evCons, evProof) * 100 < edgePct) return { trade: false, state: 'WATCH', why: 'edge_below_min' };
  return { trade: true, state: 'SIGNAL', why: 'proven' };
}
