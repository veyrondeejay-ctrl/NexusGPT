// High-impact economic calendar for Nexus CFDs' news filter (public data: the Forex Factory weekly feed).
// GET → { events: [{ date, country, impact, title }], at, source } — cached 30 minutes; served stale if the feed fails.
import { guard } from './_lib/session.js';

const FEED = 'https://nfs.faireconomy.media/ff_calendar_thisweek.json';
let cache = { at: 0, events: [] };

export async function loadCalendar(fetchImpl = globalThis.fetch, now = Date.now()) {
  if (cache.events.length && now - cache.at < 30 * 60e3) return { ...cache, cached: true };
  const ctl = new AbortController(); const tm = setTimeout(() => ctl.abort(), 8000);
  try {
    const r = await fetchImpl(FEED, { signal: ctl.signal, headers: { 'user-agent': 'Nexus/2.10 (+calendar)' } });
    if (!r.ok) throw new Error(`feed ${r.status}`);
    const rows = await r.json();
    const events = (Array.isArray(rows) ? rows : []).filter((e) => /high/i.test(e.impact || '')).map((e) => ({ date: e.date, country: e.country, impact: e.impact, title: e.title }));
    cache = { at: now, events };
    return { ...cache, cached: false };
  } catch (e) {
    if (cache.events.length) return { ...cache, cached: true, stale: true, error: e.message };
    throw e;
  } finally { clearTimeout(tm); }
}

export default async function handler(req, res) {
  if (!guard(req, res, 'GET')) return;
  try {
    const c = await loadCalendar();
    res.setHeader?.('Cache-Control', 'public, max-age=900');
    res.status(200).json({ events: c.events, at: c.at, stale: !!c.stale, source: 'forexfactory' });
  } catch (e) {
    res.status(502).json({ error: `Calendar unavailable: ${e.message}`, code: 'CalendarDown', events: [] });
  }
}
