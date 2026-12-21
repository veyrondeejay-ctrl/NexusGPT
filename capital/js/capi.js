// Capital.com client: every call goes through Nexus's server (credentials never reach the page),
// paced below Capital's 10 requests/second with priorities (execution & exits first).
import { log } from '/js/log.js';

export class CapApi {
  constructor(rate = 5) {
    this.rate = rate; this.q = []; this.stamps = []; this.timer = null;
    this.stats = { calls: 0, errors: 0, lastError: null, inflight: 0, lastLatency: null, lastLatencyAt: null, failedAt: [] };
  }
  call(method, path, body, prio = 5) {
    return new Promise((resolve, reject) => {
      this.q.push({ method, path, body, prio, resolve, reject, t: Date.now() });
      this.q.sort((a, b) => a.prio - b.prio || a.t - b.t);
      this._pump();
    });
  }
  get = (path, prio) => this.call('GET', path, null, prio);
  _pump() {
    if (this.timer) return;
    const run = () => {
      this.timer = null;
      const now = Date.now();
      this.stamps = this.stamps.filter((s) => now - s < 1000);
      while (this.q.length && this.stamps.length < this.rate) {
        const job = this.q.shift();
        this.stamps.push(Date.now());
        this._send(job);
      }
      if (this.q.length) this.timer = setTimeout(run, 120);
    };
    run();
  }
  async _send({ method, path, body, resolve, reject }) {
    this.stats.calls++; this.stats.inflight++;
    const startedAt = performance.now();
    try {
      let json, status;
      // A dropped connection ("Failed to fetch") is worth one retry for reads; never retry an
      // order/close, which could be executed twice.
      const attempts = method === 'GET' ? 2 : 1;
      for (let i = 0; ; i++) {
        try {
          if (window.__capApi) ({ status, json } = await window.__capApi(method, path, body));
          else {
            const r = await fetch('/api/capital/proxy', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json', 'X-Nexus': '1' }, body: JSON.stringify({ method, path, body }), signal: AbortSignal.timeout(20000) });
            status = r.status;
            json = await r.json().catch(() => null);
            if (!json || typeof json !== 'object') {
              if (r.ok) throw new TypeError('Invalid Capital proxy response');
              json = {};
            }
          }
          if (method === 'GET' && i === 0 && [502, 503, 504].includes(status)) {
            await new Promise((r) => setTimeout(r, 500 + Math.random() * 500));
            continue;
          }
          break;
        } catch (e) {
          const network = e.name === 'TypeError' || e.name === 'TimeoutError' || e.name === 'AbortError';
          if (i + 1 >= attempts || !network) throw e;
          await new Promise((r) => setTimeout(r, 400));
        }
      }
      if (status >= 400) throw Object.assign(new Error(json.errorCode || json.error || `HTTP ${status}`), { status, code: json.errorCode || json.code });
      this.stats.lastLatency = Math.round(performance.now() - startedAt); this.stats.lastLatencyAt = Date.now();
      resolve(json);
    } catch (e) {
      this.stats.failedAt.push(Date.now()); this.stats.failedAt = this.stats.failedAt.filter((t) => Date.now() - t < 300000);
      this.stats.errors++; this.stats.lastLatency = Math.round(performance.now() - startedAt); this.stats.lastLatencyAt = Date.now(); this.stats.lastError = `${method} ${path.split('?')[0]}: ${e.message}`;
      if (e.status !== 404) log.warn('capital', `API ${method} ${path.split('?')[0]} failed: ${e.message}`);
      reject(e);
    } finally { this.stats.inflight--; }
  }
}

export async function capAuth(path, body) {
  if (window.__capAuth) return window.__capAuth(path, body);
  const r = await fetch(`/api/capital/${path}`, { method: body === undefined ? 'GET' : 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json', 'X-Nexus': '1' }, body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(20000) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(j.error || `Request failed (${r.status})`), { status: r.status });
  return j;
}
