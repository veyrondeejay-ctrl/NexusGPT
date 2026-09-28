// Site stats for the admin: visits to the home page (total and unique per day) and who is active right now.
// Each browser sends a random visitor id; only a hash of it is kept. Stored in the same Netlify Blobs store.
import crypto from 'node:crypto';
import { prefsStore } from './store.js';

const DAY = 864e5, ACTIVE_MS = 5 * 60e3;
const dayKey = (t) => `stats-day-${new Date(t).toISOString().slice(0, 10)}`;
const hid = (vid) => crypto.createHash('sha256').update(`nexus-vid|${vid}`).digest('hex').slice(0, 16);
const recent = new Map(); // vid → last ping (per instance), so a busy page can't hammer the store

// kind: 'visit' (home page opened), 'ping' (a Nexus page is open) or 'seen' (just unlocked). who: the PIN's name when unlocked.
export async function hit({ vid, kind, page, who = null, demo = false }) {
  if (!/^[a-z0-9-]{8,64}$/i.test(String(vid || ''))) return;
  const t = Date.now(), id = hid(vid);
  if (kind === 'ping' && t - (recent.get(id) || 0) < 45e3) return;
  recent.set(id, t);
  const store = await prefsStore();
  const pres = (await store.get('stats-presence')) || {};
  pres[id] = { t, who: who ? String(who).slice(0, 40) : null, demo: !!demo, page: String(page || '').slice(0, 20) };
  for (const k of Object.keys(pres)) if (t - pres[k].t > DAY) delete pres[k];
  await store.set('stats-presence', pres);
  if (kind === 'visit') {
    const k = dayKey(t), d = (await store.get(k)) || { v: 0, u: [] };
    d.v += 1; if (!d.u.includes(id) && d.u.length < 50000) d.u.push(id);
    await store.set(k, d);
    const tot = (await store.get('stats-total')) || { v: 0, since: t };
    tot.v += 1; await store.set('stats-total', tot);
  }
}

// Each time someone opens the demo (PIN 1234): total visits, different people, and per day.
export async function recordDemo(vid) {
  const store = await prefsStore(), t = Date.now(), id = hid(/^[a-z0-9-]{8,64}$/i.test(String(vid || '')) ? vid : `anon-${t}`);
  const d = (await store.get('stats-demo')) || { v: 0, u: [], days: {}, since: t };
  d.v += 1; if (!d.u.includes(id) && d.u.length < 50000) d.u.push(id);
  const k = new Date(t).toISOString().slice(0, 10); d.days[k] = (d.days[k] || 0) + 1;
  for (const key of Object.keys(d.days)) if (t - Date.parse(key) > 60 * DAY) delete d.days[key];
  d.last = t; await store.set('stats-demo', d);
}

export async function summary() {
  const store = await prefsStore(), t = Date.now();
  const pres = Object.values((await store.get('stats-presence')) || {});
  const now = pres.filter((p) => t - p.t < ACTIVE_MS);
  const days = [];
  for (let i = 6; i >= 0; i--) { const k = dayKey(t - i * DAY), d = (await store.get(k)) || { v: 0, u: [] }; days.push({ date: k.slice(10), visits: d.v, unique: d.u.length }); }
  const tot = (await store.get('stats-total')) || { v: 0, since: null };
  const dm = (await store.get('stats-demo')) || { v: 0, u: [], days: {} };
  const today = new Date(t).toISOString().slice(0, 10);
  return {
    demo: { visits: dm.v, people: dm.u.length, today: dm.days[today] || 0, since: dm.since || null },
    activeNow: now.length, signedInNow: now.filter((p) => p.who && !p.demo).length, demoNow: now.filter((p) => p.demo).length,
    activeToday: pres.filter((p) => t - p.t < DAY).length,
    namesNow: [...new Set(now.filter((p) => p.who && !p.demo).map((p) => p.who))].slice(0, 30),
    visitsToday: days[6].visits, uniqueToday: days[6].unique, visits7d: days.reduce((a, d) => a + d.visits, 0), days,
    visitsAll: tot.v, since: tot.since,
  };
}
