// Deriv WebSocket client: request/response by req_id, subscriptions, rate budgets, keepalive.
import { Emitter } from './util.js';
import { log } from './log.js';
import { TRADE_BUDGET_PER_MIN, OTHER_BUDGET_PER_MIN } from './config.js';

const TRADE_GROUP = new Set(['proposal', 'proposal_open_contract', 'buy', 'sell']);
const BALANCE_GROUP = new Set(['balance', 'statement']);
const PORTFOLIO_GROUP = new Set(['portfolio', 'profit_table']);

// Sliding one-minute window per budget row (Deriv counts related calls together).
export class RateLimiter {
  constructor() {
    this.rows = { trade: { max: TRADE_BUDGET_PER_MIN, ts: [] }, balance: { max: 80, ts: [] }, portfolio: { max: 25, ts: [] }, other: { max: OTHER_BUDGET_PER_MIN, ts: [] } };
    this.rejected = 0;
  }
  rowFor(type) {
    if (type === 'ping') return null;
    if (TRADE_GROUP.has(type)) return this.rows.trade;
    if (BALANCE_GROUP.has(type)) return this.rows.balance;
    if (PORTFOLIO_GROUP.has(type)) return this.rows.portfolio;
    return this.rows.other;
  }
  prune(row, now) { while (row.ts.length && now - row.ts[0] > 60_000) row.ts.shift(); }
  // ms to wait before this call may go out (0 = now)
  wait(type) {
    const row = this.rowFor(type);
    if (!row) return 0;
    const now = Date.now();
    this.prune(row, now);
    return row.ts.length < row.max ? 0 : 60_000 - (now - row.ts[0]) + 5;
  }
  take(type) { const row = this.rowFor(type); if (row) row.ts.push(Date.now()); }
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
      ws.onmessage = (ev) => this._onMessage(ev.data);
      ws.onerror = () => { log.warn('ws', `${this.name} socket error`); };
      ws.onclose = (ev) => {
        clearTimeout(timer);
        clearInterval(this.pingTimer);
        const was = this.state;
        this.state = 'closed';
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
    const t0 = performance.now();
    try { await this.send({ ping: 1 }, { timeout: 10000 }); this.latency = Math.round(performance.now() - t0); } catch { /* close handler covers it */ }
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
        if (msg.error.code === 'RateLimit') { log.warn('ws', `Rate limited on ${msg.msg_type}`); this.limiter.rejected++; }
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
    let wait = this.limiter.wait(type);
    if (wait > 0) {
      log.count('rate.waits');
      if (wait > 30000) throw Object.assign(new Error(`Local rate budget for ${type} exhausted`), { code: 'LocalRateLimit' });
      await new Promise((r) => setTimeout(r, wait));
    }
    if (!this.isOpen) throw Object.assign(new Error(`${this.name} socket is not open`), { code: 'Disconnected' });
    const req_id = this.reqId++;
    const payload = { ...req, req_id };
    if (onMessage) this.reqSubs.set(req_id, onMessage);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(req_id);
        reject(Object.assign(new Error(`${type} timed out`), { code: 'Timeout' }));
      }, timeout);
      const expect = { ticks_history: ['history', 'candles'], ticks: ['tick'] }[type] || [type];
      this.pending.set(req_id, { resolve, reject, timer, type, expect });
      this.limiter.take(type);
      this.sent++;
      log.count(`sent.${type}`);
      try { this.ws.send(JSON.stringify(payload)); } catch (e) { clearTimeout(timer); this.pending.delete(req_id); reject(e); }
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
