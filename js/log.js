// Activity log, counters and the downloadable debug report.
import { Emitter } from './util.js';

const MAX_EVENTS = 3000;
const PERSIST_KEY = location.pathname.startsWith('/capital') ? 'nexus.cap.log.v1' : location.pathname.startsWith('/crypto') ? 'nexus.crypto.log.v1' : 'nexus.log.v1';

class Logger extends Emitter {
  constructor() {
    super();
    this.events = [];
    this.counters = {};
    this.errors = [];
    this.startedAt = Date.now();
    try {
      const saved = JSON.parse(localStorage.getItem(PERSIST_KEY) || '[]');
      if (Array.isArray(saved)) this.events = saved.slice(-800).map((e) => ({ ...e, prev: true }));
    } catch { /* ignore */ }
    this._persistTimer = null;
  }

  // level: info | ok | warn | error | trade | debug ; cat: auth, ws, market, scanner, engine, risk, ledger, ui, system
  add(level, cat, msg, data) {
    const e = { t: Date.now(), level, cat, msg, data: data === undefined ? undefined : safe(data) };
    this.events.push(e);
    if (this.events.length > MAX_EVENTS) this.events.splice(0, this.events.length - MAX_EVENTS);
    if (level === 'error') { this.errors.push(e); if (this.errors.length > 300) this.errors.shift(); }
    this.count(`log.${level}`);
    this.emit('event', e);
    if (level === 'error') console.error(`[${cat}]`, msg, data ?? '');
    else if (level === 'warn') console.warn(`[${cat}]`, msg, data ?? '');
    this._schedulePersist();
    return e;
  }
  info(cat, msg, data) { return this.add('info', cat, msg, data); }
  ok(cat, msg, data) { return this.add('ok', cat, msg, data); }
  warn(cat, msg, data) { return this.add('warn', cat, msg, data); }
  error(cat, msg, data) { return this.add('error', cat, msg, data); }
  trade(cat, msg, data) { return this.add('trade', cat, msg, data); }
  debug(cat, msg, data) { return this.add('debug', cat, msg, data); }

  count(key, by = 1) { this.counters[key] = (this.counters[key] || 0) + by; }

  _schedulePersist() {
    if (this._persistTimer) return;
    this._persistTimer = setTimeout(() => {
      this._persistTimer = null;
      try { localStorage.setItem(PERSIST_KEY, JSON.stringify(this.events.filter((e) => e.level !== 'debug').slice(-800))); } catch { /* quota */ }
    }, 3000);
  }

  clear() { this.events = []; this.errors = []; localStorage.removeItem(PERSIST_KEY); this.emit('cleared'); }
}

function safe(data) {
  try {
    const s = JSON.stringify(data, (k, v) => (/token|otp|authorization|secret|password/i.test(k) ? '[hidden]' : v));
    if (s === undefined) return undefined;
    if (s.length > 4000) return { truncated: s.slice(0, 4000) };
    return JSON.parse(s);
  } catch { return String(data); }
}

export const log = new Logger();

window.addEventListener('error', (e) => log.error('system', `Uncaught: ${e.message}`, { src: e.filename, line: e.lineno }));
window.addEventListener('unhandledrejection', (e) => log.error('system', `Unhandled promise: ${e.reason?.message || e.reason}`));
