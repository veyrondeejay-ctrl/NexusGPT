export const DERIV_DAY_LIMITS = Object.freeze({ target: 2, loss: 2, maxTrades: 12 });
const HOUR = 3600e3, DAY = 24 * HOUR;
export const nairobiDayStart = (now = Date.now()) => Math.floor((now + 3 * HOUR) / DAY) * DAY - 3 * HOUR;

export function derivDay(trades, now = Date.now(), limits = DERIV_DAY_LIMITS) {
  const start = nairobiDayStart(now);
  let pl = 0, placed = 0, settled = 0, open = 0;
  for (const trade of trades) {
    const at = Date.parse(trade.placed_at || '');
    if (!Number.isFinite(at) || at < start || at > now + 60000) continue;
    placed++;
    if (trade.status === 'open' || trade.status === 'pending') { open++; continue; }
    if (['won', 'lost', 'even'].includes(trade.status)) {
      const settledAt = Date.parse(trade.settled_at || '');
      if (Number.isFinite(settledAt) && settledAt >= start && settledAt <= now + 60000) {
        pl += Number(trade.profit) || 0;
        settled++;
      }
    }
  }
  pl = Math.round(pl * 100) / 100;
  const reason = pl >= limits.target ? 'daily_target' : pl <= -limits.loss ? 'daily_loss' : placed >= limits.maxTrades ? 'daily_trades' : null;
  return { dayStart: start, pl, placed, settled, open, target: limits.target, loss: limits.loss, maxTrades: limits.maxTrades, stoppedForDay: !!reason, reason };
}
