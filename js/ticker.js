// Home page market strip: every market Nexus trades, scrolling in a loop with live prices.
//   Deriv (public feed): synthetics, forex, stock indices, commodities — whatever is open right now.
//   Bybit (public feed): crypto perpetuals with their 24-hour change.
// Icons are drawn here (currency, country and coin symbols on badges in their colours) — no third-party logos.
const WS_PUBLIC = 'wss://api.derivws.com/trading/v1/options/ws/public';
import { symKey } from './bicons.js';
import { iconKey, iconSrc } from '/capital/js/micons.js';

const COINS = [
  ['BTC', 'Bitcoin', '₿', '#f7931a'], ['ETH', 'Ethereum', 'Ξ', '#627eea'], ['SOL', 'Solana', 'S', 'linear-gradient(135deg,#9945ff,#14f195)'],
  ['XRP', 'XRP', 'X', '#23292f'], ['BNB', 'BNB', 'B', '#f3ba2f'], ['DOGE', 'Dogecoin', 'Ð', '#c2a633'], ['ADA', 'Cardano', '₳', '#0033ad'],
  ['LINK', 'Chainlink', 'L', '#2a5ada'], ['AVAX', 'Avalanche', 'A', '#e84142'], ['LTC', 'Litecoin', 'Ł', '#345d9d'], ['SUI', 'Sui', 'S', '#4da2ff'],
  ['TON', 'Toncoin', 'T', '#0098ea'], ['TRX', 'TRON', 'T', '#ff060a'], ['DOT', 'Polkadot', '●', '#e6007a'], ['NEAR', 'NEAR', 'N', '#00c08b'],
  ['ATOM', 'Cosmos', '⚛', '#2e3148'], ['BCH', 'Bitcoin Cash', 'Ƀ', '#8dc351'], ['APT', 'Aptos', 'A', '#1f1f1f'], ['ARB', 'Arbitrum', 'A', '#28a0f0'], ['OP', 'Optimism', 'O', '#ff0420'],
];
// Currency → symbol and its flag's colours.
const CUR = {
  USD: ['$', ['#b22234', '#ffffff', '#3c3b6e']], EUR: ['€', ['#003399', '#003399', '#ffcc00']], GBP: ['£', ['#012169', '#ffffff', '#c8102e']], JPY: ['¥', ['#ffffff', '#bc002d', '#ffffff']],
  AUD: ['$', ['#012169', '#ffffff', '#e4002b']], CAD: ['$', ['#d80621', '#ffffff', '#d80621']], CHF: ['₣', ['#da291c', '#ffffff', '#da291c']], NZD: ['$', ['#012169', '#c8102e', '#ffffff']],
  CNH: ['¥', ['#de2910', '#ffde00', '#de2910']], SEK: ['kr', ['#006aa7', '#fecc00', '#006aa7']], NOK: ['kr', ['#ba0c2f', '#ffffff', '#00205b']], MXN: ['$', ['#006847', '#ffffff', '#ce1126']],
  PLN: ['zł', ['#ffffff', '#ffffff', '#dc143c']], ZAR: ['R', ['#007a4d', '#ffb612', '#de3831']], SGD: ['$', ['#ef3340', '#ffffff', '#ffffff']], HKD: ['$', ['#de2910', '#ffffff', '#de2910']],
};
const COMMOD = { XAU: ['Au', 'linear-gradient(135deg,#f5d77a,#b8872d)'], XAG: ['Ag', 'linear-gradient(135deg,#f0f0f3,#8e8e96)'], XPT: ['Pt', 'linear-gradient(135deg,#dfe7ee,#7d8a96)'], XPD: ['Pd', 'linear-gradient(135deg,#e5e1da,#8a8378)'] };
const INDEX_FLAG = { US: ['#b22234', '#ffffff', '#3c3b6e'], UK: ['#012169', '#ffffff', '#c8102e'], DE: ['#000000', '#dd0000', '#ffce00'], FR: ['#002395', '#ffffff', '#ed2939'], JP: ['#ffffff', '#bc002d', '#ffffff'],
  HK: ['#de2910', '#ffffff', '#de2910'], AU: ['#012169', '#ffffff', '#e4002b'], NL: ['#ae1c28', '#ffffff', '#21468b'], CH: ['#da291c', '#ffffff', '#da291c'], EU: ['#003399', '#ffcc00', '#003399'], ES: ['#aa151b', '#f1bf00', '#aa151b'] };

// Built-in list, shown straight away and kept if the live feeds are unreachable.
const FALLBACK = [
  ['R_100', 'Volatility 100 Index', 'synthetic_index'], ['R_75', 'Volatility 75 Index', 'synthetic_index'], ['R_50', 'Volatility 50 Index', 'synthetic_index'], ['R_25', 'Volatility 25 Index', 'synthetic_index'], ['R_10', 'Volatility 10 Index', 'synthetic_index'],
  ['1HZ100V', 'Volatility 100 (1s) Index', 'synthetic_index'], ['1HZ75V', 'Volatility 75 (1s) Index', 'synthetic_index'], ['BOOM1000', 'Boom 1000 Index', 'synthetic_index'], ['CRASH1000', 'Crash 1000 Index', 'synthetic_index'], ['JD50', 'Jump 50 Index', 'synthetic_index'], ['stpRNG', 'Step Index', 'synthetic_index'],
  ['frxEURUSD', 'EUR/USD', 'forex'], ['frxGBPUSD', 'GBP/USD', 'forex'], ['frxUSDJPY', 'USD/JPY', 'forex'], ['frxAUDUSD', 'AUD/USD', 'forex'], ['frxUSDCAD', 'USD/CAD', 'forex'], ['frxUSDCHF', 'USD/CHF', 'forex'], ['frxNZDUSD', 'NZD/USD', 'forex'], ['frxEURGBP', 'EUR/GBP', 'forex'], ['frxEURJPY', 'EUR/JPY', 'forex'], ['frxGBPJPY', 'GBP/JPY', 'forex'],
  ['frxXAUUSD', 'Gold/USD', 'commodities'], ['frxXAGUSD', 'Silver/USD', 'commodities'], ['frxXPTUSD', 'Platinum/USD', 'commodities'],
  ['OTC_SPC', 'US 500', 'indices'], ['OTC_NDX', 'US Tech 100', 'indices'], ['OTC_DJI', 'Wall Street 30', 'indices'], ['OTC_FTSE', 'UK 100', 'indices'], ['OTC_GDAXI', 'Germany 40', 'indices'], ['OTC_FCHI', 'France 40', 'indices'], ['OTC_N225', 'Japan 225', 'indices'], ['OTC_HSI', 'Hong Kong 50', 'indices'], ['OTC_AS51', 'Australia 200', 'indices'], ['OTC_SX5E', 'Euro 50', 'indices'], ['OTC_AEX', 'Netherlands 25', 'indices'], ['OTC_SSMI', 'Swiss 20', 'indices'],
];
const IDX_CC = { OTC_SPC: 'US', OTC_NDX: 'US', OTC_DJI: 'US', OTC_FTSE: 'UK', OTC_GDAXI: 'DE', OTC_FCHI: 'FR', OTC_N225: 'JP', OTC_HSI: 'HK', OTC_AS51: 'AU', OTC_SX5E: 'EU', OTC_AEX: 'NL', OTC_SSMI: 'CH', OTC_IBEX35: 'ES' };

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
// A currency as a round badge: its symbol on the colour of its main flag field.
const coin = (sym, cols) => `<i class="bd" style="background:${cols[0] === '#ffffff' ? cols[1] : cols[0]}">${esc(sym)}</i>`;
// Nexus's own icons (the CFDs set and the Binary set) wherever there is one — drawn as preloaded backgrounds so the
// scrolling strip never blinks; the lettered badges below stay as the fallback.
const IDX_EPIC = { OTC_SPC: 'US500', OTC_NDX: 'US100', OTC_DJI: 'US30', OTC_FTSE: 'UK100', OTC_GDAXI: 'DE40', OTC_FCHI: 'FR40', OTC_N225: 'J225', OTC_HSI: 'HK50', OTC_AS51: 'AU200', OTC_SX5E: 'EU50', OTC_AEX: 'NL25', OTC_SSMI: 'CH20', OTC_IBEX35: 'ES35' };
const kept = new Map();
const pic = (src) => { if (!kept.has(src)) { const im = new Image(); im.decoding = 'async'; im.src = src; im.decode?.().catch(() => {}); kept.set(src, im); } return `<i class="bd img" style="background-image:url(${src})"></i>`; };
function nexusIcon(sym, market, name) {
  if (market === 'synthetic_index') { const k = symKey(sym, name); return k ? pic(`/assets/binary/${k}.webp`) : null; }
  if (market === 'crypto') { const k = iconKey({ epic: `${sym}USD` }); return k ? pic(iconSrc(k)) : null; }
  if (market === 'forex' || market === 'commodities') { const k = iconKey({ epic: String(sym).replace(/^frx/, ''), name }); return k ? pic(iconSrc(k)) : null; }
  if (market === 'indices') { const k = iconKey({ epic: IDX_EPIC[sym] || '', name }); return k ? pic(iconSrc(k)) : null; }
  return null;
}
function badge(sym, market, name) {
  const own = nexusIcon(sym, market, name); if (own) return own;
  if (market === 'crypto') { const c = COINS.find((x) => x[0] === sym); return `<i class="bd" style="background:${c?.[3] || '#444'}">${esc(c?.[2] || sym[0])}</i>`; }
  if (market === 'forex' || market === 'commodities') {
    const m = /^frx([A-Z]{3})([A-Z]{3})$/.exec(sym);
    if (m && COMMOD[m[1]]) return `<i class="bd cm" style="background:${COMMOD[m[1]][1]}">${COMMOD[m[1]][0]}</i>`;
    if (m) { const a = CUR[m[1]], b = CUR[m[2]]; return `<i class="pair">${a ? coin(a[0], a[1]) : `<i class="bd">${m[1][0]}</i>`}${b ? coin(b[0], b[1]) : `<i class="bd">${m[2][0]}</i>`}</i>`; }
    if (/oil|brent|wti/i.test(name)) return '<i class="bd cm" style="background:#1d1d1f">🛢</i>';
    return `<i class="bd cm" style="background:linear-gradient(135deg,#f5d77a,#b8872d)">${esc(name.slice(0, 2))}</i>`;
  }
  if (market === 'indices') { const cc = IDX_CC[sym] || name.slice(0, 2).toUpperCase(), f = INDEX_FLAG[cc]; return `<i class="bd ix" style="background:${f ? (f[0] === '#ffffff' || f[0] === '#000000' ? f[1] : f[0]) : '#3a3a3c'}">${esc(cc)}</i>`; }
  // Synthetic indices: a little waveform.
  const up = /BOOM/.test(sym), dn = /CRASH/.test(sym);
  const path = up ? 'M2 12 L6 11 L9 12 L12 3 L14 10 L18 9' : dn ? 'M2 5 L6 6 L9 5 L12 14 L14 7 L18 8' : /JD|stp/.test(sym) ? 'M2 12 H6 V8 H10 V11 H14 V5 H18' : 'M2 10 C5 3 7 15 10 9 S15 4 18 8';
  return `<i class="bd syn"><svg viewBox="0 0 20 18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="${path}"/></svg></i>`;
}
const niceName = (name) => name.replace(/ Index$/, '').replace(/^Volatility /, 'Vol ');

export function mountTicker(el) {
  if (!el) return;
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const track = el.querySelector('.tk-track');
  const items = new Map(); // key → { html, price, chg, dec }
  const order = [];
  const add = (key, market, name) => { if (items.has(key)) return; items.set(key, { key, market, name }); order.push(key); };
  // Interleave the markets so the strip mixes them (crypto, forex, synthetics, indices...).
  const seed = () => {
    const groups = { synthetic_index: [], forex: [], commodities: [], indices: [] };
    for (const [s, n, m] of FALLBACK) groups[m].push([s, n, m]);
    const coins = COINS.map((c) => [c[0], c[1], 'crypto']);
    const lanes = [coins, groups.forex, groups.synthetic_index, groups.indices, groups.commodities];
    for (let i = 0; lanes.some((l) => l[i]); i++) for (const l of lanes) if (l[i]) add(l[i][0], l[i][2], l[i][1]);
  };
  seed();

  const row = (it) => `<span class="tk" data-k="${esc(it.key)}">${badge(it.key, it.market, it.name)}<b>${esc(it.market === 'crypto' ? it.key : niceName(it.name))}</b><em class="px">—</em><u class="ch"></u></span>`;
  const render = () => {
    const html = order.map((k) => row(items.get(k))).join('');
    track.innerHTML = html + html; // two copies → seamless loop
    const w = track.scrollWidth / 2;
    track.style.setProperty('--dur', `${Math.max(40, w / 55)}s`); // ~55 px per second
    for (const it of items.values()) if (it.price != null) paint(it, false);
  };
  const fmt = (v, dec) => (v >= 1000 ? v.toLocaleString('en-US', { minimumFractionDigits: Math.min(dec, 2), maximumFractionDigits: Math.min(dec, 2) }) : v.toFixed(dec));
  function paint(it, flash = true) {
    for (const node of track.querySelectorAll(`[data-k="${CSS.escape(it.key)}"]`)) {
      const px = node.querySelector('.px'), ch = node.querySelector('.ch');
      px.textContent = fmt(it.price, it.dec ?? 2);
      if (it.chg != null) { ch.textContent = `${it.chg >= 0 ? '▲' : '▼'} ${Math.abs(it.chg).toFixed(2)}%`; ch.className = `ch ${it.chg >= 0 ? 'up' : 'dn'}`; }
      else if (it.dir) { ch.textContent = it.dir > 0 ? '▲' : '▼'; ch.className = `ch ${it.dir > 0 ? 'up' : 'dn'}`; }
      if (flash && !reduce && it.dir) { px.classList.remove('fu', 'fd'); void px.offsetWidth; px.classList.add(it.dir > 0 ? 'fu' : 'fd'); }
    }
  }
  render();
  // Repaint prices at most a few times a second.
  const dirty = new Set();
  const update = (key, patch) => { const it = items.get(key); if (!it) return; if (patch.price != null && it.price != null) patch.dir = patch.price > it.price ? 1 : patch.price < it.price ? -1 : it.dir; Object.assign(it, patch); dirty.add(key); };
  setInterval(() => { if (document.hidden) return; for (const k of dirty) paint(items.get(k)); dirty.clear(); }, 400);

  // ---- Deriv: find what is open now, then stream ticks.
  (function deriv(retry = 0) {
    let ws; try { ws = new WebSocket(WS_PUBLIC); } catch { return; }
    let id = 1;
    ws.onopen = () => ws.send(JSON.stringify({ active_symbols: 'brief', req_id: id++ }));
    ws.onmessage = (ev) => {
      let m; try { m = JSON.parse(ev.data); } catch { return; }
      if (m.msg_type === 'active_symbols' && Array.isArray(m.active_symbols)) {
        const want = new Set(['synthetic_index', 'forex', 'indices', 'commodities']);
        const open = m.active_symbols.filter((s) => want.has(s.market) && s.exchange_is_open && !s.is_trading_suspended);
        let changed = false;
        for (const s of open) if (!items.has(s.symbol)) { add(s.symbol, s.market, s.display_name); changed = true; }
        if (changed) render();
        for (const s of open) ws.send(JSON.stringify({ ticks: s.symbol, subscribe: 1, req_id: id++ }));
      }
      if (m.msg_type === 'tick' && m.tick) {
        const dec = m.tick.pip_size != null ? Math.max(0, Math.round(-Math.log10(m.tick.pip_size))) : undefined;
        update(m.tick.symbol, { price: Number(m.tick.quote), ...(dec != null ? { dec: Math.min(dec, 5) } : {}) });
      }
    };
    ws.onclose = () => { if (retry < 5) setTimeout(() => deriv(retry + 1), 3000 * (retry + 1)); };
  })();

  // ---- Bybit: crypto perpetuals with 24-hour change.
  (function bybit(retry = 0) {
    let ws; try { ws = new WebSocket('wss://stream.bybit.com/v5/public/linear'); } catch { return; }
    ws.onopen = () => { ws.send(JSON.stringify({ op: 'subscribe', args: COINS.map((c) => `tickers.${c[0]}USDT`) })); ws._ping = setInterval(() => ws.readyState === 1 && ws.send('{"op":"ping"}'), 20000); };
    ws.onmessage = (ev) => {
      let m; try { m = JSON.parse(ev.data); } catch { return; }
      if (!m.topic?.startsWith('tickers.') || !m.data) return;
      const sym = m.topic.slice(8).replace(/USDT$/, ''), d = m.data, patch = {};
      if (d.lastPrice) { const p = Number(d.lastPrice); patch.price = p; patch.dec = p >= 100 ? 2 : p >= 1 ? 3 : p >= 0.01 ? 4 : 6; }
      if (d.price24hPcnt) patch.chg = Number(d.price24hPcnt) * 100;
      update(sym, patch);
    };
    ws.onclose = () => { clearInterval(ws._ping); if (retry < 5) setTimeout(() => bybit(retry + 1), 3000 * (retry + 1)); };
  })();
}
