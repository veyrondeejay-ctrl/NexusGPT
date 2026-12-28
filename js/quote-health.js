// Observational quote checks. A stale/invalid quote is never promoted as verified.
export function parseQuote(p) {
  const payout = Number(p?.payout), ask = Number(p?.ask_price);
  if (!Number.isFinite(payout) || !Number.isFinite(ask) || payout <= 0 || ask <= 0) throw Error('Invalid proposal price');
  return { payout, ask, ratio: payout / ask };
}
export function choosePooled(specs, symbols, supports, prices, failures, now, ttl, cursor = 0) {
  for (let i = 0; i < specs.length; i++) {
    const index = (cursor + i) % specs.length, spec = specs[index];
    if (spec.family === 'accu' || now - (prices.get(spec.key)?.at ?? -Infinity) < ttl || (failures.get('*|' + spec.key) || 0) > now) continue;
    const candidates = symbols.filter(s => supports(s, spec.type, spec) && (failures.get(s + '|' + spec.key) || 0) <= now);
    if (candidates.length) return {symbol:candidates[index % candidates.length],spec,pooled:true,next:(index+1)%specs.length};
  }
  return null;
}
export function quoteCoverage(rows) {
  const totals = {total:rows.length, estimated:0, market:0, pooled:0, other:0, ready:0};
  for (const r of rows) {
    if (r.provisional) totals.estimated++;
    else if (r.payoutSource === 'market_quote') totals.market++;
    else if (r.payoutSource === 'pooled_quote') totals.pooled++;
    else totals.other++;
    if (!r.provisional && r.payoutOk && (r.provenAny ?? r.proven)) totals.ready++;
  }
  return totals;
}
