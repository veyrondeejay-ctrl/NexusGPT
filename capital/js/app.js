import {latestForExport} from '/js/export-snapshot.js';
import {ask,dayKey,journal,sessions} from '/js/nexus-ui.js';
import {db} from '/js/db.js';
const notice=msg=>ask(msg,'notice');
import {bridge} from '/js/vps-bridge.js';
import {shared as vpsShared} from '/js/shared.js';
// Nexus Capital UI.
import { esc, download, stamp } from '/js/util.js';
import { log } from '/js/log.js';
import { CapEngine } from './engine.js?v=cfds-scalp-20260928';
import { KeepAlive } from '/js/keepalive.js';
import { mountLiveGuard } from '/js/live-guard.js';
import { iconKey, iconSrc } from './micons.js';
import { marketAvailability, marketRows } from './market-visibility.js';
import { MODES, STRATEGY_VERSION } from './shots.js';
import { features, ema, structure } from './ind.js';
import { health, dailyBreaker } from './risk.js';
import { fx } from '/js/fx.js';
import { mountPilot } from '/js/pilot.js';
import { VERSION } from './config.js';
import { turboStatus, installTurboSim } from '/js/turbo.js';
import { scrub, isAdmin } from '/js/role.js';
import { LatencyGauge } from '/js/latency-gauge.js';
import { sounds } from '/js/sound.js';
import { learningNote } from '/js/learn-note.js';
import { lessons } from '/js/lessons.js';
lessons.summary('cfds').catch(() => {});
addEventListener('nexus:learning', (e) => { if (e.detail.platform !== 'cfds') return; const n = learningNote(e.detail); toast(n.text, n.kind); });

const SIM = new URLSearchParams(location.search).has('sim');
if (SIM) installTurboSim();
let turboCfg = { configured: false };
turboStatus().then((t) => { turboCfg = t; E.turboCfg = t; dirty = true; });
const ORIGIN = { nexus: ['nexus', 'Nexus Engine'], 'nexus+jev': ['nj', 'Nexus + Jev'], 'nexus+groq': ['ng', 'Nexus + Groq'], 'nexus+gemini': ['ngem', 'Nexus + Gemini AI'], 'nexus+jev+groq': ['njg', 'Nexus + Jev + Groq'], 'nexus+jev+groq+gemini': ['trio', 'Nexus + Jev + Groq + Gemini AI'], jev: ['jev', 'Jev AI'], groq: ['groq', 'Groq AI'], gemini: ['gemini', 'Gemini AI'], 'jev+groq': ['duo', 'Jev + Groq'], 'jev+groq+gemini': ['trio', 'Jev + Groq + Gemini AI'], 'nexus+turbo': ['both', 'Nexus · AI-confirmed'], turbo: ['turbo', 'Turbo AI'] };
const originBadge = (o) => { const [c, l] = ORIGIN[o] || ORIGIN.nexus; return `<span class="origin ${c}"><i></i>${l}</span>`; };
const REVIEWER = { jev: 'Jev', groq: 'Groq', gemini: 'Gemini AI', 'jev+groq': 'Jev + Groq', 'jev+groq+gemini': 'Jev + Groq + Gemini AI' };
const AI_ICON = '<svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="5" y="5" width="14" height="14" rx="4"/><path d="M9 10.5h.01M15 10.5h.01M9 14.5c1.8 1.5 4.2 1.5 6 0M12 2v3M2 12h3M19 12h3"/></svg>';
const BRAIN = { both: 'Jev and Groq independently', trio: 'Jev, Groq and Gemini AI independently', jev: 'Jev only', groq: 'Groq only', gemini: 'Gemini AI only', split: 'Jev, Groq and Gemini AI separately' };
const exitTxt = (x) => (x.exitReason === 'AI_CLOSE' ? `closed by ${(ORIGIN[x.closedBy] || ['', 'AI'])[1]}${x.aiCloseWhy ? ` — ${x.aiCloseWhy}` : ''}` : (x.exitReason || '').replace(/_/g, ' ').toLowerCase());
const E = new CapEngine();
const vps=bridge('capital',()=>({account:E.signedIn?E.account?.accountId:null,environment:E.env,settings:E.s,release:()=>vpsShared.release()}),()=>{dirty=true;});
if(vps.enabled&&E.s.automation==='auto')E.saveSettings({automation:'signals'});
const liveGuardKeep = new KeepAlive(); liveGuardKeep.watchVisibility(); mountLiveGuard({ platform: 'cfds', keep: liveGuardKeep });
window.nexusCapital = E;
document.getElementById('gemini-key').textContent = isAdmin() ? 'Gemini AI' : 'AI 3';
const $ = (s) => document.querySelector(s);
let sel = null, tf = 'MINUTE_15', stab = 'shots', dtab = 'positions', dirty = true, serverVer = null, ticketDir = 1;
let view = 'trade', follow = true, followReason = 'Scanning markets', lastOpenedFollow = null, closingAll = false;
let mainZoom = 1;
const positionZoom = new Map();
const zoomStep = (value, action) => action === 'reset' ? 1 : Math.max(0.5, Math.min(4, Number((value * (action === 'in' ? 1.25 : 0.8)).toFixed(3))));
const zoomText = (value) => `${Number(value.toFixed(2))}×`;
try { follow = localStorage.getItem('nexus.cap.follow') !== '0'; } catch { /* */ }
const fmt = (x, d = 2) => (x == null || !Number.isFinite(Number(x)) ? '—' : Number(x).toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d }));
const money = (x) => fx.fmt(x); // USD, or KES for display (Engine → Show amounts in)
const dec = (epic) => E.markets.get(epic)?.decimals ?? (E.markets.get(epic)?.bid < 10 ? 5 : 2);
const px = (epic, x) => fmt(x, dec(epic));
const paint = (id, html) => { const el = document.getElementById(id); if (el && el.__h !== html) { el.innerHTML = scrub(html); el.__h = html; } };
// Cabin transitions: a panel glides in (and a soft whoosh) when you switch tab or market.
const glide = (id, sweep = false) => { const el = document.getElementById(id); if (!el) return; el.classList.remove('jet-in', 'jet-sweep'); void el.offsetWidth; el.classList.add(sweep ? 'jet-sweep' : 'jet-in'); sounds.play('nav'); };
const STATE_RANK = { PRIME: 0, ENTRY_ZONE: 1, WAIT_FOR_RETEST: 2, WAIT: 3, REJECT: 4, WATCH: 5, IDLE: 6, STALE: 7, CLOSED: 8, NO_DATA: 9 };
const REASON = {
  TIMEFRAME_CONFLICT: 'Timeframe conflict', REGIME_NOT_TRENDING: 'Market is ranging', PRICE_EXTENDED: 'Extended — waiting for retest', PULLBACK_TOO_DEEP: 'Pullback too deep',
  RR_TOO_LOW: 'R:R too low after spread', SPREAD_COST_TOO_HIGH: 'Spread too costly', SCORE_BELOW_THRESHOLD: 'Score below threshold', AWAITING_MOMENTUM_CONFIRMATION: 'Waiting for momentum',
  MAX_OPEN_POSITIONS: 'All slots used', DUPLICATE_EXPOSURE: 'Already in this market', ACCOUNT_MODE_NETTING_CONFLICT: 'Would net against open position', OPPOSING_POSITION_OPEN: 'Opposite position open',
  CORRELATED_EXPOSURE: 'Correlated exposure cap', REPEATED_FAILED_THESIS: 'Same thesis failed twice', DAILY_LOSS_LIMIT: 'Daily loss limit', STRATEGY_QUARANTINED: 'Strategy quarantined',
  MIN_SIZE_EXCEEDS_RISK: 'Min size exceeds risk', INSUFFICIENT_MARGIN: 'Not enough margin',
  MODE_DISABLED: 'Strategy is off',
};
const R = (x) => REASON[x] || String(x).replace(/_/g, ' ').toLowerCase();

// ---------------- look & feel helpers (display only)
// Generic round market badges — a symbol or initials on a coloured disc, never a brand logo.
const CUR = { EUR: ['€', '#3a66c9'], GBP: ['£', '#6b4fc4'], USD: ['$', '#2c8f66'], JPY: ['¥', '#c9404f'], AUD: ['A$', '#d9822b'], CAD: ['C$', '#b8343f'], CHF: ['₣', '#a8322c'], NZD: ['NZ$', '#2a8397'], CNH: ['¥', '#b73a33'], SEK: ['kr', '#2f6fb0'], NOK: ['kr', '#9c3040'], MXN: ['$', '#2d7a52'], ZAR: ['R', '#3d7a3a'] };
const CRY = { BTC: ['₿', '#f7931a'], ETH: ['Ξ', '#5b7be0'], SOL: ['S', '#7a4fd6'], XRP: ['X', '#3a4250'], LTC: ['Ł', '#5c7aa8'], DOGE: ['Ð', '#c2a633'], ADA: ['A', '#2f5bb5'], BNB: ['B', '#d6a622'], DOT: ['●', '#c8337a'] };
const DROP = '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M10 2.5c3 4 5 6.6 5 9.2a5 5 0 0 1-10 0c0-2.6 2-5.2 5-9.2Z" fill="currentColor"/></svg>';
const initials = (s) => String(s || '?').replace(/[^A-Za-z0-9 ]/g, ' ').split(/\s+/).filter(Boolean).map((w) => w[0]).join('').slice(0, 2).toUpperCase();
// Market icons: Nexus's own set when there is one (drawn as a preloaded background so the lists, which redraw every
// few seconds, never blink), otherwise the lettered badge.
const warmed = new Map();
function warm(k) { if (warmed.has(k)) return; const im = new Image(); im.decoding = 'async'; im.src = iconSrc(k); im.decode?.().catch(() => {}); warmed.set(k, im); }
function mIcon(m) {
  const k = iconKey(m);
  if (k) { warm(k); return `<span class="mic pic" style="background-image:url(${iconSrc(k)})" aria-hidden="true"></span>`; }
  const e = String(m?.epic || '').toUpperCase(); let t, c = '#4a5263', sz = '';
  if (m?.assetClass === 'CRYPTO') { const k = Object.keys(CRY).find((x) => e.startsWith(x)); [t, c] = k ? CRY[k] : [initials(m.name).slice(0, 1), '#8a6a3c']; }
  else if (m?.assetClass === 'FOREX') { [t, c] = CUR[e.slice(0, 3)] || [e.slice(0, 1), '#4a5263']; }
  else if (m?.assetClass === 'COMMODITIES') {
    if (/GOLD|XAU/.test(e)) [t, c] = ['Au', '#c3922a']; else if (/SILVER|XAG/.test(e)) [t, c] = ['Ag', '#7f8a97'];
    else if (/OIL|BRENT|WTI|CRUDE/.test(e)) [t, c] = [DROP, '#2e3239']; else if (/GAS/.test(e)) [t, c] = ['NG', '#2f6c8f']; else if (/COPPER/.test(e)) [t, c] = ['Cu', '#b8683a'];
    else [t, c] = [initials(m.name), '#7a5a3a'];
  } else if (m?.assetClass === 'INDICES') { t = e.replace(/[^A-Z0-9]/g, '').slice(0, 5); c = /^US/.test(e) ? '#2d5596' : /^DE/.test(e) ? '#9a7a22' : /^UK|^FTSE/.test(e) ? '#8b2d3a' : /^J/.test(e) ? '#a8322c' : '#3a4a66'; }
  else t = initials(m?.name || e);
  if (String(t).length > 3 && !String(t).startsWith('<')) sz = ' xs'; else if (String(t).length > 1 && !String(t).startsWith('<')) sz = ' sm';
  return `<span class="mic${sz}" style="--c:${c}" aria-hidden="true">${t}</span>`;
}
const STAR = '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="m10 2.8 2.2 4.5 5 .7-3.6 3.5.9 4.9L10 14.1l-4.5 2.3.9-4.9L2.8 8l5-.7Z"/></svg>';
let favs = new Set();
try { favs = new Set(JSON.parse(localStorage.getItem('nexus.cap.fav') || '[]')); } catch { /* private mode */ }
const saveFavs = () => { try { localStorage.setItem('nexus.cap.fav', JSON.stringify([...favs])); } catch { /* */ } };
const starBtn = (epic) => `<button class="star ${favs.has(epic) ? 'on' : ''}" data-fav="${esc(epic)}" type="button" aria-label="${favs.has(epic) ? 'Remove from' : 'Add to'} favourites" aria-pressed="${favs.has(epic)}">${STAR}</button>`;
let wcat = '', wavail = 'all';
// Recent mid prices per market (fallback for sparklines until candles arrive).
const ticks = new Map();
E.on('quotes', () => { for (const m of E.markets.values()) { if (!Number.isFinite(m.bid) || !Number.isFinite(m.ask)) continue; const a = ticks.get(m.epic) || []; a.push((m.bid + m.ask) / 2); if (a.length > 30) a.shift(); ticks.set(m.epic, a); } });
function spark(epic, chg) {
  const c = E.candles.get(`${epic}|MINUTE_15`) || E.candles.get(`${epic}|MINUTE_5`) || E.candles.get(`${epic}|MINUTE`);
  const d = c && c.length >= 8 ? c.slice(-30).map((x) => x.c) : ticks.get(epic);
  if (!d || d.length < 2) return '<svg class="spark" viewBox="0 0 56 18"></svg>';
  const mn = Math.min(...d), mx = Math.max(...d), r = mx - mn || 1;
  const pts = d.map((v, i) => `${((i / (d.length - 1)) * 56).toFixed(1)},${(16.5 - ((v - mn) / r) * 15).toFixed(1)}`).join(' ');
  return `<svg class="spark ${(Number.isFinite(chg) && chg !== 0 ? chg > 0 : d.at(-1) >= d[0]) ? 'up' : 'down'}" viewBox="0 0 56 18" preserveAspectRatio="none" aria-hidden="true"><polyline points="${pts}"/></svg>`;
}
// Short-lived classes (price flash, new card) that survive re-renders until they have played.
const flashes = new Map(), lastSeen = new Map();
function flash(key, v) {
  const p = lastSeen.get(key); lastSeen.set(key, v);
  if (p != null && v != null && p !== v) flashes.set(key, { cls: v > p ? 'fl-up' : 'fl-dn', until: Date.now() + 900 });
  const f = flashes.get(key); if (f && f.until > Date.now()) return ` ${f.cls}`; flashes.delete(key); return '';
}
const stateSince = new Map(), seenShot = new Map();
const ago = (t) => { const s = Math.max(0, Math.round((Date.now() - t) / 1000)); return s < 10 ? 'just now' : s < 60 ? `${s}s ago` : s < 3600 ? `${Math.floor(s / 60)}m ago` : `${Math.floor(s / 3600)}h ago`; };
function selectMarket(epic) {
  if (!epic || sel === epic) return;
  sel = epic; E.chartEpic = epic; E.refreshCandles(); dirty = true;
}
function followChart() {
  if (!follow || !E.signedIn || (!E.markets.size && !E.positions.length)) return;
  const now = Date.now(), slot = Math.floor(now / 15000);
  const open = [...new Set(E.positions.map((p) => p.epic))];
  const shots = [...E.shots.values()].filter((s) => E.markets.get(s.epic)?.status === 'TRADEABLE' && ['PRIME', 'ENTRY_ZONE', 'WAIT_FOR_RETEST'].includes(s.state))
    .sort((a, b) => (STATE_RANK[a.state] - STATE_RANK[b.state]) || ((b.score || 0) - (a.score || 0)));
  const checking = [...new Set(shots.map((s) => s.epic))].filter((e) => !open.includes(e)).slice(0, 2);
  let epic;
  if (open.length) {
    epic = lastOpenedFollow && now - lastOpenedFollow.at < 15000 && open.includes(lastOpenedFollow.epic) ? lastOpenedFollow.epic : [...open, ...checking][slot % (open.length + checking.length)];
    followReason = open.includes(epic) ? `${open.length} open market${open.length === 1 ? '' : 's'} · following ${epic}` : `Nexus checking ${epic} · ${open.length} open`;
  } else {
    const choices = [...new Set(shots.map((s) => s.epic))];
    if (choices.length) { epic = choices[slot % Math.min(choices.length, 4)]; followReason = `Nexus checking ${epic}`; }
    else { const markets = [...E.markets.values()].filter((m) => m.status === 'TRADEABLE'); epic = markets[slot % markets.length]?.epic; followReason = epic ? `Scanning ${epic}` : 'Waiting for open markets'; }
  }
  selectMarket(epic);
}
function showView(next) {
  if (!['trade', 'open', 'stats'].includes(next)) return;
  if (next !== 'trade' || dtab !== 'activity') { window.__capLatencyGauge?.stop(); window.__capLatencyActive = false; }
  view = next;
  $('#desk').hidden = next !== 'trade'; $('#open-page').hidden = next !== 'open'; $('#stats-page').hidden = next !== 'stats';
  document.querySelectorAll('[data-view]').forEach((b) => b.classList.toggle('on', b.dataset.view === next));
  dirty = true;
}
let lastScan = 0;
E.on('quotes', () => { lastScan = Date.now(); });
// Sliding underline under the active tab.
function ink(id) { const t = document.getElementById(id), b = t?.querySelector('button.on'), i = t?.querySelector('.ink'); if (!i) return; if (!b || !b.offsetWidth) { i.style.opacity = 0; return; } i.style.opacity = 1; i.style.width = `${b.offsetWidth}px`; i.style.transform = `translateX(${b.offsetLeft}px)`; }

function toast(msg, kind = '') { const t = document.createElement('div'); t.className = `toast ${kind}`; t.textContent = scrub(msg); $('#toasts').append(t); setTimeout(() => t.remove(), 5000); }
async function confirmType(text, word) { return (await ask(`${text}\n\nType ${word} to continue.`, "input"))?.trim().toUpperCase() === word; }

// ---------------- login
function renderLogin() {
  if (E.signedIn) { $('#login').innerHTML = ''; return; }
  let env = 'demo';
  $('#login').innerHTML = `<div class="overlay"><form class="login" id="lf" autocomplete="off">
    <div class="lg-brand"><img src="/assets/engine-icon.webp" alt=""><span><b>Nexus</b> CFDs Trader</span></div><h1>Connect Capital.com</h1><p>Your API key and password go to Nexus's server once and are kept encrypted in a secure cookie — never stored in this page.</p>
    <div class="seg"><button type="button" data-env="demo" class="on">DEMO</button><button type="button" data-env="live">LIVE</button></div>
    <div class="field"><label>Capital.com login (email)</label><input class="input" name="identifier" autocomplete="username" required></div>
    <div class="field"><label>API key</label><input class="input mono" name="apiKey" required></div>
    <div class="field"><label>API key password (the custom password set when creating the key)</label><input class="input" type="password" name="password" autocomplete="current-password" required></div>
    <label class="check"><input type="checkbox" name="remember" checked> Stay signed in on this device (30 days)</label>
    <p style="margin:12px 0">Create a key in Capital.com → Settings → API integrations (2FA required). Start on Demo.</p>
    <button class="btn primary" style="width:100%" type="submit">Connect</button><div id="lerr" class="down" style="margin-top:8px"></div></form></div>`;
  $('#lf').onclick = (e) => { const b = e.target.closest('[data-env]'); if (!b) return; env = b.dataset.env; $('#lf').querySelectorAll('[data-env]').forEach((x) => x.classList.toggle('on', x === b)); };
  $('#lf').onsubmit = async (e) => {
    e.preventDefault(); const f = new FormData(e.target);
    if (env === 'live' && !(await confirmType('Connect a LIVE Capital.com account? Real money.', 'LIVE'))) return;
    const btn = e.target.querySelector('[type=submit]'); btn.disabled = true; btn.textContent = 'Connecting…'; $('#lerr').textContent = '';
    try { await E.login({ env, identifier: f.get('identifier'), apiKey: f.get('apiKey'), password: f.get('password'), remember: f.get('remember') === 'on' }); renderLogin(); dirty = true; }
    catch (err) { $('#lerr').textContent = err.message; btn.disabled = false; btn.textContent = 'Connect'; }
  };
}

// ---------------- top bar
function topbar() {
  const s = E.summary();
  $('#env').className = `env ${E.env || ''}`; $('#env').textContent = SIM ? 'SIMULATOR' : (E.env || '—').toUpperCase();
  $('#display-ccy').value = fx.ccy;
  const m = [['Balance', money(s.balance)], ['Equity', money(s.equity)], ['P/L', `<span class="${s.pl > 0 ? 'up' : s.pl < 0 ? 'down' : ''}">${money(s.pl)}</span>`], ['Available', money(s.available)], ['Open risk', money(s.openRisk)], ['Positions', `${s.open}/${E.positionLimit('SCALP')}`]];
  paint('metrics', m.map(([k, v]) => `<div class="m"><span>${k}</span><b>${v}</b></div>`).join(''));
  document.querySelectorAll('[data-auto]').forEach((b) => b.classList.toggle('on', b.dataset.auto === (vps.running?'auto':E.s.automation)));
  const ab = $('#ai'), aiOn = E.reviewOn(); ab.classList.toggle('on', aiOn); ab.textContent = aiOn ? 'AI On' : 'AI Off';
  ab.title = scrub(aiOn ? `AI reviewer ON: ${BRAIN[E.brain()] || 'the AI'} checks every Nexus trade before it opens${E.s.automation === 'signals' ? ' (Signals mode: nothing is placed, so nothing to review)' : ''}` : 'AI reviewer OFF: Nexus trades on its own');
  const tb = $('#turbo'); tb.classList.toggle('on', !!E.s.turbo && turboCfg.configured); tb.classList.toggle('off-cfg', !turboCfg.configured);
  tb.innerHTML = `${AI_ICON}<span>${scrub(E.s.turbo ? (({ both: 'Jev + Groq', trio: 'Jev + Groq + Gemini AI', jev: 'Jev', groq: 'Groq', gemini: 'Gemini AI', split: 'Jev ∥ Groq ∥ Gemini AI' })[E.brain()] || 'Turbo AI') : 'Turbo AI')}</span>`;
  tb.title = scrub(turboCfg.configured ? `Turbo AI — ${E.s.turbo ? `ON: ${BRAIN[E.brain()] || ''} open and close trades (every order still passes the risk engine)` : 'OFF: Nexus trades by its own rules'}` : 'Turbo AI is not available right now');
  paint('status', `<span class="pill"><span class="dot ${E.signedIn ? 'on' : 'bad'}"></span>${E.signedIn ? 'Broker linked' : 'Not linked'}</span><span class="pill">Shots ${s.prime} prime · ${s.zone} zone</span>`);
  const b = [];
  if (SIM) b.push('<div class="b info"><b>Simulator</b> Nothing touches Capital.com — fake markets for testing.</div>');
  if (E.env === 'live') b.push(`<div class="b live"><b>LIVE ACCOUNT</b> Real money. Automation: ${E.s.automation.toUpperCase()}.</div>`);
  if (serverVer && serverVer.capital !== VERSION) b.push(`<div class="b warn">A newer version (v${esc(serverVer.capital)}) is deployed — <a href="" style="color:inherit"><b>refresh</b></a> to load it.</div>`);
  paint('banner', b.join(''));
}

// ---------------- watchlist
function watchlist() {
  const f = ($('#wsearch').value || '').toLowerCase();
  const all = [...E.markets.values()];
  if (!sel && all.length) { sel = (all.find(m => marketAvailability(m).key === 'open') || all[0]).epic; E.chartEpic = sel; }
  const { rows, counts } = marketRows(all, { search: f, category: wcat, availability: wavail, favourites: favs });
  document.querySelectorAll('[data-wavail]').forEach(b => {
    const key = b.dataset.wavail;
    const label = { all: 'All', open: 'Open', closed: 'Closed', unavailable: 'Other' }[key];
    b.textContent = label + ' ' + counts[key];
    b.classList.toggle('on', key === wavail);
    b.setAttribute('aria-pressed', String(key === wavail));
  });
  paint('watchlist', rows.map((m) => {
    const shots = Object.keys(MODES).map((k) => E.shots.get(`${m.epic}|${k}`)).filter(Boolean).sort((a, b) => STATE_RANK[a.state] - STATE_RANK[b.state]);
    const best = shots[0];
    const availability = marketAvailability(m);
    const badge = availability.key === 'open' && best && STATE_RANK[best.state] <= 3 ? `<span class="badge ${best.state}">${best.state === 'WAIT_FOR_RETEST' ? 'RETEST' : best.state.replace('_', ' ')}</span>` : '';
    return `<div class="wrow market-${availability.key} ${m.epic === sel ? 'sel' : ''}" data-epic="${esc(m.epic)}">${starBtn(m.epic)}${mIcon(m)}<div class="nm"><b>${esc(m.name)}${badge}</b><span>${esc(m.epic)} · <strong class="market-state">${esc(availability.label)}</strong></span></div>
      <span class="num sell${availability.key === 'open' ? flash(`b|${m.epic}`, m.bid) : ''}">${px(m.epic, m.bid)}</span><span class="num buy${availability.key === 'open' ? flash(`a|${m.epic}`, m.ask) : ''}">${px(m.epic, m.ask)}</span><div class="chg"><span class="num ${m.change > 0 ? 'up' : m.change < 0 ? 'down' : ''}">${m.change == null ? '—' : `${m.change > 0 ? '+' : ''}${fmt(m.change)}%`}</span>${spark(m.epic, m.change)}</div></div>`;
  }).join('') || (all.length ? '<div class="empty">No markets match</div>' : '<div class="empty">Connect Capital.com to load markets</div>'));
}

// ---------------- market header, chart, prime strip
function mhead() {
  const p = E.positions.find((x) => x.epic === sel);
  const m = E.markets.get(sel) || (p && { epic: p.epic, name: p.name || p.epic, assetClass: 'OPEN TRADE', bid: p.bid, ask: p.ask, status: 'TRADEABLE' });
  if (!m) { paint('mhead', ''); return; }
  const spread = m.ask - m.bid;
  const chAbs = Number.isFinite(m.change) && Number.isFinite(m.bid) ? m.bid - m.bid / (1 + m.change / 100) : null;
  const cc = m.change > 0 ? 'up' : m.change < 0 ? 'down' : '';
  paint('mhead', `<div class="mh-id">${mIcon(m)}<div class="mh-nm"><h2>${esc(m.name)}${starBtn(m.epic)}</h2><div class="sub">${esc(m.epic)} · ${esc(m.assetClass)}<span class="sep"> · </span>${m.status === 'TRADEABLE' ? '<span class="open"><i></i>Market open</span>' : `<span class="warn">${esc(m.status || '')}</span>`}</div></div></div>
    <div class="mh-px"><b class="num${flash(`h|${m.epic}`, m.bid)}">${px(m.epic, m.bid)}</b>${m.change == null ? '' : `<span class="num ${cc}">${chAbs == null ? '' : `${chAbs > 0 ? '+' : chAbs < 0 ? '−' : ''}${px(m.epic, Math.abs(chAbs))} `}(${m.change > 0 ? '+' : ''}${fmt(m.change)}%)</span>`}</div>
    <div class="tradebtns"><button class="tb sell" data-quick="-1" type="button"><span>SELL</span><b>${px(m.epic, m.bid)}</b></button><span class="spreadpill" title="Spread">${px(m.epic, spread)}</span><button class="tb buy" data-quick="1" type="button"><span>BUY</span><b>${px(m.epic, m.ask)}</b></button></div>`);
  paint('tfbar', ['MINUTE', 'MINUTE_5', 'MINUTE_15', 'HOUR', 'HOUR_4'].map((r) => `<button class="${r === tf ? 'on' : ''}" data-tf="${r}" type="button">${{ MINUTE: '1m', MINUTE_5: '5m', MINUTE_15: '15m', HOUR: '1h', HOUR_4: '4h' }[r]}</button>`).join('')
    + `<button class="nx-lines ${linesOn ? 'on' : ''}" data-lines type="button" title="Show Nexus structure and recorded AI decisions on this chart">Analysis lines</button>`);
}
// ---- Chart: live candles + Nexus's own analysis drawn on top (structure, key levels, entry zone, the plan).
let linesOn = true; try { linesOn = localStorage.getItem('nexus.cap.lines') !== '0'; } catch { /* */ }
const CH = { sig: '', drawAt: 0, key: '', shown: null, from: null, to: null, moveAt: 0 };
const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
function chart() {
  const cv = $('#chart'); let c = E.candles.get(`${sel}|${tf}`);
  const dpr = devicePixelRatio || 1, W = cv.clientWidth, H = cv.clientHeight;
  if (!W || !H) return;
  if (cv.width !== Math.round(W * dpr) || cv.height !== Math.round(H * dpr)) { cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr); }
  const g = cv.getContext('2d'); g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, W, H);
  if (!c || c.length < 5) { g.fillStyle = '#6e6a64'; g.font = '13px Inter, system-ui, sans-serif'; g.fillText(E.signedIn ? 'Loading candles…' : 'Connect Capital.com to see live charts', 20, H / 2); paint('legend', ''); return; }
  const market = E.markets.get(sel) || E.positions.find((p) => p.epic === sel && Number.isFinite(p.bid) && Number.isFinite(p.ask));
  const quoteFresh = (market?.status == null || market.status === 'TRADEABLE') && Date.now() - market.at < 15000;
  const candleFresh = Date.now() - c.at(-1).t < 2 * 60000 + ({ MINUTE: 60000, MINUTE_5: 300000, MINUTE_15: 900000, HOUR: 3600000, HOUR_4: 14400000 }[tf] || 0);
  const now = performance.now(), key = `${sel}|${tf}`, liveC = c.at(-1).c;
  if (CH.key !== key) { CH.key = key; CH.shown = CH.from = CH.to = liveC; CH.sig = ''; }
  else if (liveC !== CH.to) { CH.from = CH.shown ?? liveC; CH.to = liveC; CH.moveAt = now; }
  const ek = reduceMotion ? 1 : Math.min(1, (now - CH.moveAt) / 650), ez = 1 - (1 - ek) ** 3;
  CH.shown = CH.from + (CH.to - CH.from) * ez;
  c = c.slice(); c[c.length - 1] = { ...c.at(-1), c: CH.shown, h: Math.max(c.at(-1).h, CH.shown), l: Math.min(c.at(-1).l, CH.shown) };
  const AX = W < 520 ? 74 : 86; // right price axis
  const defaultCount = Math.max(30, Math.floor((W - AX - 10) / 7));
  const data = c.slice(-Math.min(300, Math.max(12, Math.round(defaultCount / mainZoom))));
  const shot = [...Object.keys(MODES)].map((k) => E.shots.get(`${sel}|${k}`)).find((s) => s && ['PRIME', 'ENTRY_ZONE', 'REJECT'].includes(s.state) && s.entry);
  const pos = E.positions.find((p) => p.epic === sel);
  const UP = '#1fbf8f', DN = '#f0535a', AMB = '#f0a64b';
  const lines = [];
  if (pos) { lines.push(['Entry', pos.level, AMB]); if (pos.stopLevel) lines.push(['SL', pos.stopLevel, DN]); if (pos.profitLevel) lines.push(['TP', pos.profitLevel, UP]); }
  else if (shot) { lines.push(['Entry', shot.entry, AMB], ['SL', shot.stop, DN], ['TP1', shot.tp1, UP], ['TP2', shot.tp2, UP]); }
  const vals = data.flatMap((x) => [x.h, x.l]).concat(lines.map((l) => l[1]).filter(Number.isFinite));
  let mn = Math.min(...vals), mx = Math.max(...vals); const pad = (mx - mn) * 0.08 || 1; mn -= pad; mx += pad;
  const left = 8, right = W - AX, top = 12, bot = H - 24, cw = (right - left) / data.length;
  const Y = (v) => bot - ((v - mn) / (mx - mn)) * (bot - top);
  const MONO = `${W < 520 ? 10 : 10.5}px "JetBrains Mono", ui-monospace, monospace`;
  const tag = (x, y, w, bg, fg, text, bold) => { g.fillStyle = bg; g.beginPath(); if (g.roundRect) g.roundRect(x, y - 9, w, 18, 4); else g.rect(x, y - 9, w, 18); g.fill(); g.fillStyle = fg; g.font = `${bold ? 600 : 500} ${MONO}`; g.fillText(text, x + 6, y + 3.5); };
  g.lineWidth = 1; g.font = MONO; const axisLab = [];
  for (let i = 0; i <= 5; i++) { const v = mn + ((mx - mn) * i) / 5, y = Math.round(Y(v)) + 0.5; g.strokeStyle = 'rgba(255,255,255,.045)'; g.beginPath(); g.moveTo(left, y); g.lineTo(right, y); g.stroke(); axisLab.push([v, y]); }
  g.strokeStyle = 'rgba(255,255,255,.07)'; g.beginPath(); g.moveTo(right + 0.5, top - 6); g.lineTo(right + 0.5, bot); g.lineTo(left, bot); g.stroke();
  // time labels
  const span = (data.at(-1).t - data[0].t) || 1, days = span > 36 * 3600e3;
  const nLab = Math.max(2, Math.floor((right - left) / 110));
  g.fillStyle = '#6e6a64'; g.font = MONO;
  for (let k = 0; k < nLab; k++) {
    const i = Math.round(((k + 0.5) / nLab) * (data.length - 1)), d = new Date(data[i].t);
    const s = days ? d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }) : d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', hour12: false });
    const x = left + i * cw + cw / 2; g.fillText(s, x - g.measureText(s).width / 2, bot + 16);
  }
  data.forEach((x, i) => {
    const cx = left + i * cw + cw / 2, upc = x.c >= x.o; g.strokeStyle = g.fillStyle = upc ? UP : DN;
    g.beginPath(); g.moveTo(cx, Y(x.h)); g.lineTo(cx, Y(x.l)); g.stroke();
    const y1 = Y(Math.max(x.o, x.c)), y2 = Y(Math.min(x.o, x.c)); g.fillRect(cx - Math.max(1, cw * 0.32), y1, Math.max(2, cw * 0.64), Math.max(1, y2 - y1));
  });
  const closes = c.map((x) => x.c), off = c.length - data.length, emaLast = {};
  for (const [n, col] of [[20, AMB], [50, '#8a95a0']]) { const all = ema(closes, n); emaLast[n] = all.at(-1); const e = all.slice(off); g.strokeStyle = col; g.lineWidth = 1.4; g.beginPath(); e.forEach((v, i) => { const x = left + i * cw + cw / 2; i ? g.lineTo(x, Y(v)) : g.moveTo(x, Y(v)); }); g.stroke(); }
  g.lineWidth = 1;
  if (linesOn) nexusLines(g, { c, data, off, left, right, top, bot, cw, Y, W, now, MONO });
  if (linesOn) aiMarks(g, { data, left, right, top, bot, cw, Y, MONO });
  const last = c.at(-1).c, ly = Y(last);
  const tagYs = lines.filter((l) => Number.isFinite(l[1])).map((l) => Y(l[1])).concat(ly);
  g.font = MONO; g.fillStyle = '#6e6a64';
  for (const [v, y] of axisLab) if (tagYs.every((t) => Math.abs(t - y) > 20)) g.fillText(fmt(v, dec(sel)), right + 8, y + 3.5);
  g.setLineDash([2, 3]); g.strokeStyle = 'rgba(243,207,148,.45)'; g.beginPath(); g.moveTo(left, ly); g.lineTo(right, ly); g.stroke();
  // Price tags on the axis: nudge apart so they never overlap (the dashed line stays at the true price).
  const tags = lines.filter((l) => Number.isFinite(l[1])).map(([lab, v, col]) => ({ lab, v, col, y: Y(v), ty: Y(v) })).concat([{ cur: true, v: last, y: ly, ty: ly }]).sort((a, b) => a.y - b.y);
  for (let i = 1; i < tags.length; i++) if (tags[i].ty - tags[i - 1].ty < 19) tags[i].ty = tags[i - 1].ty + 19;
  const over = tags.length ? tags.at(-1).ty - (bot + 4) : 0; if (over > 0) tags.forEach((t) => { t.ty -= over; });
  g.setLineDash([5, 4]);
  for (const t of tags) {
    if (t.cur) continue; g.strokeStyle = t.col; g.globalAlpha = 0.8; g.beginPath(); g.moveTo(left, t.y); g.lineTo(right, t.y); g.stroke(); g.globalAlpha = 1;
  }
  g.setLineDash([]);
  for (const t of tags) {
    if (t.cur) { tag(right + 2, t.ty, AX - 4, '#f3cf94', '#1d1206', fmt(last, dec(sel)), true); continue; }
    g.font = `600 ${MONO}`; const lw = g.measureText(t.lab).width + 12;
    tag(right - lw - 3, t.ty, lw, t.col, '#0b0c0f', t.lab, true); tag(right + 2, t.ty, AX - 4, t.col, '#0b0c0f', fmt(t.v, dec(sel)), false);
  }
  if (quoteFresh && candleFresh) { // pulse only when a current quote and forming candle exist
    const lx = left + (data.length - 1) * cw + cw / 2, ph = reduceMotion ? 0.5 : (now % 1600) / 1600;
    g.strokeStyle = `rgba(243,207,148,${0.6 * (1 - ph)})`; g.lineWidth = 1.5; g.beginPath(); g.arc(lx, ly, 3 + ph * 9, 0, Math.PI * 2); g.stroke();
    g.fillStyle = '#f3cf94'; g.beginPath(); g.arc(lx, ly, 2.6, 0, Math.PI * 2); g.fill(); g.lineWidth = 1;
  }
  const f = c.length > 60 ? features(c) : null;
  const feed = !E.signedIn ? 'Offline' : market?.status && market.status !== 'TRADEABLE' ? 'Market closed' : !quoteFresh ? 'Quote delayed' : !candleFresh ? 'Candles updating' : 'Live';
  paint('legend', (f ? `<span><i style="color:#f0a64b">EMA20</i>${fmt(emaLast[20], dec(sel))}</span><span><i style="color:#8a95a0">EMA50</i>${fmt(emaLast[50], dec(sel))}</span><span><i>RSI</i>${fmt(f.rsi, 1)}</span><span><i>ATR</i>${fmt(f.atr, dec(sel))}</span><span class="rg">${esc(f.regime)}</span>` : '') + `<span title="Last candle: ${esc(new Date(c.at(-1).t).toLocaleString())}">${feed}</span>`);
}
// Mark recorded AI decisions and broker-confirmed trades, never hypothetical AI activity.
function aiMarks(g, { data, left, right, top, bot, cw, Y, MONO }) {
  const start = data[0].t, end = data.at(-1).t + (data.at(-1).t - data.at(-2).t || 60000);
  const events = [];
  for (const t of E.trades) {
    if (t.epic !== sel) continue;
    if (t.openedAt >= start && t.openedAt < end) events.push({ at: t.openedAt, price: t.entry, label: `${(ORIGIN[t.origin] || ORIGIN.nexus)[1]} ${t.dir > 0 ? 'BUY' : 'SELL'}`, col: '#f3cf94' });
    if (t.closedAt >= start && t.closedAt < end && t.closedBy) events.push({ at: t.closedAt, price: t.entry, label: `${(ORIGIN[t.closedBy] || ['', t.closedBy])[1]} CLOSE`, col: '#f0535a' });
  }
  const colors = { nexus: '#34d399', jev: '#f59e0b', groq: '#38bdf8', gemini: '#ab8cff' };
  const names = { nexus: 'NEXUS', jev: 'JEV', groq: 'GROQ', gemini: isAdmin() ? 'GEMINI' : 'AI 3' };
  for (const v of E.analysisEvents) {
    if (v.epic !== sel || v.at < start || v.at >= end) continue;
    events.push({ at: v.at, price: v.price, label: `${names[v.by] || scrub(v.by || 'AI').toUpperCase()} ${v.action}`, col: colors[v.by] || '#a78bfa' });
  }
  events.sort((a, b) => a.at - b.at);
  g.save(); g.beginPath(); g.rect(left, top, right - left, bot - top); g.clip();
  const placed = [];
  for (const e of events.slice(-18)) {
    let i = data.findIndex((x, j) => e.at >= x.t && (j === data.length - 1 || e.at < data[j + 1].t));
    if (i < 0) continue;
    const x = left + (i + .5) * cw, y = Number.isFinite(e.price) ? Y(e.price) : Y(data[i].c);
    g.strokeStyle = e.col; g.globalAlpha = .65; g.setLineDash([2, 3]); g.beginPath(); g.moveTo(x, top + 18); g.lineTo(x, bot); g.stroke(); g.setLineDash([]); g.globalAlpha = 1;
    g.fillStyle = e.col; g.beginPath(); g.arc(x, y, 3.5, 0, Math.PI * 2); g.fill();
    e.label = scrub(e.label);
    g.font = `600 ${MONO}`; const w = g.measureText(e.label).width;
    const tx = Math.max(left + 3, Math.min(right - w - 3, x - w / 2));
    let ty = Math.max(top + 40, Math.min(bot - 5, y - 20));
    for (let k = 0; k < 5 && placed.some(p => Math.abs(p.y - ty) < 14 && tx < p.x + p.w + 5 && tx + w + 5 > p.x); k++) ty = Math.min(bot - 5, ty + 16);
    placed.push({ x: tx, y: ty, w });
    g.fillText(e.label, tx, ty);
  }
  g.restore();
}
function renderOpenCharts() {
  const positions = E.positions;
  const active = new Set(positions.map((p) => p.dealId));
  for (const id of positionZoom.keys()) if (!active.has(id)) positionZoom.delete(id);
  $('#open-summary').textContent = `${positions.length} open position${positions.length === 1 ? '' : 's'}`;
  const sig = positions.map((p) => p.dealId).join('|'), grid = $('#open-cards');
  if (grid.__sig !== sig) {
    grid.__sig = sig;
    grid.innerHTML = positions.length ? scrub(positions.map((p) => `<article class="open-card" data-position="${esc(p.dealId)}">
      <div class="open-card-head"><strong>${esc(p.name || p.epic)}</strong><span class="${p.dir > 0 ? 'up' : 'down'}">${p.dir > 0 ? 'BUY' : 'SELL'}</span><span class="oc-pl"></span></div>
      <div class="oc-meta"></div><div class="open-chart-tools"><span>Live chart · 15m</span><div class="chart-zoom" role="group" aria-label="Zoom chart for ${esc(p.name || p.epic)}"><button data-open-zoom="out" data-deal="${esc(p.dealId)}" type="button" aria-label="Zoom out">−</button><button data-open-zoom="reset" data-deal="${esc(p.dealId)}" type="button" aria-label="Reset zoom"><span class="oc-zoom-label">1×</span></button><button data-open-zoom="in" data-deal="${esc(p.dealId)}" type="button" aria-label="Zoom in">+</button></div></div><canvas aria-label="Live chart for ${esc(p.name || p.epic)}"></canvas>
      <div class="open-card-foot"><span>${originBadge(E.plans.get(p.dealId)?.origin || 'nexus')}</span><button class="btn sm" data-close="${esc(p.dealId)}" type="button">Close trade</button></div>
    </article>`).join('')) : '<div class="empty-state"><b>No open trades</b><span>Charts appear here when Capital.com confirms a position, and disappear after it closes.</span></div>';
  }
  for (const p of positions) {
    const card = [...grid.querySelectorAll('[data-position]')].find((el) => el.dataset.position === p.dealId);
    if (!card) continue;
    const pl = card.querySelector('.oc-pl'); pl.textContent = money(p.upl); pl.className = `oc-pl ${p.upl > 0 ? 'up' : p.upl < 0 ? 'down' : ''}`;
    card.querySelector('.oc-meta').textContent = `Entry ${px(p.epic, p.level)} · Stop ${px(p.epic, p.stopLevel)} · Target ${px(p.epic, p.profitLevel)} · Now ${px(p.epic, p.dir > 0 ? p.bid : p.ask)}`;
    card.querySelector('.oc-zoom-label').textContent = zoomText(positionZoom.get(p.dealId) || 1);
    drawPositionChart(card.querySelector('canvas'), p);
  }
}
function drawPositionChart(cv, p) {
  const W = cv.clientWidth, H = cv.clientHeight, dpr = devicePixelRatio || 1;
  if (!W || !H) return;
  if (cv.width !== Math.round(W * dpr) || cv.height !== Math.round(H * dpr)) { cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr); }
  const g = cv.getContext('2d'); g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, W, H);
  const count = Math.min(300, Math.max(12, Math.round(65 / (positionZoom.get(p.dealId) || 1))));
  const c = (E.candles.get(`${p.epic}|MINUTE_15`) || E.candles.get(`${p.epic}|MINUTE_5`) || []).slice(-count);
  if (c.length < 5) { g.fillStyle = '#9a958c'; g.font = '13px Inter, sans-serif'; g.fillText('Loading market candles…', 16, H / 2); return; }
  const live = p.dir > 0 ? p.bid : p.ask, levels = [[p.level, '#f0a64b', 'ENTRY'], [p.stopLevel, '#f0535a', 'STOP'], [p.profitLevel, '#1fbf8f', 'TARGET']];
  const vals = c.flatMap((x) => [x.h, x.l]).concat(levels.map((x) => x[0]), live).filter(Number.isFinite);
  let lo = Math.min(...vals), hi = Math.max(...vals); const pad = (hi - lo) * .1 || 1; lo -= pad; hi += pad;
  const l = 12, r = W - 66, t = 12, b = H - 22, dx = (r - l) / c.length, y = (v) => b - (v - lo) / (hi - lo) * (b - t);
  g.font = '10px "JetBrains Mono", monospace';
  for (let k = 0; k <= 3; k++) { const gy = t + (b - t) * k / 3; g.strokeStyle = 'rgba(255,255,255,.055)'; g.beginPath(); g.moveTo(l, gy); g.lineTo(r, gy); g.stroke(); }
  c.forEach((x, i) => { const cx = l + (i + .5) * dx; g.strokeStyle = g.fillStyle = x.c >= x.o ? '#1fbf8f' : '#f0535a'; g.beginPath(); g.moveTo(cx, y(x.h)); g.lineTo(cx, y(x.l)); g.stroke(); g.fillRect(cx - Math.max(1, dx * .3), y(Math.max(x.o, x.c)), Math.max(2, dx * .6), Math.max(1, Math.abs(y(x.o) - y(x.c)))); });
  for (const [v, col, label] of levels) {
    if (!Number.isFinite(v)) continue;
    const yy = y(v); g.strokeStyle = col; g.setLineDash([4, 4]); g.beginPath(); g.moveTo(l, yy); g.lineTo(r, yy); g.stroke(); g.setLineDash([]);
    g.fillStyle = col; g.fillText(label, Math.max(l, r - g.measureText(label).width - 5), Math.max(t + 9, yy - 4));
  }
  if (Number.isFinite(live)) { g.fillStyle = '#f3cf94'; g.fillText(px(p.epic, live), r + 4, Math.max(t + 10, Math.min(b, y(live) + 3))); }
  const market = E.markets.get(p.epic) || p;
  if ((market.status && market.status !== 'TRADEABLE') || Date.now() - market.at > 15000) { g.fillStyle = '#f3cf94'; g.fillText('FEED PAUSED', l + 4, t + 13); }
}
// What Nexus is reading, drawn on the chart: swing structure (HH/HL/LH/LL), the last swing high and low (the levels
// its targets and stops come from), a break of structure, the entry zone around the entry-timeframe EMA20 and the
// scanner's current verdict. New analysis draws itself in; a faint sweep shows the scan running.
function nexusLines(g, { c, data, off, left, right, top, bot, cw, Y, W, now, MONO }) {
  const X = (i) => left + (i - off) * cw + cw / 2;
  const st = structure(c.slice(0, -1).concat([c.at(-1)]));
  // alternate highs and lows (keep the more extreme of two in a row)
  const pts = [...st.highs.map((p) => ({ ...p, hi: true })), ...st.lows.map((p) => ({ ...p, hi: false }))].sort((a, b) => a.i - b.i);
  const zz = [];
  for (const p of pts) { const q = zz.at(-1); if (q && q.hi === p.hi) { if (p.hi ? p.price >= q.price : p.price <= q.price) zz[zz.length - 1] = p; } else zz.push(p); }
  let ph = null, pl = null; for (const p of zz) { if (p.hi) { p.tag = ph == null ? '' : p.price > ph ? 'HH' : 'LH'; ph = p.price; } else { p.tag = pl == null ? '' : p.price > pl ? 'HL' : 'LL'; pl = p.price; } }
  const vis = zz.filter((p) => p.i >= off);
  const shot = Object.keys(MODES).map((k) => E.shots.get(`${sel}|${k}`)).filter((s) => s && s.state).sort((a, b) => STATE_RANK[a.state] - STATE_RANK[b.state])[0];
  const sig = `${sel}|${tf}|${vis.map((p) => `${p.i}${p.hi ? 'h' : 'l'}`).join(',')}|${shot?.state}|${shot?.dir}`;
  if (sig !== CH.sig) { CH.sig = sig; CH.drawAt = now; }
  const prog = reduceMotion ? 1 : Math.min(1, (now - CH.drawAt) / 1100), pe = 1 - (1 - prog) ** 2;
  g.save(); g.beginPath(); g.rect(left, top - 6, right - left, bot - top + 6); g.clip();
  // 1) sweep: the scan running
  if (!reduceMotion) { const sx = left + ((now % 4200) / 4200) * (right - left), gr = g.createLinearGradient(sx - 60, 0, sx, 0); gr.addColorStop(0, 'rgba(96,200,255,0)'); gr.addColorStop(1, 'rgba(96,200,255,.10)'); g.fillStyle = gr; g.fillRect(sx - 60, top, 60, bot - top); g.fillStyle = 'rgba(96,200,255,.28)'; g.fillRect(sx, top, 1, bot - top); }
  // 2) entry zone (entry timeframe EMA20 → chase limit), coloured by direction
  const ef = shot?.entryF, d = shot?.dir;
  if (ef && d && Number.isFinite(ef.ema20) && Number.isFinite(ef.atr)) {
    const a = Y(ef.ema20), b = Y(ef.ema20 + d * (E.s.chaseATR ?? 1) * ef.atr), y0 = Math.min(a, b), h = Math.abs(a - b);
    g.globalAlpha = pe; g.fillStyle = d > 0 ? 'rgba(31,191,143,.09)' : 'rgba(240,83,90,.09)'; g.fillRect(left, y0, right - left, h);
    g.strokeStyle = d > 0 ? 'rgba(31,191,143,.35)' : 'rgba(240,83,90,.35)'; g.setLineDash([2, 4]); g.strokeRect(left + 0.5, y0 + 0.5, right - left - 1, h); g.setLineDash([]);
    g.font = `600 ${MONO}`; g.fillStyle = d > 0 ? 'rgba(31,191,143,.85)' : 'rgba(240,83,90,.85)'; g.fillText(`ENTRY ZONE · ${d > 0 ? 'BUY' : 'SELL'} PULLBACKS`, left + 8, y0 + (d > 0 ? h - 6 : 12)); g.globalAlpha = 1;
  }
  // 3) key levels: last swing high (resistance) / low (support)
  for (const [p, col, lab] of [[st.highs.at(-1), '240,83,90', 'RESISTANCE'], [st.lows.at(-1), '31,191,143', 'SUPPORT']]) {
    if (!p) continue; const y = Y(p.price), x0 = Math.max(left, X(p.i));
    g.strokeStyle = `rgba(${col},.5)`; g.setLineDash([6, 5]); g.beginPath(); g.moveTo(x0, y); g.lineTo(x0 + (right - x0) * pe, y); g.stroke(); g.setLineDash([]);
    g.font = `600 ${MONO}`; g.fillStyle = `rgba(${col},.8)`; g.fillText(lab, Math.min(x0 + 6, right - 90), y + (lab === 'SUPPORT' ? 13 : -5));
  }
  // 4) structure zigzag, drawn in
  if (vis.length > 1) {
    const L = vis.map((p) => [X(p.i), Y(p.price)]); let tot = 0; const seg = []; for (let k = 1; k < L.length; k++) { const s = Math.hypot(L[k][0] - L[k - 1][0], L[k][1] - L[k - 1][1]); seg.push(s); tot += s; }
    let left2 = tot * pe; g.strokeStyle = 'rgba(96,200,255,.75)'; g.lineWidth = 1.4; g.beginPath(); g.moveTo(...L[0]);
    for (let k = 1; k < L.length && left2 > 0; k++) { const f = Math.min(1, left2 / seg[k - 1]); g.lineTo(L[k - 1][0] + (L[k][0] - L[k - 1][0]) * f, L[k - 1][1] + (L[k][1] - L[k - 1][1]) * f); left2 -= seg[k - 1]; }
    g.stroke(); g.lineWidth = 1;
    const shownN = Math.floor(vis.length * pe + 0.001);
    vis.slice(0, Math.max(1, shownN)).forEach((p) => {
      const [x, y] = [X(p.i), Y(p.price)]; g.fillStyle = '#60c8ff'; g.beginPath(); g.arc(x, y, 2.4, 0, Math.PI * 2); g.fill();
      if (p.tag && W >= 420) { g.font = `600 ${MONO}`; g.fillStyle = /HH|HL/.test(p.tag) ? 'rgba(31,191,143,.9)' : 'rgba(240,83,90,.9)'; const tw = g.measureText(p.tag).width; g.fillText(p.tag, x - tw / 2, p.hi ? y - 7 : y + 15); }
    });
  }
  // 5) break of structure
  if (st.bos) { const lvl = st.bos > 0 ? st.lastHigh : st.lastLow, y = Y(lvl), x = right - 8; g.font = `700 ${MONO}`; g.fillStyle = st.bos > 0 ? '#1fbf8f' : '#f0535a'; const t = st.bos > 0 ? 'BOS ↑' : 'BOS ↓'; g.fillText(t, x - g.measureText(t).width, y + (st.bos > 0 ? -18 : 26)); }
  g.restore();
  // 6) the verdict, bottom-left above the time axis
  if (shot) {
    const col = { PRIME: '#1fbf8f', ENTRY_ZONE: '#f0a64b', WAIT_FOR_RETEST: '#f3cf94', REJECT: '#f0535a' }[shot.state] || '#8a95a0';
    const why = shot.state === 'PRIME' ? `${fmt(shot.rr, 1)}R plan · score ${shot.score}` : shot.note || (shot.reasons || []).map(R).join(' · ');
    const txt = `NEXUS · ${shot.mode} ${shot.dirTxt || (shot.dir > 0 ? 'LONG' : shot.dir < 0 ? 'SHORT' : '')} · ${String(shot.state).replace(/_/g, ' ')}${why ? ` — ${why}` : ''}`.replace(/\s+·\s+·/g, ' ·');
    g.font = `600 ${MONO}`; const maxW = right - left - 40; let t = txt; while (g.measureText(t).width > maxW && t.length > 20) t = `${t.slice(0, -2)}…`;
    const y = bot - 14, pulse = reduceMotion ? 1 : 0.55 + 0.45 * Math.sin(now / 260);
    g.fillStyle = 'rgba(14,15,18,.78)'; const bw = g.measureText(t).width + 30; if (g.roundRect) { g.beginPath(); g.roundRect(left + 4, y - 12, bw, 20, 5); g.fill(); } else g.fillRect(left + 4, y - 12, bw, 20);
    g.globalAlpha = pulse; g.fillStyle = col; g.beginPath(); g.arc(left + 15, y - 2, 3.5, 0, Math.PI * 2); g.fill(); g.globalAlpha = 1;
    g.fillStyle = '#e8e4dc'; g.fillText(t, left + 24, y + 2);
  }
}
function primeStrip() {
  const primes = [...E.shots.values()].filter((s) => s.state === 'PRIME').sort((a, b) => b.score - a.score);
  const p = primes[0];
  const sc = vps.metrics?.scalp;
  const mismatch = sc && (sc.enabled !== !!E.s.modes.SCALP || sc.quick !== !!E.s.quickScalp);
  const status = sc ? (sc.enabled ? 'Server scalping · '+sc.scanned+'/'+sc.open+' open markets scanned · '+sc.leading : 'Server scalp entries off') :
    vps.active ? 'Checking Server scalping status' : E.s.quickScalp && !E.s.modes.SCALP ? 'Quick exits selected · enable Scalping for entries' : '';
  const note = isAdmin() && status ? '<span class="muted">'+esc(status)+(mismatch?' · Settings differ. Check positions before stopping and starting the Server to apply changes.':'')+'</span>' : '';
  paint('prime', note + (p ? `<span class="badge PRIME">PRIME</span><b>${esc(p.name || p.epic)} · ${p.mode} ${p.dirTxt}</b><span class="muted">${fmt(p.rr, 1)}R after spread · score ${p.score} · break-even ${fmt(p.breakevenP * 100, 0)}%</span><button class="btn sm" data-goto="${esc(p.epic)}" type="button" style="margin-left:auto">View</button>`
    : isAdmin() ? `<span class="muted">No PRIME opportunity right now — Nexus is waiting for aligned structure, a good location and confirmed momentum. ${E.summary().retest} market(s) waiting for a retest, ${E.summary().conflict} in timeframe conflict.</span>` : '<span class="muted">Scanning the markets…</span>'));
}

function renderStats() {
  const acct = E.account?.accountId, key = `nexus.cap.session.${E.env}.${acct || 'default'}`;
  let start = E.startedAt;
  try { start = Number(sessionStorage.getItem(key)) || E.startedAt; sessionStorage.setItem(key, String(start)); } catch { /* */ }
  const trades = E.trades.filter((t) => !acct || t.accountId === acct);
  const closed = trades.filter((t) => t.status === 'closed');
  const session = trades.filter((t) => t.openedAt >= start);
  const sessionClosed = closed.filter((t) => t.closedAt >= start);
  const sum = (rows) => rows.reduce((a, t) => a + (Number.isFinite(Number(t.pl)) ? Number(t.pl) : 0), 0);
  const sPL = sum(sessionClosed), totalPL = sum(closed), openPL = E.positions.reduce((a, p) => a + (Number(p.upl) || 0), 0);
  const metric = (label, val, tone = '') => `<div class="stat-card"><span>${label}</span><strong class="${tone}">${val}</strong></div>`;
  const openRows = E.positions.map((p) => `<tr><td>${esc(p.name || p.epic)}</td><td class="${p.dir > 0 ? 'up' : 'down'}">${p.dir > 0 ? 'BUY' : 'SELL'}</td><td>${originBadge(E.plans.get(p.dealId)?.origin || 'nexus')}</td><td class="num">${px(p.epic, p.level)}</td><td class="num ${p.upl > 0 ? 'up' : p.upl < 0 ? 'down' : ''}">${money(p.upl)}</td><td><button class="btn sm" data-view-chart="${esc(p.epic)}" type="button">Chart</button> <button class="btn sm" data-close="${esc(p.dealId)}" type="button">Close</button></td></tr>`).join('');
  const history = trades.slice().sort((a, b) => b.openedAt - a.openedAt).slice(0, 100).map((t) => `<tr><td class="mono">${new Date(t.openedAt).toLocaleString('en-GB', { hour12: false })}</td><td>${esc(t.name || t.epic)}</td><td>${originBadge(t.origin)}</td><td class="${t.dir > 0 ? 'up' : 'down'}">${t.dir > 0 ? 'BUY' : 'SELL'}</td><td>${t.status === 'closed' ? 'Closed' : 'Open'}</td><td class="num ${t.pl > 0 ? 'up' : t.pl < 0 ? 'down' : ''}">${t.status === 'closed' && t.pl != null ? money(t.pl) : '—'}</td><td>${t.status === 'closed' ? esc(exitTxt(t)) : '—'}</td></tr>`).join('');
  paint('stats-content', `<div class="stat-cards">
    ${metric('Opened this browser session', session.length)}${metric('Closed this browser session', sessionClosed.length)}
    ${metric('Session realized P/L', money(sPL), sPL > 0 ? 'up' : sPL < 0 ? 'down' : '')}
    ${metric('Open trades', E.positions.length)}${metric('Open floating P/L', money(openPL), openPL > 0 ? 'up' : openPL < 0 ? 'down' : '')}
    ${metric('Nexus recorded total P/L', money(totalPL), totalPL > 0 ? 'up' : totalPL < 0 ? 'down' : '')}
  </div>
  <div class="stat-section"><div class="stat-section-head"><h2>Open trades</h2><button class="btn sm sell" data-close-all type="button" ${E.positions.length && !closingAll ? '' : 'disabled'}>Close all ${E.positions.length ? `(${E.positions.length})` : ''}</button></div>
    <div class="scroll">${openRows ? `<table><thead><tr><th>Market</th><th>Side</th><th>Opened by</th><th class="num">Entry</th><th class="num">Floating P/L</th><th>Action</th></tr></thead><tbody>${openRows}</tbody></table>` : '<div class="empty">No open trades.</div>'}</div></div>
  <div class="stat-section"><div class="stat-section-head"><h2>Trades opened and closed</h2><span class="muted">${trades.length} opened · ${closed.length} closed</span></div><div class="scroll">${history ? `<table><thead><tr><th>Opened</th><th>Market</th><th>Origin</th><th>Side</th><th>Status</th><th class="num">Realized P/L</th><th>Exit</th></tr></thead><tbody>${history}</tbody></table>` : '<div class="empty">No Nexus trades recorded on this device yet.</div>'}</div>
    <p class="stat-note">Session starts when this browser tab connected. Total P/L sums closed Nexus trades saved on this device for this Capital.com account and environment. Open P/L is shown separately; broker fees, funding and trades from other devices are outside that recorded total.</p></div>`);
}

// ---------------- side: shots & ticket
function side() {
  if (stab === 'shots') {
    const pend = [...E.pending.values()].map(({ shot: s }) => `<div class="shot PRIME"><div class="top"><b>Approve ${esc(s.epic)} ${s.mode} ${s.dirTxt}?</b></div><div class="why">${fmt(s.rr, 1)}R · score ${s.score} · risk ${E.s.riskPct[s.mode]}%</div><div class="row" style="margin-top:8px"><button class="btn buy sm" data-approve="${esc(s.id)}" type="button">Approve</button><button class="btn sm" data-dismiss="${esc(s.id)}" type="button">Dismiss</button></div></div>`).join('');
    const list = [...E.shots.values()].filter((s) => STATE_RANK[s.state] <= 5).sort((a, b) => STATE_RANK[a.state] - STATE_RANK[b.state] || (b.score || 0) - (a.score || 0)).slice(0, 30);
    const lanes = E.activeLanes();
    const who = (k, b) => (k === 'main' ? (b === 'trio' ? 'jev+groq+gemini' : b === 'both' ? 'jev+groq' : b) : k);
    const rv = E.lastReview;
    const revLine = E.reviewOn() ? `<div class="lane"><div class="lane-h"><b style="font-size:12px">AI reviewer</b><span class="lane-t">${E.s.automation === 'signals' ? 'idle — Signals mode' : 'on'}</span></div><div class="muted lane-x">${rv ? (rv.error ? `Review unavailable — trade held (${esc(rv.error)})` : `${esc(REVIEWER[rv.by] || 'AI')} ${rv.accept ? 'accepted' : 'rejected'} ${esc(rv.label)} · ${rv.confidence}% · ${rv.ms} ms`) : 'Nexus qualifies the setup; each AI reviews independently.'}</div></div>` : '';
    const lsn = lessons.now('cfds');
    const learn = lsn && lsn.all ? `<div class="lane"><div class="lane-h"><b style="font-size:12px">Learning · ${lsn.mode === 'normal' ? 'steady' : lsn.mode}</b></div><div class="muted lane-x">${esc(!isAdmin() ? (lsn.mode === 'normal' ? 'Nexus learns from every closed trade' : lsn.mode === 'careful' ? 'Being more selective for a while' : 'Only its strongest setups for now') : lsn.mode === 'normal' ? `${lsn.all} closed trades studied across all traders` : `${lsn.why} — only stronger setups until it recovers`)}</div></div>` : '';
    const ai = E.s.turbo ? `<div class="aicard"><div class="aic-h"><b class="ai-heading">${AI_ICON} Turbo AI is trading</b><span class="muted">${esc(BRAIN[E.brain()] || 'no AI available')}</span></div>
      ${lanes.map(([k, b]) => { const st = E.laneStatus(k, b); return `<div class="lane ${st.tone}"><div class="lane-h">${originBadge(who(k, b))}<span class="lane-t">${st.tone === 'work' ? 'Deciding' : st.tone === 'warn' ? 'Paused' : st.tone === 'bad' ? 'Issue' : 'Ready'}</span></div><div class="lane-bar"><i style="width:${Math.round(st.progress * 100)}%"></i></div><div class="muted lane-x">${esc(st.text)}</div></div>`; }).join('')}${revLine}${learn}
      <div class="muted" style="margin-top:6px">Opens the best shot into any free slot and closes positions whose idea has broken; Nexus's own trades are reviewed first. Every order passes the risk engine.</div></div>`
      : E.reviewOn() ? `<div class="aicard"><div class="aic-h"><b>AI reviewer</b><span class="muted">${esc(BRAIN[E.brain()] || 'no AI available')}</span></div>${revLine}${learn}<div class="muted" style="margin-top:6px">Accepted trades show which AI mode reviewed them. Turn on Turbo AI to let the AI place its own trades too.</div></div>` : '';
    const now = Date.now(), firstPaint = seenShot.size === 0;
    for (const s of list) {
      const st = stateSince.get(s.id); if (!st || st.state !== s.state) stateSince.set(s.id, { state: s.state, t: now });
      const k = `${s.id}|${s.state}`; if (!seenShot.has(k)) seenShot.set(k, firstPaint ? 0 : now + 800);
    }
    const chips = (s) => { const tp = s.tp2 ?? s.tp1; return `<div class="chips-row"><span class="chip ${s.dir > 0 ? 'long' : 'short'}"><em>${s.dirTxt}</em>${px(s.epic, s.entry)}</span>${Number.isFinite(tp) ? `<span class="chip tp"><em>TP</em>${px(s.epic, tp)}</span>` : ''}<span class="chip sl"><em>SL</em>${px(s.epic, s.stop)}</span></div>`; };
    paint('side', ai + pend + (list.map((s) => `<div class="shot ${s.state}${seenShot.get(`${s.id}|${s.state}`) > now ? ' new' : ''}"><div class="top">${mIcon(E.markets.get(s.epic) || { epic: s.epic, name: s.name, assetClass: s.assetClass })}<div class="st-nm"><b>${esc(s.name || s.epic)}${E.verdictFor(s.id) ? `<span class="aiv ${E.verdictFor(s.id).action}" title="${esc(E.verdictFor(s.id).reason)}">AI ${E.verdictFor(s.id).action}</span>` : ''}</b><span class="dim">${s.mode} · <span class="ago">${Date.now() - stateSince.get(s.id).t < 60e3 ? 'just now' : ago(stateSince.get(s.id).t)}</span></span></div><span class="badge ${s.state}">${s.state.replace(/_/g, ' ')}</span></div>
      ${s.entry ? `${chips(s)}<div class="grid"><div><span>Side</span><b class="${s.dir > 0 ? 'up' : 'down'}">${s.dirTxt}</b></div><div><span>R:R net</span><b>${fmt(s.rr, 1)}</b></div><div><span>Score</span><b>${s.score}</b></div><div><span>Spread/risk</span><b>${fmt(s.spreadRisk * 100, 0)}%</b></div></div><div class="scorebar"><i style="width:${s.score}%"></i></div>` : ''}
      <div class="why" style="margin-top:6px">${(s.reasons || []).map(R).map(esc).join(' · ')}${s.note ? ` — ${esc(s.note)}` : ''}</div>
      ${s.state === 'PRIME' || s.state === 'ENTRY_ZONE' ? `<div class="row" style="margin-top:8px"><button class="btn sm" data-goto="${esc(s.epic)}" type="button">Chart</button><button class="btn sm ${s.dir > 0 ? 'buy' : 'sell'}" data-exec="${esc(s.id)}" type="button">Trade this shot</button></div>` : ''}</div>`).join('') || '<div class="empty">Shots appear here as candles load (about a minute).</div>'));
  } else {
    const m = E.markets.get(sel);
    if (!m) { paint('side', '<div class="empty">Choose a market</div>'); return; }
    const el = document.getElementById('side');
    if (el.__ticket !== sel) {
      el.__ticket = sel; el.__h = null;
      el.innerHTML = `<div class="seg" style="display:grid;grid-template-columns:1fr 1fr;margin-bottom:12px"><button type="button" data-tdir="-1">SELL</button><button type="button" data-tdir="1">BUY</button></div>
        <div class="field"><label>Size</label><input class="input mono" id="tsize" type="number" step="any" value="${m.rules?.minDealSize ?? 1}"></div>
        <div class="field"><label>Stop loss (price)</label><input class="input mono" id="tstop" type="number" step="any"></div>
        <div class="field"><label>Take profit (price)</label><input class="input mono" id="ttp" type="number" step="any"></div>
        <div id="tcalc" class="kv" style="margin:6px 0 12px"></div><button class="btn primary" id="tsend" type="button" style="width:100%">Place order</button>
        <p class="muted" style="font-size:11.5px">Manual orders go straight to Capital.com at the current price. Nexus doesn't manage them unless “Manage manual positions” is on.</p>`;
    }
    document.querySelectorAll('[data-tdir]').forEach((b) => { b.classList.toggle('on', Number(b.dataset.tdir) === ticketDir); b.style.color = b.classList.contains('on') ? (ticketDir > 0 ? 'var(--buy)' : 'var(--sell)') : ''; });
    const size = Number($('#tsize')?.value), stop = Number($('#tstop')?.value), tp = Number($('#ttp')?.value), entry = ticketDir > 0 ? m.ask : m.bid, pp = E.perPoint[sel] || 1;
    const risk = stop ? Math.abs(entry - stop) * size * pp : null, rr = stop && tp ? Math.abs(tp - entry) / Math.abs(entry - stop) : null;
    paint('tcalc', `<span>Entry (${ticketDir > 0 ? 'ask' : 'bid'})</span><b>${px(sel, entry)}</b><span>Risk if stopped</span><b>${risk == null ? '—' : money(risk)}</b><span>R:R after spread</span><b>${rr == null ? '—' : fmt(rr, 2)}</b><span>Spread</span><b>${px(sel, m.ask - m.bid)}</b>`);
  }
}

// ---------------- dock
function dock() {
  const el = document.getElementById('dock');
  if (dtab === 'positions') {
    paint('dock', E.positions.length ? `<table><thead><tr><th>Market</th><th>Side</th><th class="num">Size</th><th class="num">Open</th><th class="num">Current</th><th class="num">Stop</th><th class="num">Target</th><th class="num">P/L</th><th class="num">R</th><th>Manager</th><th></th></tr></thead><tbody>${E.positions.map((p) => {
      const plan = E.plans.get(p.dealId); const cur = p.dir > 0 ? p.bid : p.ask; const r = plan ? ((cur - plan.entry) * p.dir) / plan.risk : null;
      return `<tr><td><span class="mcell">${mIcon(E.markets.get(p.epic) || { epic: p.epic, name: p.name })}<b>${esc(p.name || p.epic)}</b></span></td><td class="${p.dir > 0 ? 'up' : 'down'}">${p.dir > 0 ? 'BUY' : 'SELL'}</td><td class="num">${p.size}</td><td class="num">${px(p.epic, p.level)}</td><td class="num">${px(p.epic, cur)}</td><td class="num">${px(p.epic, p.stopLevel)}</td><td class="num">${px(p.epic, p.profitLevel)}</td><td class="num ${p.upl > 0 ? 'up' : p.upl < 0 ? 'down' : ''}">${money(p.upl)}</td><td class="num">${r == null ? '—' : fmt(r, 2)}</td><td>${plan ? `${originBadge(plan.origin)} <span class="dim">${plan.mode}</span>${plan.parentId ? ` <span class="aiv" title="Added to a winning position">ADD #${plan.addN}</span>` : plan.adds?.length ? ` <span class="aiv" title="Group: first position + adds">+${plan.adds.length} ADD</span>` : ''} ${esc(plan.actions.at(-1)?.type?.replace(/_/g, ' ').toLowerCase() || 'watching')}` : '<span class="dim">manual</span>'}</td><td><button class="btn sm" data-close="${esc(p.dealId)}" type="button">Close</button></td></tr>`;
    }).join('')}</tbody></table>` : `<div class="empty-state"><span class="es-ic" aria-hidden="true"><svg viewBox="0 0 24 24"><rect x="3.5" y="7.5" width="17" height="12" rx="2.5"/><path d="M9 7.5V6a1.5 1.5 0 0 1 1.5-1.5h3A1.5 1.5 0 0 1 15 6v1.5M3.5 12.5h17M10.5 12.5v1.5h3v-1.5"/></svg></span><b>No open positions</b><span>When you take a trade, it will appear here with real-time P/L, risk and management tools.</span></div>`);
  } else if (dtab === 'history') {
    const t = E.trades.filter((x) => x.status === 'closed').slice(-200).reverse();
    paint('dock', `<div class="row" style="padding:8px 10px"><button class="btn sm" data-csv="trades" type="button">Download trades CSV</button><span class="muted">${t.length} closed · ${E.trades.filter((x) => x.status === 'open').length} open</span></div>` + (t.length ? `<table><thead><tr><th>Closed</th><th>Origin</th><th>Market</th><th>Mode</th><th>Side</th><th class="num">Expected R</th><th class="num">Realised R</th><th class="num">MFE</th><th class="num">MAE</th><th class="num">P/L</th><th>Exit</th></tr></thead><tbody>${t.map((x) => `<tr><td class="mono">${new Date(x.closedAt).toLocaleString('en-GB', { hour12: false })}</td><td>${originBadge(x.origin)}${x.aiVerdict === 'SKIP' ? ' <span class="aiv SKIP" title="AI would have skipped">AI SKIP</span>' : ''}</td><td><span class="mcell">${mIcon(E.markets.get(x.epic) || { epic: x.epic, name: x.name })}${esc(x.name || x.epic)}</span>${x.parentId ? ` <span class="aiv">ADD #${x.addN}</span>` : ''}</td><td>${x.mode}</td><td class="${x.dir > 0 ? 'up' : 'down'}">${x.dir > 0 ? 'BUY' : 'SELL'}</td><td class="num">${fmt(x.expectedR, 1)}</td><td class="num ${x.realizedR > 0 ? 'up' : 'down'}">${fmt(x.realizedR, 2)}</td><td class="num">${fmt(x.mfeR, 1)}</td><td class="num">${fmt(x.maeR, 1)}</td><td class="num ${x.pl > 0 ? 'up' : 'down'}">${money(x.pl)}</td><td>${esc(exitTxt(x))}</td></tr>`).join('')}</tbody></table>` : '<div class="empty">No closed trades yet.</div>'));
  } else if (dtab === 'telemetry') {
    const c = E.candidates.slice(-150).reverse();
    paint('dock', `<div class="row" style="padding:8px 10px"><button class="btn sm" data-csv="candidates" type="button">Download candidates CSV</button><span class="muted">Every PRIME, rejection and state change is recorded — what Nexus took and what it refused.</span></div><table><thead><tr><th>Time</th><th>Market</th><th>Mode</th><th>State</th><th>Decision</th><th class="num">Score</th><th class="num">R:R</th><th>Reasons</th></tr></thead><tbody>${c.map((x) => `<tr><td class="mono">${new Date(x.t).toLocaleTimeString('en-GB', { hour12: false })}</td><td>${esc(x.epic)}</td><td>${x.mode}</td><td><span class="badge ${x.state}">${x.state}</span></td><td>${esc(x.decision || '')}</td><td class="num">${x.score ?? '—'}</td><td class="num">${fmt(x.rr, 1)}</td><td class="muted">${esc((x.reasons || []).map(R).join(', '))}</td></tr>`).join('')}</tbody></table>`);
  } else if (dtab === 'health') {
    const closed = E.trades.filter((t) => t.status === 'closed');
    const byO = Object.entries(ORIGIN).map(([k, [, label]]) => { const g = closed.filter((t) => (t.origin || 'nexus') === k); const rs = g.map((t) => t.realizedR ?? 0); return { k, label, n: g.length, win: g.length ? g.filter((t) => t.pl > 0).length / g.length : null, avgR: g.length ? rs.reduce((a, b) => a + b, 0) / g.length : null, pl: g.reduce((a, t) => a + (t.pl || 0), 0) }; });
    const veto = closed.filter((t) => t.aiVerdict === 'SKIP'); const vetoR = veto.length ? veto.reduce((a, t) => a + (t.realizedR ?? 0), 0) / veto.length : null;
    const turboTable = `<div class="row" style="padding:8px 10px"><b>Who trades best</b><span class="muted">Head-to-head on closed trades. “AI would have skipped”: trades Nexus took that the AI voted against — negative avg R there means the AI's veto would have helped.</span></div><table><thead><tr><th>Origin</th><th class="num">Trades</th><th class="num">Win rate</th><th class="num">Avg R</th><th class="num">P/L</th></tr></thead><tbody>${byO.map((o) => `<tr><td>${originBadge(o.k)}</td><td class="num">${o.n}</td><td class="num">${o.win == null ? '—' : fmt(o.win * 100, 0) + '%'}</td><td class="num">${o.avgR == null ? '—' : fmt(o.avgR, 2)}</td><td class="num">${money(o.pl)}</td></tr>`).join('')}<tr><td><span class="aiv SKIP">AI would have skipped</span></td><td class="num">${veto.length}</td><td class="num">—</td><td class="num">${vetoR == null ? '—' : fmt(vetoR, 2)}</td><td class="num">—</td></tr></tbody></table>`;
    const h = health(E.trades);
    paint('dock', turboTable + `<div class="row" style="padding:8px 10px"><span class="muted">Performance per asset class × mode × strategy version. Buckets stay VALIDATING until 30 closed trades — no conclusions from small samples. QUARANTINED buckets stop auto-trading.</span></div>` + (h.length ? `<table><thead><tr><th>Asset class</th><th>Mode</th><th>Version</th><th class="num">Trades</th><th class="num">Win rate</th><th class="num">Avg R</th><th class="num">Recent avg R</th><th>State</th></tr></thead><tbody>${h.map((x) => `<tr><td>${esc(x.assetClass)}</td><td>${x.mode}</td><td class="mono">${esc(x.version)}</td><td class="num">${x.n}</td><td class="num">${fmt(x.winRate * 100, 0)}%</td><td class="num ${x.avgR > 0 ? 'up' : 'down'}">${fmt(x.avgR, 2)}</td><td class="num">${fmt(x.recentAvgR, 2)}</td><td><span class="badge ${x.state === 'HEALTHY' ? 'PRIME' : x.state === 'QUARANTINED' ? 'REJECT' : 'WAIT'}">${x.state}</span></td></tr>`).join('')}</tbody></table>` : '<div class="empty">No closed trades yet.</div>'));
  } else if (dtab === 'activity') {
    const gaugeRoot = document.getElementById('cap-latency');
    if (isAdmin()) { if (!window.__capLatencyGauge) window.__capLatencyGauge = new LatencyGauge({ getSample: () => { if(vps.sample)return vps.sample; const stats = E.api.stats; const cutoff = Date.now() - 300000; stats.failedAt = (stats.failedAt || []).filter((t) => t > cutoff); return { rtt: Date.now() - (stats.lastLatencyAt || 0) <= 15000 ? stats.lastLatency : null, event: stats.failedAt.at(-1) || false }; }, label: 'Browser' }); if (!window.__capLatencyActive) { window.__capLatencyGauge.start(gaugeRoot); window.__capLatencyActive = true; } } else { gaugeRoot.replaceChildren(); }
    const ev = log.events.filter((e) => e.level !== 'debug').slice(-250).reverse();
    paint('dock', `<div class="log">${ev.map((e) => `<div class="e ${e.level}"><span class="dim">${new Date(e.t).toLocaleTimeString('en-GB', { hour12: false })}</span><span>${e.level.toUpperCase()}</span><span>${esc(e.msg)}</span></div>`).join('')}</div>`);
  } else if (dtab === 'settings' && el.__tab !== 'settings') {
    const s = E.s;
    el.__h = null;
    el.innerHTML = `<div class="settings">
      <div class="field"><label for="acct">Capital.com account</label><select class="input" id="acct">${E.accounts.map((a) => `<option value="${esc(a.accountId)}" ${a.accountId === E.account?.accountId ? 'selected' : ''}>${esc(a.accountName)}</option>`).join('')}</select><span class="hint">This changes the trading account. The USD/KES control above changes display amounts only.</span></div>
      <label class="check adm-only"><input type="checkbox" data-mode="SWING" ${s.modes.SWING ? 'checked' : ''}> SWING (H4 · H1 · M15)</label>
      <label class="check adm-only"><input type="checkbox" data-mode="DAY" ${s.modes.DAY ? 'checked' : ''}> DAY (M15 · M5 · M1)</label>
      <label class="scalp-toggle"><span><strong>Scalping</strong><small>Third strategy · 5m trend / 1m entry · ${s.quickScalp?'up to 2 fast scalps within your position limit':'up to 6 contracts across qualifying markets'}</small></span><input type="checkbox" role="switch" aria-label="Enable scalping alongside Swing and Day" data-mode="SCALP" ${s.modes.SCALP ? 'checked' : ''}><i aria-hidden="true"></i></label>
      <div class="field"><label>Risk per SWING trade (% of balance)</label><input class="input" type="number" step="0.05" data-risk="SWING" value="${s.riskPct.SWING}"></div>
      <div class="field"><label>Risk per DAY trade (%)</label><input class="input" type="number" step="0.05" data-risk="DAY" value="${s.riskPct.DAY}"></div>
      <div class="field"><label>Risk per SCALP trade (%)</label><input class="input" type="number" step="0.05" min="0.05" max="5" data-risk="SCALP" value="${s.riskPct.SCALP}"><span class="hint">Default 0.1%. 5m structure/swings, 1m entry; spread at most 14% of stop distance; min 1.4R plan.</span></div>
      <div class="field"><label>Base max open positions (Swing/Day)</label><input class="input" type="number" data-set="maxOpen" value="${s.maxOpen}"><span class="hint">Scalping on permits a sixth total position when the base limit is five; Scalp itself is capped at six.</span></div>
      <div class="field"><label>SCALP maximum hold (minutes)</label><input class="input" type="number" min="5" max="120" data-set="scalpMaxHoldM" value="${s.scalpMaxHoldM}"><span class="hint">Default 35 minutes. Open Scalp trades stay managed if you turn the toggle off.</span></div>
      <div class="field adm-only"><label>Correlated exposure cap (per factor)</label><input class="input" type="number" data-set="exposureCap" value="${s.exposureCap}"></div>
      <div class="field adm-only"><label>Max spread as % of risk</label><input class="input" type="number" step="0.01" data-set="maxSpreadRisk" value="${s.maxSpreadRisk}"></div>
      <div class="field adm-only"><label>Minimum Nexus score</label><input class="input" type="number" data-set="minScore" value="${s.minScore}"></div>
      <div class="field adm-only"><label>Anti-chase limit (ATR from zone)</label><input class="input" type="number" step="0.1" data-set="chaseATR" value="${s.chaseATR}"></div>
      <div class="field"><label>Turbo AI — who trades</label><select class="input" data-sets="turboEngine">${[['both', turboCfg.gemini ? BRAIN.trio : 'Jev + Groq together (Gemini unavailable)'], ['split', turboCfg.gemini ? BRAIN.split : 'Jev and Groq separately (Gemini unavailable)'], ['jev', BRAIN.jev], ['groq', BRAIN.groq], ['gemini', BRAIN.gemini]].map(([k, l]) => `<option value="${k}" ${s.turboEngine === k ? 'selected' : ''}>${l}${k === 'split' ? ' (in parallel, each labelled)' : ''}</option>`).join('')}</select><span class="hint">Each AI trades in its own lane and can take a qualified opportunity without waiting for another AI. Nexus risk checks still apply.</span></div>
      <div class="field"><label>Turbo AI review every (seconds)</label><input class="input" type="number" min="15" data-set="turboEveryS" value="${s.turboEveryS}"></div>
      <div class="field"><label>Daily loss limit (% of balance)</label><input class="input" type="number" step="0.5" data-set="dailyLossPct" value="${s.dailyLossPct}"></div>
      <div class="field"><label>Automatic profit exit</label><select class="input" data-flag="firstExit"><option value="0">Strategy target</option><option value="1" ${s.firstExit?'selected':''}>Earlier of TP1 and strategy target</option></select></div>
      <div class="field"><label>Next position after loss</label><select class="input" data-flag="recoverExit"><option value="0">Normal exits</option><option value="1" ${s.recoverExit?'selected':''}>Exit at loss + 5% if reached sooner</option></select></div>
      <div class="field"><label>Quick scalp</label><select class="input" data-flag="quickScalp"><option value="0">Standard</option><option value="1" ${s.quickScalp?'selected':''}>Exit at 0.25R or 60s, even at a loss</option></select><small>SCALP only. R is initial risk. Server changes apply on next start. Existing stops can exit earlier.</small></div>
      <div class="field"><label>News filter</label><select class="input" data-flag="newsFilter"><option value="1" ${s.newsFilter ? 'selected' : ''}>On — no new trades ${s.newsBeforeMin} min before / ${s.newsAfterMin} min after high-impact news</option><option value="0" ${s.newsFilter ? '' : 'selected'}>Off</option></select><span class="hint">${E.calendarErr ? `Calendar unavailable: ${esc(E.calendarErr)}` : E.events ? `${E.events.length} high-impact events this week (Forex Factory)` : 'Calendar loads when the engine starts'}${s.newsProtect ? ' · winners ≥ 1R go to break-even 10 min before' : ''}</span></div>
      <div class="field"><label>Market-hours filter</label><select class="input" data-flag="sessionFilter"><option value="1" ${s.sessionFilter ? 'selected' : ''}>On — skip rollover (20:45–22:15 UTC), weekend gap, thin FX hours</option><option value="0" ${s.sessionFilter ? '' : 'selected'}>Off</option></select><span class="hint">Crypto trades 24/7 and is exempt.</span></div>
      <div class="field"><label>DAY / SCALP trades overnight</label><select class="input" data-flag="flatBeforeRollover"><option value="1" ${s.flatBeforeRollover ? 'selected' : ''}>Close at 20:40 UTC (no overnight funding)</option><option value="0" ${s.flatBeforeRollover ? '' : 'selected'}>Keep open</option></select></div>
      <div class="field adm-only"><label>Break-even at (R)</label><input class="input" type="number" step="0.1" data-mgr="beAtR" value="${s.manager.beAtR}"></div>
      <div class="field adm-only"><label>Lock profit at (R) → locks (R)</label><div class="row"><input class="input" style="width:48%" type="number" step="0.1" data-mgr="lockAtR" value="${s.manager.lockAtR}"><input class="input" style="width:48%" type="number" step="0.1" data-mgr="lockR" value="${s.manager.lockR}"></div></div>
      <div class="field adm-only"><label>ATR trail from (R) × ATR distance</label><div class="row"><input class="input" style="width:48%" type="number" step="0.1" data-mgr="trailAtR" value="${s.manager.trailAtR}"><input class="input" style="width:48%" type="number" step="0.1" data-mgr="trailATR" value="${s.manager.trailATR}"></div></div>
      <div class="field"><label>Add to winners (Auto mode)</label><select class="input" data-pyr="on"><option value="1" ${s.pyramid?.on ? 'selected' : ''}>On — up to ${s.pyramid?.maxAdds ?? 2} adds, only while in profit</option><option value="0" ${s.pyramid?.on ? '' : 'selected'}>Off</option></select><span class="muted" style="font-size:11px">At +${s.pyramid?.stepR ?? 0.5}R the stop goes to break-even, then a smaller add follows — the group never risks more than the first trade.</span></div>
      <div class="field adm-only"><label>DAY time exit (hours)</label><input class="input" type="number" data-set="dayMaxHoldH" value="${s.dayMaxHoldH}"></div>
      <div class="field adm-only" style="grid-column:1/-1"><label>Watchlist epics (comma-separated)</label><input class="input mono" data-set="watchlist" value="${esc(s.watchlist.join(', '))}"></div>
      <div class="row" style="grid-column:1/-1"><button class="btn" id="signout" type="button">Sign out of Capital.com</button><span class="muted">Strategy ${STRATEGY_VERSION} · Nexus Capital v${VERSION}</span></div></div>`;
  }
  el.__tab = dtab;
}

async function latestCapital(){
 const id=E.account?.accountId,env=E.env;
 if(!id||!E.signedIn)throw Error('Connect Capital first');
 const rows=await db.allTrades(true);
 if(E.account?.accountId!==id||env!==E.env)throw Error('Account changed');
 const all=new Map(E.trades.map(t=>[t.id,t]));
 for(const t of rows)if(t.env===env&&t.accountId===id&&!(t.status==='open'&&all.get(t.id)?.status==='closed'))all.set(t.id,t);
 E.trades=[...all.values()].filter(t=>t.env===env&&t.accountId===id).sort((a,b)=>a.openedAt-b.openedAt);
 dirty=true;return E.trades;
}
function exportCSV(kind,source=E.trades,date='',cached=false) {
  const rows = kind === 'stats' ? source.filter((t) => t.env === E.env && (!E.account?.accountId || t.accountId === E.account.accountId)).map((t) => ({
    session_id:t.sessionId||'',deal_id:t.dealId,opened_at: t.openedAt ? new Date(t.openedAt).toISOString() : '', closed_at: t.closedAt ? new Date(t.closedAt).toISOString() : '',
    market: t.name || t.epic, epic: t.epic, direction: t.dir > 0 ? 'BUY' : 'SELL', origin: t.origin || 'nexus', mode: t.mode,
    status: t.status, entry: t.entry, exit: t.exit ?? '', size: t.size, realized_pl: t.status === 'closed' ? t.pl ?? '' : '',
    exit_reason: t.exitReason || '', account_id: t.accountId || '', environment: t.env,
  })) : kind === 'trades' ? source.map((t) => ({ ...t, comp: JSON.stringify(t.comp), actions: JSON.stringify(t.actions) })) : E.candidates.map((c) => ({ ...c, reasons: (c.reasons || []).join('|') }));
  if (!rows.length) return toast('Nothing to export yet', 'warn');
  const cols = [...new Set(rows.flatMap(Object.keys))].filter((k) => !k.startsWith('_'));
  const q = (v) => { const raw = v == null ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v); const s = /^[=+@\-\t\r]/.test(raw) && !/^-?\d+(\.\d+)?$/.test(raw) ? `'${raw}` : raw; return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  download(`nexus-capital-${date||kind}_${E.env}_${stamp()}${cached?'-cached':''}.csv`, [cols.join(','), ...rows.map((r) => cols.map((c) => q(r[c])).join(','))].join('\n'));
}

// ---------------- events
document.addEventListener('click', async (e) => {
  const t = e.target.closest('button,[data-epic]'); if (!t) return;
  try {
    if (t.dataset.zoom) { mainZoom = zoomStep(mainZoom, t.dataset.zoom); $('#zoom-label').textContent = zoomText(mainZoom); chart(); return; }
    if (t.dataset.openZoom) { const id = t.dataset.deal; positionZoom.set(id, zoomStep(positionZoom.get(id) || 1, t.dataset.openZoom)); renderOpenCharts(); return; }
    if (t.dataset.view) { showView(t.dataset.view); return; }
    if (t.dataset.follow != null) {
      follow = !follow; try { localStorage.setItem('nexus.cap.follow', follow ? '1' : '0'); } catch { /* */ }
      if (follow) followChart(); dirty = true; return;
    }
    if (t.dataset.viewChart) { selectMarket(t.dataset.viewChart); showView('trade'); return; }
    if (t.dataset.fav) { const k = t.dataset.fav; if (favs.has(k)) favs.delete(k); else favs.add(k); saveFavs(); dirty = true; return; }
    if (t.dataset.wavail != null) { wavail = t.dataset.wavail; dirty = true; return; }
    if (t.dataset.wcat != null) { wcat = t.dataset.wcat; document.querySelectorAll('[data-wcat]').forEach((b) => b.classList.toggle('on', b === t)); }
    if (t.id === 'wall') { const w = t.closest('.watch'); w.classList.toggle('open'); t.firstChild.nodeValue = w.classList.contains('open') ? 'Show less ' : 'View all '; }
    if (t.dataset.nav) navTo(t.dataset.nav);
    if (t.dataset.epic) { if (sel !== t.dataset.epic) { glide('mhead'); glide('chart-wrap', true); } selectMarket(t.dataset.epic); follow = false; document.getElementById('side').__ticket = null; }
    if (t.dataset.goto) { selectMarket(t.dataset.goto); follow = false; showView('trade'); }
    if (t.dataset.tf) { tf = t.dataset.tf; E.chartRes = tf; E.refreshCandles(); }
    if (t.dataset.lines != null) { linesOn = !linesOn; try { localStorage.setItem('nexus.cap.lines', linesOn ? '1' : '0'); } catch { /* */ } }
    if (t.dataset.st) { if (stab !== t.dataset.st) glide('side'); stab = t.dataset.st; document.querySelectorAll('[data-st]').forEach((b) => b.classList.toggle('on', b === t)); document.getElementById('side').__h = null; document.getElementById('side').__ticket = null; }
    if (t.dataset.dt) { if (t.dataset.dt !== 'activity') { window.__capLatencyGauge?.stop(); window.__capLatencyActive = false; } if (dtab !== t.dataset.dt) glide('dock'); dtab = t.dataset.dt; document.querySelectorAll('[data-dt]').forEach((b) => b.classList.toggle('on', b === t)); document.getElementById('dock').__h = null; }
    if (t.dataset.auto) {
      if (t.dataset.auto === 'auto' && E.env === 'live' && !(await confirmType('Turn on AUTO trading on your LIVE account?', 'LIVE'))) return;
      if(t.dataset.auto==='auto'&&await vps.command('start'))return;
      if(t.dataset.auto!=='auto'&&vps.active)await vps.command('pause');
      E.saveSettings({ automation: t.dataset.auto }); toast(`Automation: ${t.dataset.auto.toUpperCase()}`);
    }
    if (t.dataset.approve) { const r = await E.approve(t.dataset.approve); toast(r ? `Opened ${r.epic}` : 'Not executed — setup changed', r ? 'win' : 'warn'); }
    if (t.dataset.dismiss) E.dismiss(t.dataset.dismiss);
    if (t.dataset.exec) {
      const s = E.shots.get(t.dataset.exec); if (!s) return;
      if (E.env === 'live' && !(await confirmType(`Place a LIVE ${s.dirTxt} on ${s.epic}?`, 'LIVE'))) return;
      const r = await E.execute(s, { manual: true }); toast(r ? `Opened ${r.epic} ${s.dirTxt}` : 'Blocked by the risk engine — see Activity', r ? 'win' : 'warn');
    }
    if (t.dataset.quick) { ticketDir = Number(t.dataset.quick); stab = 'ticket'; document.querySelectorAll('[data-st]').forEach((b) => b.classList.toggle('on', b.dataset.st === 'ticket')); document.getElementById('side').__ticket = null; }
    if (t.dataset.tdir) ticketDir = Number(t.dataset.tdir);
    if (t.id === 'tsend') {
      const o = { epic: sel, dir: ticketDir, size: $('#tsize').value, stop: $('#tstop').value, tp: $('#ttp').value };
      if (E.env === 'live' && !(await confirmType(`Send a LIVE ${ticketDir > 0 ? 'BUY' : 'SELL'} ${o.size} ${sel}?`, 'LIVE'))) return;
      const c = await E.manualOrder(o); toast(`Filled @ ${c.level}`, 'win');
    }
    if (t.dataset.close) { t.disabled = true; try { await E.closePosition(t.dataset.close); toast('Close sent'); } finally { t.disabled = false; } }
    if (t.dataset.closeAll != null && !closingAll && E.positions.length) {
      const ids = E.positions.map((p) => p.dealId);
      const ok = E.env === 'live' ? await confirmType(`Close all ${ids.length} LIVE Capital.com positions?`, 'LIVE') : await ask(`Close all ${ids.length} Capital.com positions?`);
      if (!ok) return;
      closingAll = true; dirty = true; let sent = 0;
      try { for (const id of ids) { try { await E.closePosition(id, { refresh: false }); sent++; } catch (err) { log.error('capital', `Close ${id} failed: ${err.message}`); } } await E.pollPositions(); }
      finally { closingAll = false; dirty = true; }
      toast(`${sent}/${ids.length} close requests sent`, sent === ids.length ? 'win' : 'warn');
    }
    if(t.hasAttribute('data-journal')){
      const id=E.account?.accountId,env=E.env;
      const cached=()=>E.signedIn&&E.account?.accountId===id&&E.env===env?E.trades.filter(t=>t.env===env&&t.accountId===id):[];
      return journal(dayKey(),async()=>{await latestCapital();return cached()},(rows,date,stale)=>exportCSV('stats',rows,date,stale),cached);
    }
    if(t.hasAttribute('data-daycsv')||t.dataset.csv){
      if(t.dataset.csv==='candidates')return exportCSV('candidates');
      const id=E.account?.accountId,env=E.env,date=dayKey();
      const cached=()=>E.signedIn&&E.account?.accountId===id&&E.env===env?E.trades.filter(t=>t.env===env&&t.accountId===id):[];
      const snap=await latestForExport(latestCapital,cached);
      if(!E.signedIn||E.account?.accountId!==id||E.env!==env)return toast('Account changed. Retry the export.','warn');
      if(!snap.fresh)toast('Sync pending; CSV contains saved transactions only','warn');
      return t.dataset.csv?exportCSV(t.dataset.csv,snap.rows,'',!snap.fresh):exportCSV('stats',sessions(snap.rows,date).flat(),date,!snap.fresh);
    }
    if (t.id === 'signout') { await E.logout(); renderLogin(); }
    if (t.id === 'ai') {
      if (E.reviewOn()) { E.saveSettings({ aiReview: false, turbo: false }); toast('AI OFF — Nexus trades on its own, no AI calls'); }
      else if (!turboCfg.configured) toast('No AI is reachable right now.', 'warn');
      else { E.saveSettings({ aiReview: true }); toast(`AI ON — ${BRAIN[E.brain()] || 'the AI'} reviews every Nexus trade first`, 'win'); }
    }
    if (t.id === 'turbo') {
      if (!turboCfg.configured) { toast('Turbo AI is not reachable right now — try again in a moment.', 'warn'); turboStatus().then((x) => { turboCfg = x; E.turboCfg = x; dirty = true; }); return; }
      if (!E.s.turbo && E.env === 'live' && !(await confirmType('Turn on Turbo AI on your LIVE account? Jev and Groq will open and close real trades (every order still passes the risk engine).', 'LIVE'))) return;
      E.saveSettings(E.s.turbo ? { turbo: false } : { turbo: true, aiReview: true }); toast(E.s.turbo ? `Turbo AI ON — ${BRAIN[E.brain()] || 'AI'} now open and close trades` : 'Turbo AI OFF — the AI keeps reviewing Nexus trades (switch AI off to stop it)', E.s.turbo ? 'win' : ''); if (E.s.turbo) E.turboTick(true);
    }
    if (t.id === 'ver') notice(`Nexus CFDs Trader v${VERSION} (this page)\nDeployed: v${serverVer?.capital ?? '?'} · build ${serverVer?.build ?? '?'}\n${serverVer?.commitMessage ? `Commit: ${serverVer.commitMessage}\n` : ''}Strategy: ${STRATEGY_VERSION}`);
  } catch (err) { toast(err.message, 'loss'); }
  dirty = true;
});
// Consume the wheel only when the pointer is over a price canvas, including Ctrl+wheel browser zoom.
document.addEventListener('wheel', (e) => {
  const cv = e.target.closest?.('#chart, .open-card canvas');
  if (!cv) return;
  e.preventDefault();
  if (cv.id === 'chart') {
    mainZoom = zoomStep(mainZoom, e.deltaY < 0 ? 'in' : 'out');
    $('#zoom-label').textContent = zoomText(mainZoom);
    chart();
  } else {
    const p = cv.closest('[data-position]'); if (!p) return;
    const id = p.dataset.position;
    positionZoom.set(id, zoomStep(positionZoom.get(id) || 1, e.deltaY < 0 ? 'in' : 'out'));
    renderOpenCharts();
  }
}, { passive: false });
document.addEventListener('change', (e) => {
  const t = e.target;
  if (t.id === 'display-ccy') fx.set(t.value);
  if(t.id==='acct'&&vps.active){t.value=E.account.accountId;return toast('Stop your Server session before switching accounts.','warn');}
  if (t.id === 'acct') E.switchAccount(t.value).catch((err) => toast(err.message, 'loss'));
  if (t.dataset.mode) E.saveSettings({ modes: { ...E.s.modes, [t.dataset.mode]: t.checked } });
  if (t.dataset.risk) E.saveSettings({ riskPct: { ...E.s.riskPct, [t.dataset.risk]: Math.max(0.05, Math.min(5, Number(t.value))) } });
  if (t.dataset.mgr) E.saveSettings({ manager: { ...E.s.manager, [t.dataset.mgr]: Number(t.value) } });
  if (t.dataset.flag) E.saveSettings({ [t.dataset.flag]: t.value === '1' });
  if (t.dataset.mode === 'SCALP' || t.dataset.flag === 'quickScalp') {
    if (vps.active) toast('Saved for the next Server start. Check positions before restarting.', 'warn');
    else if (E.s.quickScalp && !E.s.modes.SCALP) toast('Turn on Scalping to scan for scalp entries.', 'warn');
  }
  if (t.dataset.pyr) E.saveSettings({ pyramid: { ...E.s.pyramid, on: t.value === '1' } });
  if (t.dataset.sets) E.saveSettings({ [t.dataset.sets]: t.value });
  if (t.dataset.set === 'turboEveryS') t.value = Math.max(15, Number(t.value) || 30);
  if (t.dataset.set) E.saveSettings({ [t.dataset.set]: t.dataset.set === 'watchlist' ? t.value.split(/[,\s]+/).map((x) => x.trim().toUpperCase()).filter(Boolean) : Number(t.value) });
  if (t.dataset.set === 'watchlist') E.loadMarkets().then(() => { dirty = true; });
  dirty = true;
});
document.addEventListener('input', (e) => { if (['tsize', 'tstop', 'ttp', 'wsearch'].includes(e.target.id)) dirty = true; });
for (const ev of ['change', 'quotes', 'shots', 'positions', 'opened', 'closed', 'pending', 'signal']) E.on(ev, () => { dirty = true; });
E.on('opened', (t) => toast(`${(ORIGIN[t.origin] || ORIGIN.nexus)[1]} opened ${t.epic} ${t.dir > 0 ? 'BUY' : 'SELL'} · ${t.expectedR?.toFixed(1)}R plan`, 'win'));
E.on('opened', (t) => { lastOpenedFollow = { epic: t.epic, at: Date.now() }; if (follow) selectMarket(t.epic); });
E.on('opened', (t) => { if (t.origin && t.origin !== 'nexus') log.info('turbo', `${(ORIGIN[t.origin] || ['', t.origin])[1]} opened ${t.epic}`); });
E.on('closed', (t) => toast(`Closed ${t.epic} · ${t.realizedR ?? '?'}R${t.exitReason === 'AI_CLOSE' ? ` · ${exitTxt(t)}` : ''}`, t.pl > 0 ? 'win' : 'loss'));
// Trade sounds (same as Nexus Binary): placed, won, lost.
E.on('opened', () => sounds.play('place')); E.on('closed', (t) => sounds.play(t.pl > 0 ? 'win' : 'loss')); E.on('pending', () => sounds.play('place'));
E.on('pending', (s) => toast(`Approval needed: ${s.epic} ${s.dirTxt}`, 'warn'));
window.addEventListener('resize', () => { dirty = true; });
addEventListener('nexus:ccy', () => { dirty = true; });

// ---------------- engine controls (phone centre button, Engine sheet, cockpit) — same as Nexus Binary
let stoppedByYou = false;
const OCLS = { nexus: 'nexus', 'nexus+jev': 'nj', 'nexus+groq': 'ng', 'nexus+gemini': 'ngem', 'nexus+jev+groq': 'njg', 'nexus+jev+groq+gemini': 'trio', jev: 'jev', groq: 'groq', gemini: 'gemini', 'jev+groq': 'duo', 'jev+groq+gemini': 'trio', 'nexus+turbo': 'nexus', turbo: 'duo' };
function pilotModel() {
  const s = E.summary(), bal = s.balance ?? 0, br = dailyBreaker(E.trades, bal, E.s.dailyLossPct), dayPl = (br.pl || 0) + (s.pl || 0);
  const start = new Date(); start.setHours(0, 0, 0, 0);
  const today = E.trades.filter((t) => t.status === 'closed' && t.closedAt >= start.getTime()), w = today.filter((t) => t.pl > 0).length, l = today.filter((t) => t.pl < 0).length;
  const st = !E.signedIn ? 'off' : vps.running?'run':E.s.automation === 'auto' ? 'run' : E.s.automation === 'confirm' ? 'confirm' : stoppedByYou ? 'stop' : 'pause';
  const ai = E.s.turbo ? 'turbo' : E.s.aiReview ? 'review' : 'off', brain = E.brain();
  const NAME = { both: 'Jev + Groq', trio: 'Jev + Groq + Gemini AI', jev: 'Jev', groq: 'Groq', gemini: 'Gemini AI' };
  const lanes = ai === 'off' ? [] : ai === 'review' ? [{ who: `${brain === 'split' ? BRAIN.split : NAME[brain] || 'AI'} review`, cls: brain === 'split' || brain === 'trio' || brain === 'both' ? 'trio' : brain || 'nexus', tone: brain ? 'ok' : 'bad', progress: 1, label: brain ? 'Checking' : 'No AI', text: 'Every trade Nexus wants to open is checked by the AI first' }]
    : E.activeLanes().map(([k, b]) => { const x = E.laneStatus(k, b); return { who: k === 'main' ? NAME[b] || 'AI' : NAME[k], cls: k === 'main' ? (b === 'both' ? 'duo' : b === 'trio' ? 'trio' : b) : k, tone: x.tone, progress: x.progress, text: x.text, label: x.tone === 'work' ? 'Deciding' : x.tone === 'warn' ? 'Paused' : x.tone === 'bad' ? 'Issue' : x.tone === 'idle' || x.tone === 'off' ? 'Standby' : 'Ready' }; });
  const openRows = E.positions.map((p) => { const plan = E.plans.get(p.dealId); const o = plan?.origin || 'nexus'; return { sym: p.name || p.epic, type: `${p.dir > 0 ? 'BUY' : 'SELL'} ${p.size}${plan?.mode ? ` · ${plan.mode}` : ''}`, by: (ORIGIN[o] || ORIGIN.nexus)[1], byCls: OCLS[o] || 'nexus', pl: p.upl, open: true }; });
  const closed = E.trades.filter((t) => t.status === 'closed').slice(-6).reverse().map((t) => ({ sym: E.markets.get(t.epic)?.name || t.epic, type: `${t.dir > 0 ? 'BUY' : 'SELL'} · ${t.mode || ''}`, by: (ORIGIN[t.origin] || ORIGIN.nexus)[1], byCls: OCLS[t.origin] || 'nexus', pl: t.pl }));
  return {
    logo: '/assets/engine-icon.webp', brand: 'CFDS', title: 'Nexus CFDs engine', env: SIM ? 'SIMULATOR' : E.signedIn ? `${(E.env || '').toUpperCase()} · ${E.account?.accountName || ''}` : 'Not linked', real: E.env === 'live',
    state: st, stateText: vps.state?'Server · '+vps.state:st === 'confirm' ? 'Asks first' : null, pl: dayPl, plLabel: "Today's P/L", stop: bal * E.s.dailyLossPct / 100, target: null,
    stopHint: 'Stop: switch to Signals and close every open position',
    ctlNote: st === 'off' ? 'Link Capital.com first.' : st === 'run' ? 'Trading automatically. Pause keeps managing open positions but opens nothing new; Stop also closes them.' : st === 'confirm' ? 'Nexus asks you before each trade. Start = fully automatic.' : 'Paused — Nexus still watches the markets and manages open positions, but opens nothing new.',
    tel: [['Balance', money(s.balance)], ['W / L', `<em class="up">${w}</em><i>/</i><em class="down">${l}</em>`], ['Win rate', w + l ? `${Math.round((100 * w) / (w + l))}%` : '—'], ['Open', `${s.open}<i>/${E.positionLimit('SCALP')}</i>`]],
    lanes, rows: [...openRows, ...closed],
    auto: E.s.automation, autoOpts: [['signals', 'Signals only'], ['confirm', 'Ask me'], ['auto', 'Automatic']],
    ai, aiOpts: [['off', 'Nexus alone'], ['review', 'AI checks Nexus', !turboCfg.configured], ['turbo', 'AI trades too', !turboCfg.configured]],
    brain: E.s.turboEngine, brainOpts: [['both', 'Jev + Groq + Gemini AI', !(turboCfg.jev && turboCfg.groq && turboCfg.gemini)], ['jev', 'Jev', !turboCfg.jev], ['groq', 'Groq', !turboCfg.groq], ['gemini', 'Gemini AI', !turboCfg.gemini], ['split', 'Three separately', !(turboCfg.jev && turboCfg.groq && turboCfg.gemini)]],
    aiNote: ai === 'off' ? 'Nexus trades by its own rules — no AI calls.' : ai === 'review' ? 'Each AI checks Nexus independently. Nexus trades after its rules and one AI agree.' : 'Each connected AI can independently take a qualified shot. Every order still passes Nexus risk checks.',
    fields: [{ k: 'riskPct.SWING', label: 'Risk per SWING trade (%)', value: E.s.riskPct.SWING, step: '0.05' }, { k: 'riskPct.DAY', label: 'Risk per DAY trade (%)', value: E.s.riskPct.DAY, step: '0.05' }, { k: 'maxOpen', label: 'Max open positions', value: E.s.maxOpen, step: '1' }, { k: 'dailyLossPct', label: 'Daily loss limit (%)', value: E.s.dailyLossPct, step: '0.5' }],
    links: [['Activity', 'activity'], ['All settings', 'more']],
  };
}
const pilot = mountPilot({ theme: 'cfd', fabId: 'pfab', model: pilotModel, act: async (name, v) => {
  if (name === 'play' || (name === 'auto' && v === 'auto')) {
    if (E.env === 'live' && E.s.automation !== 'auto' && !(await confirmType('Start automatic trading on your LIVE Capital.com account?', 'LIVE'))) return;
    if(await vps.command('start'))return;
    stoppedByYou = false; E.saveSettings({ automation: 'auto' }); toast('Nexus is trading automatically', 'win');
  } else if (name === 'pause') { if(await vps.command('pause'))return; E.saveSettings({ automation: 'signals' }); toast('Paused — open positions are still managed, nothing new opens'); }
  else if (name === 'stop') {
    const n = E.positions.length;
    if (n && !await ask(`Stop Nexus and close ${n} open position${n > 1 ? 's' : ''} now?`)) return;
    if(vps.enabled){await vps.command('stop');if(vps.active)return;}
    stoppedByYou = true; E.saveSettings({ automation: 'signals' });
    for (const p of [...E.positions]) await E.closePosition(p.dealId).catch((e) => toast(e.message, 'loss'));
    toast(n ? `Stopped — closing ${n} position${n > 1 ? 's' : ''}` : 'Stopped', 'warn');
  } else if (name === 'auto') { if(vps.active)await vps.command('pause'); stoppedByYou = false; E.saveSettings({ automation: v }); }
  else if (name === 'ai') {
    if (v === 'off') E.saveSettings({ aiReview: false, turbo: false });
    else if (v === 'review') E.saveSettings({ aiReview: true, turbo: false });
    else { if (!E.s.turbo && E.env === 'live' && !(await confirmType('Let Jev and Groq open and close trades on your LIVE account? Every order still passes the risk engine.', 'LIVE'))) return; E.saveSettings({ turbo: true, aiReview: true }); E.turboTick(true); }
  } else if (name === 'brain') E.saveSettings({ turboEngine: v });
  else if (name === 'field') { const [a, b] = v.k.split('.'); if (b) E.saveSettings({ [a]: { ...E.s[a], [b]: v.v } }); else E.saveSettings({ [a]: v.v }); }
  else if (name === 'link') { pilot.show(false); navTo(v || 'trade'); }
  dirty = true;
} });
E.on('change', () => pilot.update());

function frame() {
  followChart();
  if (dirty) { dirty = false; try {
    topbar();
    $('#open-count').textContent = E.positions.length;
    $('#follow-status').textContent = follow ? followReason : 'Manual chart selection';
    const toggle = $('#follow-toggle'); toggle.textContent = follow ? 'Auto-follow on' : 'Auto-follow off'; toggle.classList.toggle('on', follow); toggle.setAttribute('aria-pressed', String(follow));
    if (view === 'trade') { watchlist(); mhead(); chart(); primeStrip(); side(); dock(); ink('stabs'); ink('dtabs'); scanAt(); }
    else if (view === 'open') renderOpenCharts();
    else renderStats();
  } catch (err) { console.error(err); log.error('ui', err.message); } }
}
function scanAt() {
  const el = $('#scanat'); if (!el) return;
  el.hidden = !lastScan; if (lastScan) $('#scanago').textContent = ago(lastScan);
}
// Phone bottom bar: jumps to real sections of this page (and the matching tab).
const NAV = { trade: 'nav-trade', markets: 'nav-markets', signals: 'nav-signals', activity: 'nav-dock', more: 'nav-dock' };
function navTo(k) {
  showView('trade');
  if (k === 'signals' && stab !== 'shots') document.querySelector('[data-st="shots"]')?.click();
  if (k === 'activity' && dtab !== 'activity') document.querySelector('[data-dt="activity"]')?.click();
  if (k === 'more' && dtab !== 'settings') document.querySelector('[data-dt="settings"]')?.click();
  document.getElementById(NAV[k])?.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' });
  navOn(k);
}
const navOn = (k) => document.querySelectorAll('[data-nav]').forEach((b) => b.classList.toggle('on', b.dataset.nav === k));
if ('IntersectionObserver' in window) {
  const io = new IntersectionObserver((es) => { for (const x of es) if (x.isIntersecting && getComputedStyle($('#bnav')).display !== 'none') { const id = x.target.id; navOn(id === 'nav-dock' ? (dtab === 'settings' ? 'more' : 'activity') : Object.keys(NAV).find((k) => NAV[k] === id)); } }, { rootMargin: '-40% 0px -55% 0px' });
  Object.values(NAV).forEach((id) => { const el = document.getElementById(id); if (el) io.observe(el); });
}
setInterval(scanAt, 1000);
setInterval(frame, 400);
// The chart animates on its own (easing price, drawing lines, scan sweep) ~24 times a second while it is on screen.
let chartVis = true;
if ('IntersectionObserver' in window) new IntersectionObserver((es) => { chartVis = es.some((x) => x.isIntersecting); }).observe(document.getElementById('chart'));
let lastAnim = 0;
(function anim(t) { requestAnimationFrame(anim); if (document.hidden || !chartVis || t - lastAnim < 40) return; lastAnim = t; try { chart(); } catch { /* the full render reports errors */ } })(0);
setInterval(() => { dirty = true; }, 2000);

async function checkVersion() {
  try { serverVer = await (await fetch('/api/version', { cache: 'no-store' })).json(); } catch { serverVer = null; }
  const v = $('#ver');
  v.textContent = `v${VERSION}${serverVer?.build ? ` · ${serverVer.build}` : ''}`;
  v.classList.toggle('stale', !!serverVer && serverVer.capital !== VERSION);
  dirty = true;
}
checkVersion(); setInterval(checkVersion, 5 * 60e3);
log.info('capital', `Nexus CFDs Trader v${VERSION} starting${SIM ? ' in SIMULATOR mode' : ''}`);
(async () => { if (await E.restore()) dirty = true; renderLogin(); })();
