// Simulator: a fake Deriv API for testing Nexus end-to-end without an account.
// Enabled only with ?sim (or ?sim=fast for 10× speed). Real contract rules; see FRIENDLY below.
const SIMQ = new URLSearchParams(location.search).get('sim') || '';
const FAST = SIMQ.includes('fast');
// Showcase simulator (the default; also the demo profile, PIN 1234): friendlier markets so people watching see Nexus
// make progress — gentle planted biases (so Nexus finds real setups) and about 1 in 3 losing contracts come out as
// wins. Losses still happen. Add ?sim=fair (or edge, for the promotion tests) for plain fair markets.
// Simulator only — nothing real is ever touched.
const FRIENDLY = !SIMQ.includes('fair') && !SIMQ.includes('edge');
const LUCK = FRIENDLY ? 0.35 : 0; // accumulators get only a small share of it (they are checked every tick)
const CALM = FRIENDLY ? 0.96 : 0.7; // 1HZ25V moves this much of its usual size (accumulators like calm)
const BIAS = FRIENDLY ? 0.16 : 0.4; // how strongly R_50 leans to even digits
const EDGE = SIMQ.includes('edge') || FRIENDLY; // plant a real bias in R_50 to test promotion
const SPEED = FAST ? 10 : 1;
const SYMS = [
  ['R_10', 'Volatility 10 Index', 3, 2000], ['R_25', 'Volatility 25 Index', 3, 2000], ['R_50', 'Volatility 50 Index', 4, 2000],
  ['R_75', 'Volatility 75 Index', 4, 2000], ['R_100', 'Volatility 100 Index', 2, 2000], ['1HZ10V', 'Volatility 10 (1s) Index', 2, 1000],
  ['1HZ25V', 'Volatility 25 (1s) Index', 2, 1000], ['1HZ50V', 'Volatility 50 (1s) Index', 2, 1000], ['1HZ75V', 'Volatility 75 (1s) Index', 2, 1000],
  ['1HZ100V', 'Volatility 100 (1s) Index', 2, 1000],
  ['JD25', 'Jump 25 Index', 2, 1000], ['stpRNG', 'Step Index 100', 1, 1000], // only scanned when switched on in Settings
];
const P0 = { DIGITEVEN: () => 0.5, DIGITODD: () => 0.5, DIGITOVER: (b) => (9 - b) / 10, DIGITUNDER: (b) => b / 10, DIGITMATCH: () => 0.1, DIGITDIFF: () => 0.9, CALL: () => 0.5, PUT: () => 0.5 };
const TYPES = [...Object.keys(P0), 'ACCU'];

const digit = (q, dec) => { const s = q.toFixed(dec); return +s[s.length - 1]; };
const market = { ticks: new Map(), listeners: new Set(), epoch: Math.floor(Date.now() / 1000) };
for (const [sym, , dec, ms] of SYMS) {
  let q = 1000 + Math.random() * 9000;
  const arr = [];
  const H = 12000; // deep history so the startup replay can be tested
  for (let i = 0; i < H; i++) {
    q += (Math.random() - 0.5) * q * 0.0004 * (EDGE && sym === '1HZ25V' ? CALM : 1);
    if (EDGE && sym === 'R_50') { const step = 10 ** -dec; const d = digit(q, dec); if (d % 2 === 1 && Math.random() < BIAS) q += step; }
    arr.push({ epoch: market.epoch - (H - i) * Math.max(1, Math.round(ms / 1000)), quote: +q.toFixed(dec) });
  }
  market.ticks.set(sym, { arr, dec, ms, q });
  setInterval(() => {
    const m = market.ticks.get(sym);
    m.q += (Math.random() - 0.5) * m.q * 0.0004 * (EDGE && sym === '1HZ25V' ? CALM : 1); // edge mode: 1HZ25V calmer than accumulators are priced for
    if (EDGE && sym === 'R_50') { const step = 10 ** -dec; const d = digit(m.q, dec); if (d % 2 === 1 && Math.random() < BIAS) m.q += step; }
    const last = m.arr[m.arr.length - 1];
    const t = { epoch: last.epoch + 1, quote: +m.q.toFixed(dec) };
    m.arr.push(t); if (m.arr.length > 20000) m.arr.shift();
    for (const fn of market.listeners) fn(sym, t);
  }, ms / SPEED);
}

import { simBalance, keepSimBalance, mountSimBalance } from './sim-balance.js';
const accounts = {
  demo: { account_id: 'DOT90000635', balance: simBalance('binary'), currency: 'USD', account_type: 'demo', status: 'active', group: 'row' },
  real: { account_id: 'CR90001234', balance: 50, currency: 'USD', account_type: 'real', status: 'active', group: 'row' },
};
keepSimBalance('binary', () => accounts.demo.balance);
addEventListener('DOMContentLoaded', () => mountSimBalance('binary', () => accounts.demo.balance)); if (document.readyState !== 'loading') mountSimBalance('binary', () => accounts.demo.balance);
let signedIn = localStorage.getItem('nexus.sim.signedIn') === '1';
let cid = 250000000 + Math.floor(Math.random() * 1e6);
const contracts = new Map();

window.__nexusApi = async (path, { method, body }) => {
  await new Promise((r) => setTimeout(r, 120));
  const err = (status, error) => { throw Object.assign(new Error(error), { status }); };
  if (path === '/health') return { ok: true, appId: 'SIM', secretConfigured: true, signedIn, sessionKind: signedIn ? 'sim' : null };
  if (path === '/auth/pat' || path === '/auth/token') { signedIn = true; localStorage.setItem('nexus.sim.signedIn', '1'); return { ok: true, kind: 'sim', remember: !!body?.remember, accounts: Object.values(accounts) }; }
  if (path === '/auth/logout') { signedIn = false; localStorage.removeItem('nexus.sim.signedIn'); return { ok: true }; }
  if (!signedIn) err(401, 'Not signed in');
  if (path === '/prefs') { if (method === 'GET') { const r = JSON.parse(localStorage.getItem('nexus.sim.prefs') || 'null'); return { ok: true, persistent: true, prefs: r?.prefs || null, savedAt: r?.savedAt || 0 }; } const savedAt = Date.now(); localStorage.setItem('nexus.sim.prefs', JSON.stringify({ prefs: body.prefs, savedAt })); return { ok: true, persistent: true, savedAt }; }
  if (path === '/deriv/accounts') return { ok: true, kind: 'sim', remember: true, accounts: Object.values(accounts) };
  if (path === '/deriv/otp') { const a = Object.values(accounts).find((x) => x.account_id === body.accountId); return { ok: true, url: `sim://${a.account_type}` }; }
  err(404, 'Unknown sim path');
};

class SimSocket {
  constructor(url) {
    this.url = url; this.acct = url.includes('real') ? accounts.real : url.includes('demo') ? accounts.demo : null;
    this.subs = new Map(); this.readyState = 0; this.n = 0;
    this.tickFn = (sym, t) => this._onTick(sym, t);
    setTimeout(() => { this.readyState = 1; market.listeners.add(this.tickFn); this.onopen?.(); }, 150);
  }
  close() { if (this.readyState === 3) return; this.readyState = 3; market.listeners.delete(this.tickFn); setTimeout(() => this.onclose?.({ code: 1000, reason: 'client' }), 10); }
  _out(msg) { if (this.readyState === 1) setTimeout(() => this.onmessage?.({ data: JSON.stringify(msg) }), 5 + Math.random() * 40); }
  _sub(req, kind, extra = {}) { const id = `sub${++this.n}`; this.subs.set(id, { req, kind, ...extra }); return { id }; }
  send(raw) {
    const r = JSON.parse(raw); const req_id = r.req_id; const echo_req = r;
    const reply = (msg_type, data) => this._out({ msg_type, echo_req, req_id, ...data });
    const fail = (msg_type, code, message) => this._out({ msg_type, echo_req, req_id, error: { code, message } });
    if (r.ping) return reply('ping', { ping: 'pong' });
    if (r.time) return reply('time', { time: Math.floor(Date.now() / 1000) });
    if (r.active_symbols) return reply('active_symbols', { active_symbols: SYMS.map(([s, n, dec]) => ({ underlying_symbol: s, underlying_symbol_name: n, pip_size: 10 ** -dec, exchange_is_open: 1, is_trading_suspended: 0, market: 'synthetic_index', submarket: 'random_index' })) });
    if (r.contracts_for) return reply('contracts_for', { contracts_for: { available: TYPES.map((t) => ({ contract_type: t })) } });
    if (r.ticks_history) {
      const m = market.ticks.get(r.ticks_history); if (!m) return fail('history', 'InvalidSymbol', 'Unknown symbol');
      const upto = r.end && r.end !== 'latest' ? m.arr.filter((x) => x.epoch <= Number(r.end)) : m.arr;
      const arr = upto.slice(-(r.count || 1000));
      const sub = r.subscribe ? this._sub(r, 'ticks', { sym: r.ticks_history, req_id }) : null;
      return reply('history', { history: { prices: arr.map((x) => x.quote), times: arr.map((x) => x.epoch) }, pip_size: m.dec, ...(sub ? { subscription: sub } : {}) });
    }
    if (r.forget) { this.subs.delete(r.forget); return reply('forget', { forget: 1 }); }
    if (r.forget_all) { this.subs.clear(); return reply('forget_all', { forget_all: [] }); }
    if (r.proposal && r.contract_type === 'ACCU') {
      const g = Number(r.growth_rate); if (![0.01, 0.02, 0.03, 0.04, 0.05].includes(g)) return fail('proposal', 'ContractCreationFailure', 'Invalid growth rate');
      const stake = Number(r.amount); if (stake < 1) return fail('proposal', 'ContractCreationFailure', 'Minimum stake for accumulators is 1.00');
      const b = 0.0002 * (0.985 / (1 + g)); // band so survival per tick ≈ 0.985/(1+g): slightly unfavourable, like a real house edge
      const spot = market.ticks.get(r.underlying_symbol).arr.slice(-1)[0].quote;
      const id = `simaccu${Math.random().toString(36).slice(2)}${Math.random().toString(36).slice(2)}0000000000`.slice(0, 40);
      this.lastProps = this.lastProps || new Map(); this.lastProps.set(id, { ...r, stake, payout: stake * 50, accu: { g, b, tp: r.limit_order?.take_profit ?? Infinity } });
      return reply('proposal', { proposal: { id, ask_price: stake, payout: +(stake * 50).toFixed(2), spot, spot_time: 0, date_start: 0, longcode: 'ACCU', contract_details: { tick_size_barrier: b, tick_size_barrier_percentage: `${(b * 100).toFixed(5)}%`, high_barrier: String(spot * (1 + b)), low_barrier: String(spot * (1 - b)), maximum_ticks: 1000, maximum_payout: 10000 } } });
    }
    if (r.proposal) {
      const f = P0[r.contract_type]; if (!f) return fail('proposal', 'OfferingsValidationError', 'Trading is not offered for this contract type.');
      const p0 = f(Number(r.barrier)); if (p0 <= 0 || p0 >= 1) return fail('proposal', 'ContractCreationFailure', 'Invalid barrier');
      const stake = Number(r.amount); if (stake < 0.35) return fail('proposal', 'ContractCreationFailure', 'Stake must be at least 0.35');
      // Calibrated to real Deriv quotes seen at $0.35 (Matches 2.33, Over 7 1.45): price = p0 + commission,
      // commission shrinking with stake. Real payouts are measured by the stake probe, not assumed.
      const commission = 0.02 + 0.01 / stake;
      const payout = +(stake / (p0 + commission)).toFixed(2);
      const id = `simprop${Math.random().toString(36).slice(2)}${Math.random().toString(36).slice(2)}0000000000`.slice(0, 40);
      this.lastProps = this.lastProps || new Map(); this.lastProps.set(id, { ...r, payout, stake });
      return reply('proposal', { proposal: { id, ask_price: stake, payout, spot: 0, spot_time: 0, date_start: 0, longcode: `${r.contract_type} ${r.underlying_symbol}` } });
    }
    if (!this.acct) return fail(Object.keys(r)[0], 'AuthorizationRequired', 'Please log in.');
    if (r.balance) { const sub = r.subscribe ? this._sub(r, 'balance', { req_id }) : null; return reply('balance', { balance: { balance: this.acct.balance, currency: 'USD' }, ...(sub ? { subscription: sub } : {}) }); }
    if (r.transaction) { const sub = this._sub(r, 'tx', { req_id }); return reply('transaction', { transaction: {}, subscription: sub }); }
    if (r.portfolio) return reply('portfolio', { portfolio: { contracts: [...contracts.values()].filter((c) => c.acct === this.acct && !c.done).map((c) => ({ contract_id: c.id })) } });
    if (r.buy) {
      const p = this.lastProps?.get(r.buy); if (!p) return fail('buy', 'InvalidContractProposal', 'Proposal expired');
      if (p.accu && [...contracts.values()].some((x) => !x.done && x.acct === this.acct && x.p.accu && x.p.underlying_symbol === p.underlying_symbol)) return fail('buy', 'ContractBuyValidationError', 'You already have an open accumulator on this instrument.');
      if (this.acct.balance < p.stake) return fail('buy', 'InsufficientBalance', 'Your account balance is insufficient to buy this contract.');
      this.acct.balance = +(this.acct.balance - p.stake).toFixed(2);
      const m = market.ticks.get(p.underlying_symbol);
      const c = { id: ++cid, acct: this.acct, p, entryIdx: null, startLen: m.arr.length, done: false, sock: this, req_id, profit: -p.stake };
      contracts.set(c.id, c);
      const sub = r.subscribe ? this._sub(r, 'poc', { cid: c.id, req_id }) : null;
      reply('buy', { buy: { contract_id: c.id, transaction_id: c.id * 2, buy_price: p.stake, payout: p.payout, balance_after: this.acct.balance, purchase_time: Math.floor(Date.now() / 1000), start_time: 0, longcode: '', shortcode: '' }, ...(sub ? { subscription: sub } : {}) });
      this._txAll({ action: 'buy', contract_id: c.id, amount: -p.stake, balance: this.acct.balance, underlying_symbol: p.underlying_symbol });
      this._balAll();
      return;
    }
    if (r.proposal_open_contract) {
      const c = contracts.get(Number(r.contract_id)); if (!c) return fail('proposal_open_contract', 'ContractNotFound', 'Contract not found');
      if (r.subscribe) { const sub = this._sub(r, 'poc', { cid: c.id, req_id }); return reply('proposal_open_contract', { proposal_open_contract: this._poc(c), subscription: sub }); }
      return reply('proposal_open_contract', { proposal_open_contract: this._poc(c) });
    }
    fail(Object.keys(r)[0], 'UnrecognisedRequest', 'Unrecognised request (sim)');
  }
  _poc(c) {
    return { contract_id: c.id, underlying_symbol: c.p.underlying_symbol, contract_type: c.p.contract_type, buy_price: String(c.p.stake), payout: String(c.p.payout),
      profit: String(c.done ? c.profit : 0), status: c.done ? (c.profit > 0 ? 'won' : 'lost') : 'open', is_sold: c.done ? 1 : 0, entry_spot: c.entry != null ? String(c.entry) : null, exit_spot: c.exit != null ? String(c.exit) : null, sell_time: c.done ? Math.floor(Date.now() / 1000) : null };
  }
  _onTick(sym, t) {
    for (const [id, s] of this.subs) {
      if (s.kind === 'ticks' && s.sym === sym) this._out({ msg_type: 'tick', req_id: s.req_id, tick: { symbol: sym, quote: t.quote, epoch: t.epoch, pip_size: market.ticks.get(sym).dec, id }, subscription: { id } });
    }
    for (const c of contracts.values()) {
      if (c.done || c.p.underlying_symbol !== sym || c.sock !== this) continue;
      const m = market.ticks.get(sym);
      const n = m.arr.length - c.startLen; // ticks since purchase
      if (c.p.accu) {
        if (n === 1) { c.entry = t.quote; c.prev = t.quote; c.value = c.p.stake; }
        else if (n > 1) {
          const { g, b, tp } = c.p.accu;
          if (Math.abs(t.quote - c.prev) >= c.prev * b && !(LUCK && Math.random() < LUCK * 0.15)) { c.done = true; c.exit = t.quote; c.profit = -c.p.stake; }
          else {
            c.value *= 1 + g; c.prev = t.quote;
            if (c.value - c.p.stake >= tp - 1e-9) { c.done = true; c.exit = t.quote; c.profit = +(c.value - c.p.stake).toFixed(2); c.acct.balance = +(c.acct.balance + c.value).toFixed(2); this._txAll({ action: 'sell', contract_id: c.id, amount: c.value, balance: c.acct.balance }); this._balAll(); }
          }
        }
        for (const [id, s] of this.subs) if (s.kind === 'poc' && s.cid === c.id) this._out({ msg_type: 'proposal_open_contract', req_id: s.req_id, proposal_open_contract: { ...this._poc(c), status: c.done ? (c.profit > 0 ? 'sold' : 'lost') : 'open' }, subscription: { id } });
        continue;
      }
      if (n === 1) c.entry = t.quote;
      if (n >= 1 + Number(c.p.duration)) {
        c.exit = t.quote; const d = digit(t.quote, m.dec); const b = Number(c.p.barrier);
        let won = { CALL: c.exit > c.entry, PUT: c.exit < c.entry, DIGITEVEN: d % 2 === 0, DIGITODD: d % 2 === 1, DIGITOVER: d > b, DIGITUNDER: d < b, DIGITMATCH: d === b, DIGITDIFF: d !== b }[c.p.contract_type];
        if (!won && LUCK && Math.random() < LUCK) { // demo: this one goes Nexus's way (exit spot shown to match)
          won = true; const step = 10 ** -m.dec;
          if (c.p.contract_type === 'CALL') c.exit = +(c.entry + step).toFixed(m.dec); else if (c.p.contract_type === 'PUT') c.exit = +(c.entry - step).toFixed(m.dec);
        }
        c.done = true; c.profit = won ? +(c.p.payout - c.p.stake).toFixed(2) : -c.p.stake;
        if (won) { c.acct.balance = +(c.acct.balance + c.p.payout).toFixed(2); this._txAll({ action: 'sell', contract_id: c.id, amount: c.p.payout, balance: c.acct.balance }); this._balAll(); }
      }
      for (const [id, s] of this.subs) if (s.kind === 'poc' && s.cid === c.id) this._out({ msg_type: 'proposal_open_contract', req_id: s.req_id, proposal_open_contract: this._poc(c), subscription: { id } });
    }
  }
  _txAll(tx) { for (const [id, s] of this.subs) if (s.kind === 'tx') this._out({ msg_type: 'transaction', req_id: s.req_id, transaction: tx, subscription: { id } }); }
  _balAll() { for (const [id, s] of this.subs) if (s.kind === 'balance') this._out({ msg_type: 'balance', req_id: s.req_id, balance: { balance: this.acct.balance, currency: 'USD' }, subscription: { id } }); }
}
window.__nexusTransport = (url) => new SimSocket(url);
window.__nexusSim = { SPEED, injectForeignBuy() { const s = [...market.listeners][0]; } };
console.info(`[Nexus] Simulator active (${SPEED}× speed) — no real Deriv connection`);
