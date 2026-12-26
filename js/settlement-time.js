// A contract's scheduled expiry is not its realized settlement time.
const SKEW = 120000;
export function validSettlement(value, placed, now = Date.now()) {
  if (value == null || value === '') return false;
  const time = typeof value === 'number' ? value : Date.parse(value);
  const start = Date.parse(placed);
  return Number.isFinite(time) && time > 0 && time <= now + SKEW &&
    (!Number.isFinite(start) || time >= start - SKEW);
}
export function brokerSettlement(poc, trade, now = Date.now()) {
  for (const field of ['sell_time', 'exit_spot_time', 'date_settlement']) {
    const n = Number(poc?.[field]);
    if (!Number.isFinite(n) || n <= 0) continue;
    const ms = n < 1e12 ? n * 1000 : n;
    if (validSettlement(ms, trade.placed_at, now)) return { at: new Date(ms).toISOString(), source: field };
  }
  return null;
}
export const needsSettlementReview = (t, now = Date.now()) => t.status !== 'open' &&
  (!validSettlement(t.settled_at, t.placed_at, now) || t.settlement_source === 'observed');
