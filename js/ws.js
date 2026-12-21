// Deriv WebSocket client: request/response by req_id, subscriptions, rate budgets, keepalive.
import { Emitter } from './util.js';
import { log } from './log.js';
import { TRADE_BUDGET_PER_MIN, OTHER_BUDGET_PER_MIN } from './config.js';

const TRADE_GROUP = new Set(['proposal', 'proposal_open_contract', 'buy', 'sell']);
const BALANCE_GROUP = new Set(['balance', 'statement']);
const PORTFOLIO_GROUP = new Set(['portfolio', 'profit_table']);

// Sliding one-minute window per budget row (Deriv counts related calls together), plus even pacing so a
// burst (stake probe, payout refresh) can't trip the server's per-minute window, plus a backoff after the
// server has actually rejected a call with RateLimit.
export class RateLimiter {
  constructor() {
    this.rows = { trade: { max: TRADE_BUDGET_PER_MIN, ts: [], last: 0 }, balance: { max: 80, ts: [], last: 0 }, portfolio: { max: 25, ts: [], last: 0 }, other: { max: OTHER_BUDGET_PER_MIN, ts: [], last: 0 } };
    this.rejected = 0;
    this.backoff = {}; // row name -> ms timestamp until which this row is paused
  }
  rowFor(type) {
    if (type === 'ping' || type === 'forget' || type === 'forget_all') return null;
    if (TRADE_GROUP.has(type)) return this.rows.trade;
    if (BALANCE_GROUP.has(type)) return this.rows.balance;
    if (PORTFOLIO_GROUP.has(type)) return this.rows.portfolio;
    return this.rows.other;
  }
  rowName(type) {
    if (TRADE_GROUP.has(type)) return 'trade';
    if (BALANCE_GROUP.has(type)) return 'balance';
    if (PORTFOLIO_GROUP.has(type)) return 'portfolio';
    return 'other';
  }
  prune(row, now) { while (row.ts.length && now - row.ts[0] > 60_000) row.ts.shift(); }
  // ms to wait before this call may go out (0 = now)
  wait(type) {
    const row = this.rowFor(type);
    if (!row) return 0;
    const now = Date.now();
    this.prune(row, now);
    let ms = 0;
    if (row.ts.length >= row.max) ms = 60_000 - (now - row.ts[0]) + 5;
    // Pace the row evenly (one call per 60s/max) so bursts stay inside the server window.
    if (row.last) ms = Math.max(ms, 60_000 / row.max - (now - row.last));
    const until = this.backoff[this.rowName(type)] || 0;
    if (until > now) ms = Math.max(ms, until - now);
    return ms;
  }
  take(type) { const row = this.rowFor(type); if (row) { const now = Date.now(); row.ts.push(now); row.last = now; } }
  // The server rejected a call: pause this budget row so we don't keep hammering it.
  penalize(type, ms) { const name = this.rowName(type); const until = Date.now() + ms; this.backoff[name] = Math.max(this.backoff[name] || 0, until); }
  used(name) { const row = this.rows[name]; this.prune(row, Date.now()); return row.ts.length; }
  snapshot() { return Object.fromEntries(Object.entries(this.rows).map(([k, r]) => [k, `${this.used(k)}/${r.max}`])); }
}

function msgTypeOf(req) {
  for (const k of ['proposal_open_contract', 'ticks_history', 'active_symbols', 'contracts_for', 'forget_all', 'proposal', 'buy', 'sell', 'ticks', 'balance', 'portfolio', 'transaction', 'profit_table', 'statement', 'forget', 'ping', 'time']) {
    if (k in req) return k;
  }
  return Object.keys(req)[0];
}

export class DerivSocket extends Emitter {
  constructor(name, url) {
    super();
    this.name = name;
    this.url = url;
    this.ws = null;
    this.reqId = 1;
    this.pending = new Map();
    this.subs = new Map(); // subscription id -> handler
    this.reqSubs = new Map(); // req_id -> handler (until the first message gives us the subscription id)
    this.limiter = new RateLimiter();
    this.state = 'idle';
    this.lastMsgAt = 0;
    this.sent = 0;
    this.received = 0;
    this.pingTimer = null;
    this.latency = null;
  }

  open() {
    return new Promise((resolve, reject) => {
      this.state = 'connecting';
      this.emit('state', this.state);
      const make = window.__nexusTransport || ((u) => new WebSocket(u));
      let ws;
      try { ws = make(this.url); } catch (e) { this.state = 'error'; return reject(e); }
      this.ws = ws;
      const timer = setTimeout(() => { if (this.state === 'connecting') { try { ws.close(); } catch { /* */ } reject(new Error(`${this.name}: connection timed out`)); } }, 15000);
      ws.onopen = () => {
        clearTimeout(timer);
        this.state = 'open';
        this.lastMsgAt = Date.now();
        this.emit('state', this.state);
        this.pingTimer = setInterval(() => this.ping(), 20000);
        log.ok('ws', `${this.name} socket connected`);
        resolve();
      };
      ws.onmessage = (ev) => { if (this.ws === ws && this.isOpen) this._onMessage(ev.data); };
      ws.onerror = () => { log.warn('ws', `${this.name} socket error`); };
      ws.onclose = (ev) => {
        if (this.ws !== ws || this.state === 'closed') return;
        clearTimeout(timer);
        clearInterval(this.pingTimer);
        const was = this.state;
        this.state = 'closed';
        for (const p of this.pending.values()) clearTimeout(p.timer);
        for (const [, p] of this.pending) p.reject(Object.assign(new Error('Connection closed'), { code: 'Disconnected' }));
        this.pending.clear();
        this.subs.clear();
        this.reqSubs.clear();
        this.emit('state', this.state);
        this.emit('close', { code: ev.code, reason: ev.reason, was });
        if (was === 'connecting') reject(new Error(`${this.name}: connection refused (${ev.code})`));
        log.warn('ws', `${this.name} socket closed`, { code: ev.code, reason: ev.reason });
      };
    });
  }

  close() {
    this.state = 'closing';
    clearInterval(this.pingTimer);
    try { this.ws?.close(1000, 'client'); } catch { /* */ }
  }

  get isOpen() { return this.state === 'open'; }

  async ping() {
    if (!this.isOpen) return;
    const ws = this.ws, received = this.received;
    const t0 = performance.now();
    try { await this.send({ ping: 1 }, { timeout: 10000 }); this.latency = Math.round(performance.now() - t0); } catch (err) {
      if (err.code !== 'Timeout' || !this.isOpen || ws !== this.ws || received !== this.received) return;
      // A blackholed link may never finish the close handshake.
      try { ws.close(4000, 'Heartbeat timeout'); } catch {}
      if (this.isOpen && ws === this.ws) ws.onclose({ code: 4000, reason: 'Heartbeat timeout' });
    }
  }

  _onMessage(raw) {
    this.received++;
    this.lastMsgAt = Date.now();
    let msg;
    try { msg = JSON.parse(raw); } catch { return; }
    const subId = msg.subscription?.id;
    if (msg.req_id && this.reqSubs.has(msg.req_id) && subId) {
      this.subs.set(subId, this.reqSubs.get(msg.req_id));
      this.reqSubs.delete(msg.req_id);
    }
    const handler = (subId && this.subs.get(subId)) || (msg.req_id && this.reqSubs.get(msg.req_id));
    if (handler) { try { handler(msg); } catch (e) { log.error('ws', `Handler error: ${e.message}`); } }
    const p0 = msg.req_id && this.pending.get(msg.req_id);
    // Only the reply of the expected type (or an error) completes a request; stream updates that
    // share the req_id (e.g. contract updates after a buy) must not be mistaken for the reply.
    const p = p0 && (msg.error || p0.expect.includes(msg.msg_type)) ? p0 : null;
    if (p) {
      this.pending.delete(msg.req_id);
      clearTimeout(p.timer);
      if (msg.error) {
        this.reqSubs.delete(msg.req_id);
        log.count(`api_error.${msg.error.code}`);
        if (msg.error.code === 'RateLimit') {
          log.warn('ws', `Rate limited on ${msg.msg_type} — pausing that budget for ${msg.msg_type === 'proposal' || msg.msg_type === 'buy' ? 20 : 10}s`);
          this.limiter.rejected++;
          this.limiter.penalize(msg.msg_type, TRADE_GROUP.has(msg.msg_type) ? 20_000 : 10_000);
        }
        p.reject(Object.assign(new Error(msg.error.message), { code: msg.error.code, msg }));
      } else p.resolve(msg);
    } else if (msg.error && !handler) {
      log.warn('ws', `${this.name}: ${msg.msg_type} error — ${msg.error.message}`, { code: msg.error.code });
    }
    this.emit('message', msg);
  }

  // Send one request; resolves with the first response. Waits for rate budget unless it is urgent.
  async send(req, { timeout = 20000, onMessage = null } = {}) {
    const type = msgTypeOf(req);
    if (!this.isOpen) throw Object.assign(new Error(`${this.name} socket is not open`), { code: 'Disconnected' });
    let wait = this.limiter.wait(type);
    if (wait > 0) {
      log.count('rate.waits');
      if (wait > 30000) throw Object.assign(new Error(`Local rate budget for ${type} exhausted`), { code: 'LocalRateLimit' });
      await new Promise((r) => setTimeout(r, wait));
      if (!this.isOpen) throw Object.assign(new Error(`${this.name} socket is not open`), { code: 'Disconnected' });
    }
    if (req.buy && this.beforePurchase) this.beforePurchase();
    const req_id = this.reqId++;
    const payload = { ...req, req_id };
    if (onMessage) this.reqSubs.set(req_id, onMessage);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(req_id);
        this.reqSubs.delete(req_id);
        reject(Object.assign(new Error(`${type} timed out`), { code: 'Timeout' }));
      }, timeout);
      const expect = { ticks_history: ['history', 'candles'], ticks: ['tick'] }[type] || [type];
      this.pending.set(req_id, { resolve, reject, timer, type, expect });
      this.limiter.take(type);
      this.sent++;
      log.count(`sent.${type}`);
      try { this.ws.send(JSON.stringify(payload)); } catch (e) { clearTimeout(timer); this.pending.delete(req_id); this.reqSubs.delete(req_id); reject(e); }
    });
  }

  // Subscribe; handler receives every message of the stream. Returns { id, forget, first }.
  async subscribe(req, handler, opts = {}) {
    const first = await this.send({ ...req, subscribe: 1 }, { ...opts, onMessage: handler });
    const id = first.subscription?.id;
    return { id, first, forget: () => this.forget(id) };
  }

  async forget(id) {
    if (!id) return;
    this.subs.delete(id);
    if (this.isOpen) { try { await this.send({ forget: id }); } catch { /* ignore */ } }
  }

  stats() {
    return { name: this.name, state: this.state, sent: this.sent, received: this.received, pending: this.pending.size, subs: this.subs.size, lastMsgAgoMs: this.lastMsgAt ? Date.now() - this.lastMsgAt : null, latencyMs: this.latency, budget: this.limiter.snapshot(), rejected: this.limiter.rejected };
  }
}
