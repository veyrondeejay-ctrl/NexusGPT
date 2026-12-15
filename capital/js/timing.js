// Nexus CFDs v2.5 — WHEN to trade. Pure functions, unit tested.
// Three things that turn a good setup into a losing trade on Capital.com and that the setup itself can't see:
//  1) High-impact news (CPI, NFP, FOMC, central banks): spreads widen and stops slip — no new entries around them.
//  2) The daily rollover (Capital.com charges overnight funding around 21:00–22:00 UTC): spreads are widest, and a DAY
//     trade held through it pays a night's funding for nothing.
//  3) The weekend gap: a non-crypto position can't be managed from Friday close to Sunday open.

// Which calendar currencies move each market (Forex Factory country codes).
const IDX = { US500: ['USD'], US100: ['USD'], US30: ['USD'], US2000: ['USD'], DE40: ['EUR'], EU50: ['EUR'], FR40: ['EUR'], UK100: ['GBP'], J225: ['JPY'], HK50: ['CNY'], AU200: ['AUD'] };
const CMD = { GOLD: ['USD'], SILVER: ['USD'], OIL_CRUDE: ['USD'], OIL_BRENT: ['USD'], NATURALGAS: ['USD'], COPPER: ['USD', 'CNY'] };
export function currenciesFor(epic) {
  if (IDX[epic]) return IDX[epic];
  if (CMD[epic]) return CMD[epic];
  if (/^(BTC|ETH|SOL|XRP|LTC|ADA|DOGE)USD$/.test(epic)) return ['USD']; // crypto reacts to US data too
  const m = String(epic).match(/^([A-Z]{3})([A-Z]{3})$/);
  return m ? [m[1], m[2]] : [];
}
export const isCrypto = (epic, assetClass) => assetClass === 'CRYPTO' || /^(BTC|ETH|SOL|XRP|LTC|ADA|DOGE)USD$/.test(epic);
const isFx = (epic, assetClass) => assetClass === 'FOREX' || assetClass === 'CURRENCIES' || /^[A-Z]{6}$/.test(epic) && !isCrypto(epic, assetClass) && !IDX[epic];

// Normalise a Forex Factory weekly feed row → { t (ms), cur, impact, title }.
export function normaliseEvents(rows) {
  return (Array.isArray(rows) ? rows : []).map((r) => ({ t: Date.parse(r.date), cur: String(r.country || r.currency || '').toUpperCase(), impact: String(r.impact || ''), title: String(r.title || '') }))
    .filter((e) => Number.isFinite(e.t) && e.cur && /high/i.test(e.impact));
}

// Is a high-impact event for this market inside [t - before, t + after]?
export function newsBlock(epic, events, now = Date.now(), { beforeMin = 30, afterMin = 30 } = {}) {
  const curs = currenciesFor(epic);
  if (!curs.length || !events?.length) return { ok: true };
  for (const e of events) {
    if (!curs.includes(e.cur)) continue;
    if (now >= e.t - beforeMin * 60e3 && now <= e.t + afterMin * 60e3) {
      const mins = Math.round((e.t - now) / 60e3);
      return { ok: false, reason: 'HIGH_IMPACT_NEWS', event: e, detail: `${e.cur} ${e.title} ${mins >= 0 ? `in ${mins} min` : `${-mins} min ago`}` };
    }
  }
  return { ok: true };
}
// The next high-impact event for this market within `withinMin` (for open-position protection).
export function nextEvent(epic, events, now = Date.now(), withinMin = 30) {
  const curs = currenciesFor(epic);
  return (events || []).filter((e) => curs.includes(e.cur) && e.t >= now && e.t - now <= withinMin * 60e3).sort((a, b) => a.t - b.t)[0] || null;
}

// Market-hours rules for NEW entries (UTC). Returns { ok, reason, detail }.
export function entryWindow(epic, assetClass, mode, now = Date.now(), o = {}) {
  const opt = { rollFrom: 20 * 60 + 45, rollTo: 22 * 60 + 15, fridayCut: 19, fxFrom: 6, fxTo: 20, ...o };
  const d = new Date(now), dow = d.getUTCDay(), min = d.getUTCHours() * 60 + d.getUTCMinutes();
  const crypto = isCrypto(epic, assetClass);
  if (!crypto && min >= opt.rollFrom && min <= opt.rollTo) return { ok: false, reason: 'ROLLOVER_SPREADS', detail: 'daily rollover (20:45–22:15 UTC): widest spreads' };
  if (!crypto && (dow === 6 || (dow === 5 && d.getUTCHours() >= opt.fridayCut) || (dow === 0 && d.getUTCHours() < 23))) return { ok: false, reason: 'WEEKEND_GAP_RISK', detail: 'no new non-crypto trades from Friday 19:00 UTC to the Sunday open' };
  if (mode !== 'SWING' && isFx(epic, assetClass) && (d.getUTCHours() < opt.fxFrom || d.getUTCHours() >= opt.fxTo)) return { ok: false, reason: 'THIN_SESSION', detail: 'FX day trades only in the London / New York hours (06–20 UTC)' };
  return { ok: true };
}

// Should an open DAY / SCALP trade be closed now, so it doesn't pay overnight funding or sit through the weekend?
export function sessionExit(plan, assetClass, now = Date.now(), { closeAt = 20 * 60 + 40 } = {}) {
  if (!plan || plan.mode === 'SWING' || isCrypto(plan.epic, assetClass)) return null;
  const d = new Date(now), min = d.getUTCHours() * 60 + d.getUTCMinutes();
  if (min >= closeAt && min < 22 * 60 + 15) return 'BEFORE_ROLLOVER';
  if (d.getUTCDay() === 5 && d.getUTCHours() >= 20) return 'BEFORE_WEEKEND';
  return null;
}

// Overnight funding cost of a SWING trade in R (a fraction of the trade's risk), for `nights` nights.
// rate: the daily overnight fee in % of position value (Capital.com quotes e.g. −0.0188 for longs); negative = you pay.
export function fundingR({ rate, price, risk, nights = 3 }) {
  if (!(Number.isFinite(rate) && price > 0 && risk > 0)) return 0;
  const perNight = (Math.min(0, rate) / 100) * price; // only costs count; a credit is a bonus, not relied on
  return perNight < 0 ? (-perNight * nights) / risk : 0;
}
