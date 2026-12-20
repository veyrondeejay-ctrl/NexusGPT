// Page side of the shared lessons: queue each closed contract, send them in small batches, and keep the latest
// summary for each trader. If the server can't be reached (or in a simulator), the same rules run on the
// lessons this browser has seen.
import { summarize, STRICT, forAI } from './lessons-core.js';

const LOCAL = 'nexus.lessons.local';
const SIM = new URLSearchParams(location.search).has('sim');
const local = () => { try { return JSON.parse(localStorage.getItem(LOCAL) || '[]'); } catch { return []; } };
const hdr = { 'Content-Type': 'application/json', 'X-Nexus': '1' };

export const lessons = {
  queue: [], sums: {}, at: {}, timer: null,
  record(p, l) {
    const x = { t: Date.now(), p, ...l, w: l.w ? 1 : 0 };
    try { const a = local(); a.push(x); localStorage.setItem(LOCAL, JSON.stringify(a.slice(-400))); } catch { /* */ }
    this.put(p, summarize(local(), p)); // learn from it straight away
    if (SIM) return;
    this.queue.push(x); clearTimeout(this.timer); this.timer = setTimeout(() => this.flush(), this.queue.length >= 20 ? 500 : 15000);
  },
  async flush() {
    if (!this.queue.length) return;
    const batch = this.queue.splice(0, 200);
    try { const r = await fetch('/api/lessons', { method: 'POST', credentials: 'same-origin', headers: hdr, body: JSON.stringify({ lessons: batch }) }); if (!r.ok) throw new Error(r.status); }
    catch { this.queue.unshift(...batch); }
  },
  async summary(p) {
    if (this.sums[p] && Date.now() - (this.at[p] || 0) < 45e3) return this.sums[p];
    if (!SIM) {
      try { const r = await fetch(`/api/lessons?p=${p}`, { credentials: 'same-origin', cache: 'no-store' }); if (r.ok) { this.put(p, await r.json()); return this.sums[p]; } } catch { /* */ }
    }
    this.put(p, summarize(local(), p));
    return this.sums[p];
  },
  // Keeps the latest summary; when the learning mode changes (steady → careful → defensive and back) the page hears
  // about it through a 'nexus:learning' event, so it can show a notification.
  put(p, sum) {
    const before = this.sums[p]?.mode; this.sums[p] = sum; this.at[p] = Date.now();
    if (before && sum?.mode && before !== sum.mode) dispatchEvent(new CustomEvent('nexus:learning', { detail: { platform: p, from: before, mode: sum.mode, why: sum.why } }));
  },
  now(p) { return this.sums[p] || null; },
  strict(p, { platformOnly = false } = {}) {
    const s = this.sums[p];
    const m = platformOnly ? (s?.platformMode || s?.mode || 'normal') : (s?.mode || 'normal');
    return STRICT[m] || STRICT.normal;
  },
  forAI(p) { return forAI(this.sums[p]); },
};
// Leaving the page: send what's queued (keepalive lets it finish after the tab closes).
addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden' && lessons.queue.length) fetch('/api/lessons', { method: 'POST', keepalive: true, credentials: 'same-origin', headers: hdr, body: JSON.stringify({ lessons: lessons.queue.splice(0) }) }).catch(() => {}); });
