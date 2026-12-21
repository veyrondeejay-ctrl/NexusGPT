// Public market feed: active symbols, tick buffers, contract availability, watchdog.
import { DerivSocket } from './ws.js';
import { WS_PUBLIC, SYMBOL_PATTERN, BUFFER_MAX } from './config.js';
import { Emitter, sleep } from './util.js';
import { log } from './log.js';
import { decimalsFromPip, lastDigit } from './stats.js';

export class MarketFeed extends Emitter {
  constructor() {
    super();
    this.socket = null;
    this.buffers = new Map(); // symbol -> buffer
    this.symbols = [];        // [{symbol, name}]
    this.support = new Map(); // symbol -> Set(contract types)
    this.state = 'idle';
    this.retry = 0;
    this.watchdog = null;
    this.stopped = false;
    this.generation = 0; // bumped on every stop/reconnect so a stale connection's loop can't keep working
  }

  // Volatility indices always; Jump and Step indices when switched on in Settings (this.extra is set by the app).
  wanted(s) {
    const sym = String(s.underlying_symbol || ''), name = String(s.underlying_symbol_name || s.display_name || '');
    if (SYMBOL_PATTERN.test(sym)) return true;
    const x = this.extra?.() || {};
    if (x.jump && (/^JD\d+$/i.test(sym) || /^Jump \d+ Index$/i.test(name))) return true;
    if (x.step && (/^stpRNG\d*$/i.test(sym) || /^Step Index/i.test(name))) return true;
    return false;
  }
  async restart() { this.stop(); await new Promise((r) => setTimeout(r, 300)); for (const sym of this.buffers.keys()) this.emit('reset', { symbol: sym }); this.buffers.clear(); await this.start(); }

  async start() {
    this.stopped = false;
    await this._connect();
    clearInterval(this.watchdog);
    this.watchdog = setInterval(() => this._watch(), 5000);
  }

  stop() {
    this.stopped = true;
    this.generation++;
    clearInterval(this.watchdog);
    this.socket?.close();
  }

  // True while this connection is still the one the feed is using. A restart or reconnect bumps the
  // generation, so a slow earlier attempt must stop touching the (new) socket — otherwise it keeps
  // subscribing on a socket that is already closed and floods the log with "socket is not open".
  current(gen, sock) { return !this.stopped && gen === this.generation && sock === this.socket; }

  async _connect() {
    const gen = ++this.generation;
    this.state = 'connecting';
    this.emit('state', this.state);
    const prev = this.socket;
    const sock = new DerivSocket('Market', WS_PUBLIC);
    this.socket = sock;
    if (prev && prev !== sock) { try { prev.close(); } catch { /* */ } } // never leave two feeds open
    sock.on('close', () => { if (this.current(gen, sock)) this._reconnect(); });
    try {
      await sock.open();
      if (!this.current(gen, sock)) { try { sock.close(); } catch { /* */ } return; }
      const r = await sock.send({ active_symbols: 'brief' });
      if (!this.current(gen, sock)) { try { sock.close(); } catch { /* */ } return; }
      const all = r.active_symbols || [];
      this.symbols = all
        .filter((s) => this.wanted(s) && s.exchange_is_open !== 0 && s.is_trading_suspended !== 1)
        .map((s) => ({ symbol: s.underlying_symbol, name: s.underlying_symbol_name || s.underlying_symbol, pip: s.pip_size }))
        .sort((a, b) => sortKey(a.symbol) - sortKey(b.symbol));
      const x = this.extra?.() || {};
      if (x.jump && !this.symbols.some((m) => /^JD/i.test(m.symbol) || /^Jump/i.test(m.name))) log.warn('market', 'Jump indices are switched on, but Deriv lists none for this app right now');
      if (x.step && !this.symbols.some((m) => /^stp/i.test(m.symbol) || /^Step/i.test(m.name))) log.warn('market', 'Step indices are switched on, but Deriv lists none for this app right now');
      log.ok('market', `${this.symbols.length} markets available`, { symbols: this.symbols.map((s) => s.symbol) });
      this.emit('symbols', this.symbols);
      // Keep the socket limiter, but overlap history downloads on long RTT links.
      const pending = [...this.symbols];
      const subscribeNext = async () => {
        while (pending.length && this.current(gen, sock) && sock.isOpen) {
          await this._subscribe(pending.shift(), sock, gen);
        }
      };
      await Promise.all(Array.from({length: 3}, subscribeNext));
      if (!this.current(gen, sock) || !sock.isOpen) return; // a socket that dropped mid-loop is not "live"
      this.state = 'live';
      this.retry = 0;
      this.emit('state', this.state);
      this._loadSupport(sock, gen); // background, not awaited
    } catch (e) {
      if (!this.current(gen, sock)) return;
      log.error('market', `Market feed failed: ${e.message}`);
      this.state = 'error';
      this.emit('state', this.state);
      if (!this.stopped) this._reconnect();
    }
  }

  async _reconnect() {
    if (this._reconnecting) return;
    this._reconnecting = true;
    const gen = ++this.generation; // the socket that dropped is no longer current
    this.state = 'reconnecting';
    this.emit('state', this.state);
    const delay = Math.min(30000, 1000 * 2 ** this.retry) + Math.random() * 500;
    this.retry++;
    log.warn('market', `Reconnecting market feed in ${(delay / 1000).toFixed(1)}s`);
    await sleep(delay);
    this._reconnecting = false;
    if (this.stopped || gen !== this.generation) return;
    try { this.socket?.close(); } catch { /* */ }
    for (const sym of this.buffers.keys()) this.emit('reset', { symbol: sym });
    await this._connect();
  }

  async _subscribe(s, sock = this.socket, gen = this.generation) {
    if (!this.current(gen, sock) || !sock?.isOpen) return; // a newer feed owns the socket now
    try {
      const sub = await sock.subscribe(
        { ticks_history: s.symbol, count: BUFFER_MAX, end: 'latest', style: 'ticks', adjust_start_time: 1 },
        (msg) => {
          if (msg.msg_type === 'tick' && msg.tick) this._onTick(s.symbol, msg.tick);
        },
      );
      const hist = sub.first.history || { prices: [], times: [] };
      const decimals = decimalsFromPip(sub.first.pip_size ?? s.pip);
      const prev = this.buffers.get(s.symbol);
      const quotes = hist.prices.map(Number);
      const buf = {
        symbol: s.symbol, name: s.name, decimals,
        quotes, epochs: hist.times.slice(),
        digits: quotes.map((q) => lastDigit(q, decimals)),
        base: prev ? prev.base + prev.quotes.length + 100000 : 0, // new absolute range after a reset
        lastTickAt: Date.now(), subId: sub.id, ticks: 0,
      };
      this.buffers.set(s.symbol, buf);
      this.emit('history', buf);
    } catch (e) {
      log.error('market', `Subscribe ${s.symbol} failed: ${e.message}`);
    }
  }

  _onTick(symbol, tick) {
    const buf = this.buffers.get(symbol);
    if (!buf) return;
    const epoch = tick.epoch;
    if (buf.epochs.length && epoch <= buf.epochs[buf.epochs.length - 1]) return; // duplicate
    if (tick.pip_size != null) buf.decimals = decimalsFromPip(tick.pip_size);
    const q = Number(tick.quote);
    buf.quotes.push(q);
    buf.epochs.push(epoch);
    buf.digits.push(lastDigit(q, buf.decimals));
    buf.lastTickAt = Date.now();
    buf.ticks++;
    const extra = buf.quotes.length - BUFFER_MAX;
    if (extra > 0) {
      buf.quotes.splice(0, extra); buf.epochs.splice(0, extra); buf.digits.splice(0, extra);
      buf.base += extra;
    }
    log.count('ticks');
    this.emit('tick', { symbol, buf, quote: q, epoch });
  }

  async _loadSupport(sock = this.socket, gen = this.generation) {
    for (const s of this.symbols) {
      if (!this.current(gen, sock) || !sock?.isOpen) return;
      if (this.support.has(s.symbol)) continue;
      try {
        const r = await sock.send({ contracts_for: s.symbol });
        const types = new Set((r.contracts_for?.available || []).map((c) => c.contract_type).filter(Boolean));
        if (types.size) this.support.set(s.symbol, types);
      } catch (e) {
        log.debug('market', `contracts_for ${s.symbol}: ${e.message}`);
      }
      await sleep(250);
    }
    if (!this.current(gen, sock)) return;
    log.info('market', `Contract availability loaded for ${this.support.size} markets`);
    this.emit('support', this.support);
  }

  supports(symbol, type) {
    const set = this.support.get(symbol);
    return !set || set.has(type);
  }

  _watch() {
    if (this.stopped || !this.socket) return;
    const now = Date.now();
    if (this.socket.isOpen && this.socket.lastMsgAt && now - this.socket.lastMsgAt > 30000) {
      log.warn('market', 'No market data for 30s — reconnecting');
      this.socket.close();
      return;
    }
    if (this.state !== 'live') return;
    for (const s of this.symbols) {
      const b = this.buffers.get(s.symbol);
      const limit = /^1HZ/.test(s.symbol) ? 15000 : 20000;
      if (b && now - b.lastTickAt > limit && !b.resubbing) {
        b.resubbing = true;
        log.warn('market', `${s.symbol} stalled — resubscribing`);
        this.socket.forget(b.subId).finally(() => this._subscribe(s).finally(() => { const nb = this.buffers.get(s.symbol); if (nb) nb.resubbing = false; this.emit('reset', { symbol: s.symbol }); }));
      }
    }
  }

  health() {
    const now = Date.now();
    const rows = this.symbols.map((s) => {
      const b = this.buffers.get(s.symbol);
      return { symbol: s.symbol, ticks: b?.quotes.length || 0, lastTickAgoMs: b ? now - b.lastTickAt : null };
    });
    return { state: this.state, markets: rows.length, ready: rows.filter((r) => r.ticks >= 300 && r.lastTickAgoMs < 20000).length, rows, socket: this.socket?.stats() };
  }
}

function sortKey(sym) {
  const n = Number((sym.match(/\d+/) || [0])[0]);
  return (sym.startsWith('1HZ') ? 1000 : /^JD/i.test(sym) ? 2000 : /^stp/i.test(sym) ? 3000 : 0) + n;
}
