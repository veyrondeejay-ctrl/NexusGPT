// Forward evidence is required before a historical rule may place an automatic Deriv trade.
// A fresh broker quote is required; a provisional payout can only be shadow-traded.
export function strategyGate({ agree, payoutOk, provisional, proof, ratio, conservativeRate, minEdgePct }) {
  const be = Number.isFinite(ratio) && ratio > 1 ? 1 / ratio : 1;
  const benched = proof.n >= 30 && proof.netPerStake < 0 && proof.winRate < be;
  const probability = Math.min(conservativeRate, proof.proven ? proof.lb : conservativeRate);
  const ev = probability * ratio - 1;
  const state = !agree ? 'IDLE' : !payoutOk ? 'LOW_PAY' : benched ? 'BENCHED'
    : provisional || !proof.proven || ev * 100 < minEdgePct ? 'WATCH' : 'SIGNAL';
  return { state, probability, ev, benched, forwardProven: !provisional && !!proof.proven };
}
