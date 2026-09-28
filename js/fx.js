// Display currency for all three traders: USD (as the brokers report it) or KES (converted for display only).
// Amounts you type (stakes, limits) stay in the account's own currency. The USD→KES rate is fetched once an hour
// and kept in this browser; if it can't be fetched, the last known rate (or a recent default) is used.
const KEY = 'nexus.ccy', RATE = 'nexus.fx.kes';
const HAS = typeof window !== 'undefined' && typeof document !== 'undefined';
const emit = (c) => { if (HAS) dispatchEvent(new CustomEvent('nexus:ccy', { detail: c })); };
const read = (k, d) => { try { return localStorage.getItem(k) ?? d; } catch { return d; } };
let saved = {}; try { saved = JSON.parse(read(RATE, '{}')) || {}; } catch { /* */ }

export const fx = {
  ccy: read(KEY, 'USD') === 'KES' ? 'KES' : 'USD',
  rate: Number(saved.rate) > 50 ? Number(saved.rate) : 129.2, // KES per 1 USD
  at: Number(saved.at) || 0,
  set(c) {
    this.ccy = c === 'KES' ? 'KES' : 'USD';
    try { localStorage.setItem(KEY, this.ccy); } catch { /* */ }
    emit(this.ccy);
    if (this.ccy === 'KES') this.load();
  },
  toggle() { this.set(this.ccy === 'KES' ? 'USD' : 'KES'); },
  async load(force = false) {
    if (!HAS) return this.rate;
    if (!force && Date.now() - this.at < 3600e3) return this.rate;
    try {
      const j = await (await fetch('https://open.er-api.com/v6/latest/USD', { cache: 'no-store', signal: AbortSignal.timeout(6000) })).json();
      const r = Number(j?.rates?.KES);
      if (r > 50 && r < 1000) {
        this.rate = r; this.at = Date.now();
        try { localStorage.setItem(RATE, JSON.stringify({ rate: r, at: this.at })); } catch { /* */ }
        emit(this.ccy);
      }
    } catch { /* keep the last known rate */ }
    return this.rate;
  },
  // Format a USD amount in the display currency. sign: show + for gains. dp: decimals (default 2).
  fmt(usd, { sign = false, dp = 2, from = 'USD' } = {}) {
    if (usd == null || !Number.isFinite(Number(usd))) return '—';
    const kes = this.ccy === 'KES' && (!from || from === 'USD');
    const n = Number(usd) * (kes ? this.rate : 1);
    if (kes && dp === 2 && Math.abs(n) >= 1e5) dp = 0; // big shilling amounts: no cents
    const s = Math.abs(n).toLocaleString('en-US', { minimumFractionDigits: dp, maximumFractionDigits: dp });
    const pre = n < 0 ? '−' : sign && n > 0 ? '+' : '';
    return kes ? `${pre}KSh ${s}` : `${pre}$${s}${from && from !== 'USD' ? ` ${from}` : ''}`;
  },
  // Small USD | KES switch; clicks are handled by the listener below.
  switchHTML(cls = '') { return `<span class="ccy-sw ${cls}" role="group" aria-label="Display currency"><button type="button" data-ccy="USD" class="${this.ccy === 'USD' ? 'on' : ''}">USD</button><button type="button" data-ccy="KES" class="${this.ccy === 'KES' ? 'on' : ''}">KES</button></span>`; },
};
if (HAS && fx.ccy === 'KES') fx.load();
// One listener for every USD | KES switch on the page.
if (HAS) document.addEventListener('click', (e) => { const b = e.target.closest?.('[data-ccy]'); if (b) fx.set(b.dataset.ccy); });
