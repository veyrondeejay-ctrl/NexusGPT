// Position Manager 2.0: protects open profit with a ladder instead of waiting for SL/TP.
// Returns one action or null. Stops only ever move in the trade's favour.
export function manage(pos, plan, market, feat, s, now = Date.now()) {
  const d = plan.dir;
  const px = d > 0 ? market.bid : market.ask; // price we could exit at
  const R = ((px - plan.entry) * d) / plan.risk;
  const cur = pos.stopLevel ?? plan.stop;
  const better = (lvl) => (lvl - cur) * d > plan.risk * 0.05; // meaningful improvement only
  const spread = Math.abs(market.ask - market.bid);

  // Hard exits first.
  if (s.maxHoldH && now - plan.openedAt > s.maxHoldH * 3600e3) return { type: 'CLOSE', reason: 'TIME_EXIT', R };
  if (feat && R >= (s.exhaustAtR ?? 1.5) && feat.hist * d < 0 && (feat.close - feat.ema20) * d < 0) return { type: 'CLOSE', reason: 'MOMENTUM_EXHAUSTION', R };
  if (plan.opposingPrime) return { type: 'CLOSE', reason: 'VALIDATED_OPPOSITE_SHOT', R };

  // Profit-lock ladder.
  let target = null, reason = null;
  if (R >= s.beAtR) { target = plan.entry + d * spread; reason = 'BREAK_EVEN'; }
  if (R >= s.lockAtR) { target = plan.entry + d * plan.risk * s.lockR; reason = 'LOCK_PROFIT'; }
  if (R >= s.trailAtR && feat?.atr) {
    const trail = px - d * s.trailATR * feat.atr;
    if (target == null || (trail - target) * d > 0) { target = trail; reason = 'ATR_TRAIL'; }
  }
  if (target != null && better(target)) return { type: 'MOVE_STOP', level: target, reason, R };
  return null;
}

// MFE / MAE in R, updated on every poll.
export function excursion(plan, market) {
  const px = plan.dir > 0 ? market.bid : market.ask;
  const R = ((px - plan.entry) * plan.dir) / plan.risk;
  plan.mfeR = Math.max(plan.mfeR ?? R, R);
  plan.maeR = Math.min(plan.maeR ?? R, R);
  return R;
}
