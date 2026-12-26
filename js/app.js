import {bridge,lastResults} from './vps-bridge.js';
// Nexus app: wires the modules together and drives the interface.
import { symIcon, typeIcon } from './bicons.js';
import { VERSION, APP_ID, EXTERNAL_LINKS } from './config.js';
import { $, esc, money, timeHMS, download, stamp, deviceGuess, maskId } from './util.js';
import { log } from './log.js';
import { settings } from './settings.js';
import { MarketFeed } from './market.js';
import { Scanner } from './scanner.js';
import { AccountConnection } from './connection.js';
import { Ledger } from './ledger.js';
import { Engine } from './engine.js';
import { KeepAlive } from './keepalive.js';
import { mountLiveGuard, mobileLiveGuard } from './live-guard.js';
import { Cockpit } from './cockpit.js';
import { fx } from './fx.js';
import { sounds } from './sound.js';
import * as auth from './auth.js';
import { PAGES, cockpitHTML, bindCockpit } from './pages.js';
import { turboStatus, installTurboSim } from './turbo.js';
import { learningNote } from './learn-note.js';
import { ProofSync } from './proof-sync.js';
import { Prefs } from './prefs.js';
import { icon } from './icons.js';
import { isAdmin, scrub, scrubDom, applyRole } from './role.js';
import { lessons } from './lessons.js';
import { shared } from './shared.js';
setTimeout(() => lessons.summary('binary').catch(() => {}), 3000);
addEventListener('nexus:learning', (e) => { if (e.detail.platform !== 'binary') return; const n = learningNote(e.detail); toast(n.text, n.kind); }); // the AI's learning status for the dashboard

// Pages only admins see: how Nexus scans and decides, and its internal activity log.
const ADMIN_PAGES = new Set(['scanner', 'activity', 'learning']);
const allowed = (k) => isAdmin() || !ADMIN_PAGES.has(k);

const SIM = new URLSearchParams(location.search).has('sim');
if (SIM) installTurboSim();
const market = new MarketFeed();
const scanner = new Scanner(market, settings);
const conn = new AccountConnection();
const ledger = new Ledger();
const engine = new Engine({ market, scanner, conn, ledger, settings });
const keep = new KeepAlive();
const vps=bridge('binary',()=>({account:conn.connected?conn.account?.account_id:null,environment:conn.type,settings:settings.get(),release:()=>shared.release()}),()=>{dirtyFlag=true;});
engine.remote=vps;
Object.defineProperty(engine,'remoteRunning',{get:()=>vps.running});
shared.onLost = () => { if (engine.running) engine.stop('another_device'); };

export const ctx = { SIM, VERSION, turboCfg: { configured: false }, toggleTurbo, APP_ID, settings, market, scanner, conn, ledger, engine, keep, log, sounds, auth,
  toast, confirmModal, go, debugReport, downloadDebug, openCockpit, startBot, stopBot, switchAccount, dirty: () => { dirtyFlag = true; } };
window.nexus = ctx; // for debugging from the browser console

let current = null;
let dirtyFlag = true;
const cockpit = new Cockpit(() => scrub(cockpitHTML(ctx)), (root) => bindCockpit(root, ctx));
ctx.cockpit = cockpit;

// ---------- navigation ----------
const svg = (k) => icon(k);

function renderNav() {
  const sv = $('#side-foot .ver'); if (sv) sv.textContent = `Version ${VERSION}`;
  applyRole();
  const items = Object.entries(PAGES).filter(([k]) => allowed(k)).map(([k, p]) => `<a href="#${k}" data-k="${k}">${svg(k)}${esc(p.nav)}</a>`);
  const ext = EXTERNAL_LINKS.filter((l) => l.url).map((l) => `<a class="ext" href="${esc(l.url)}" target="_blank" rel="noopener">${svg('ext')}${esc(l.label)} ↗</a>`);
  $('#nav').innerHTML = items.join('') + ext.join('');
}

function go(name) { if (location.hash !== `#${name}`) location.hash = name; else route(); }

// Page changes: the old page slides out, a livery-coloured wipe sweeps across, and the new page's panels
// come in one after another (like cars leaving the pit lane). Skipped for "reduce motion".
let routeSeq = 0;
const reduceMotion = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
function wipe() {
  let w = document.getElementById('pw-wipe');
  if (!w) { w = document.createElement('div'); w.id = 'pw-wipe'; w.innerHTML = '<i></i><i></i><i></i>'; document.body.appendChild(w); }
  w.classList.remove('go'); void w.offsetWidth; w.classList.add('go');
  clearTimeout(w.__t); w.__t = setTimeout(() => w.classList.remove('go'), 750); // nothing lingers after the sweep
}
async function route() {
  const name = (location.hash || '#dashboard').slice(1).split('?')[0];
  const page = PAGES[name] && allowed(name) ? name : 'dashboard';
  if (current?.name === page) return;
  const seq = ++routeSeq;
  const p = PAGES[page];
  document.querySelectorAll('#nav a, #mobilebar [data-tab]').forEach((a) => a.classList.toggle('on', (a.dataset.k || a.dataset.tab) === page));
  document.body.classList.remove('drawer');
  $('#side').classList.remove('open');
  const old = $('#page');
  const animate = !!current && !reduceMotion();
  if (animate) sounds.play('nav');
  if (animate) { old.classList.add('pw-leave'); document.querySelector('.top')?.classList.add('pw-leave'); wipe(); await new Promise((r) => setTimeout(r, 190)); if (seq !== routeSeq) return; }
  current?.page.unmount?.(ctx);
  current = { name: page, page: p, cache: new Map() };
  $('#pg-eyebrow').textContent = scrub(p.eyebrow);
  $('#pg-title').textContent = scrub(p.title);
  $('#pg-sub').textContent = scrub(p.sub);
  // A fresh element each time, so listeners a page adds to its container never pile up.
  const fresh = document.createElement('div'); fresh.id = 'page';
  if (animate) fresh.className = 'pw-enter';
  old.replaceWith(fresh);
  const top = document.querySelector('.top');
  if (top) { top.classList.remove('pw-leave'); if (animate) { top.classList.remove('pw-title-in'); void top.offsetWidth; top.classList.add('pw-title-in'); } }
  p.mount(fresh, ctx);
  scrubDom(fresh);
  update(true);
  window.scrollTo({ top: 0, behavior: 'instant' in window ? 'instant' : 'auto' });
  if (animate) setTimeout(() => fresh.classList.remove('pw-enter'), 1100);
}

// Replace a block's HTML only when it actually changed (keeps focus and typing intact).
export function paint(id, html) {
  const el = document.getElementById(id);
  if (!el) return;
  if (el.__html !== html) { el.innerHTML = scrub(html); el.__html = html; }
}

// ---------- header, banners, update loop ----------
function header() {
  const s = settings.get();
  const sum = scanner.summary();
  $('#h-scan').textContent = Number.isFinite(sum.avgQuality) ? `${Math.round(sum.avgQuality)}` : '—';
  const rs = engine.rs || lastResults(engine);
  const m=vps.metrics;
  const pl = vps.active ? m?.pl : rs ? rs.sessionPL : 0;
  const plEl = $('#h-pl');
  plEl.textContent = Number.isFinite(pl)?money(pl, { sign: true }):'—';
  plEl.className = `v ${pl < 0 ? 'down' : 'up'}`;
  $('#h-pl-sub').textContent = vps.active ? 'Server · '+(m?.counts ? m.counts.placed+(m.counts.placed===1?' trade':' trades') : vps.state) : rs?.rows ? 'Last session · '+rs.placed+' trades' : rs ? `${engine.session.accountType} · ${rs.placed} trades` : 'no session';
  const linked = conn.connected;
  const chips = [
    `<span class="chip ${market.state === 'live' ? 'ok' : ''}"><span class="dot ${market.state === 'live' ? 'on' : market.state === 'error' ? 'off' : 'warn'}"></span>${icon('activity')}Market ${market.state === 'live' ? 'live' : esc(market.state)}</span>`,
    `<span class="chip ${linked ? 'ok' : ''}"><span class="dot ${linked ? 'on' : conn.state === 'reconnecting' ? 'warn' : ''}"></span>${icon('link')}${linked ? 'Deriv linked' : conn.state === 'reconnecting' ? 'Reconnecting…' : 'Deriv not linked'}</span>`,
    linked ? `<span class="chip ${conn.type === 'real' ? 'real' : 'ok'}"><span class="dot ${conn.type === 'real' ? 'off' : 'on'}"></span>${icon('wallet')}${conn.type === 'real' ? 'REAL account' : 'Demo account'}</span>` : '',
    `<span class="chip"><span class="dot ${engine.running ? 'on' : ''}"></span>${icon('power')}${vps.state ? 'Server · '+vps.state : engine.running ? 'Automation on' : 'Automation off'}</span>`,
    `<button class="chip btn turbochip ${settings.get().turbo && ctx.turboCfg.configured ? 'on' : ''}" data-act="turbo" type="button" title="${ctx.turboCfg.configured ? 'Turbo AI co-pilot' : 'Needs a Jev (AI Gateway) key or GROQ_API_KEY'}">${icon('zap')}Turbo AI${settings.get().turbo ? ' on' : ''}</button>`,
    `<button class="chip btn" data-act="cockpit" type="button">${icon('pip')}${cockpit.isOpen ? 'Cockpit live' : 'Open cockpit'}</button>`,
    prefs.active ? `<span class="chip ${prefs.error ? '' : 'ok'}" title="${prefs.error ? esc(prefs.error) : prefs.persistent ? 'Settings, page, demo/real and automation state are saved to your Deriv login' : 'Saving is only temporary on this server'}">${icon('cloud')}${prefs.error ? 'Not saved' : 'Saved to account'}</span>` : '',
    SIM ? '<span class="chip" style="border-color:#f5b942;color:#f5d58a">SIMULATOR</span>' : '',
  ];
  paint('h-chips', chips.join(''));
  $('#hide-bal').textContent = s.hideBalances ? 'Show balances' : 'Hide balances';
  paint('side-ccy', `<span>Show amounts in</span>${fx.switchHTML()}`);
  document.documentElement.classList.toggle('real', linked && conn.type === 'real');
  const logo = linked && conn.type === 'real' ? '/assets/logo-real.webp' : '/assets/logo-demo.webp';
  if (!$('#brand-img').src.endsWith(logo)) $('#brand-img').src = logo;

  const b = [];
  if (SIM) b.push('<div class="banner info"><b>Simulator</b><span>Nothing here touches Deriv. Ticks come from a fair random generator so you can test settings safely.</span></div>');
  if (linked && conn.type === 'real') b.push('<div class="banner real"><b>REAL MONEY</b><span>Nexus is connected to your real account. Every trade uses real funds.</span></div>');
  if (keep.isLeader === false) b.push('<div class="banner warn"><b>View-only tab</b><span>Nexus is already running in another tab of this browser. Close it to trade from this tab.</span></div>');
  if (conn.state === 'reconnecting') b.push('<div class="banner warn"><b>Reconnecting</b><span>The trading connection dropped. Automation is paused until Nexus reconnects and re-checks open contracts.</span></div>');
  if (conn.error && conn.state !== 'reconnecting') b.push(`<div class="banner err"><b>Deriv link</b><span>${esc(conn.error)}</span></div>`);
  paint('banners', b.join(''));

  // Phone: trading-app tab bar with the Start/Stop "launch" button in the middle.
  const tab = (k, ic, label) => `<a href="#${k}" data-tab="${k}" class="${current?.name === k ? 'on' : ''}">${icon(ic)}<span>${label}</span></a>`;
  const center = !conn.connected
    ? '<button class="pw-fab connect" data-act="connect" type="button" aria-label="Connect Deriv"><img src="/assets/scanner-on.webp" alt=""></button>'
    : (engine.running||vps.running)
      ? `<button class="pw-fab stop" data-act="stop" type="button" aria-label="Stop automation">${icon('stop')}</button>`
      : `<button class="pw-fab go ${conn.type === 'real' ? 'real' : ''}" data-act="start" type="button" aria-label="Start automation">${icon('play')}</button>`;
  const mb = `${tab('dashboard', 'dashboard', 'Home')}${isAdmin() ? tab('scanner', 'scanner', 'Scanner') : tab('automation', 'automation', 'Auto')}<div class="pw-fabwrap">${center}<span class="${pl < 0 ? 'down' : 'up'}">${esc(money(pl, { sign: true }))}</span></div>${tab('performance', 'performance', 'Results')}<button type="button" data-act="more" class="${document.body.classList.contains('drawer') ? 'on' : ''}">${icon('menu')}<span>More</span></button>`;
  paint('mobilebar', mb);
}

function update(force = false) {
  if (!force && !dirtyFlag) return;
  dirtyFlag = false;
  header();
  try { current?.page.update?.(ctx, paint); } catch (e) { log.error('ui', `Page update failed: ${e.message}`); }
  cockpit.update();
}

// ---------- actions ----------
function toast(msg, kind = '') {
  const el = document.createElement('div');
  el.className = `toast ${kind}`;
  el.innerHTML = '<i></i><span></span>'; el.lastChild.textContent = scrub(msg);
  const close = document.createElement('button'); close.type = 'button'; close.textContent = '×';
  close.setAttribute('aria-label', 'Dismiss notification');
  close.style.cssText = 'margin-left:auto;border:0;background:transparent;color:inherit;font-size:18px;line-height:1;cursor:pointer';
  close.onclick = () => el.remove(); el.appendChild(close);
  $('#toasts').appendChild(el);
  setTimeout(() => el.remove(), kind === 'warn' ? 7000 : 3500);
  while ($('#toasts').children.length > 4) $('#toasts').firstChild.remove();
}

// Win / loss pop-up with the trade's details. Stays 9 s (hover to keep it), newest on top, max 3.
const ORIGIN_LABEL = { nexus: 'Nexus Engine', jev: 'Jev AI', groq: 'Groq AI', gemini: 'Gemini AI', 'jev+groq': 'Jev + Groq', 'jev+groq+gemini': 'Jev + Groq + Gemini', turbo: 'Turbo AI', 'nexus+turbo': 'Nexus · AI-confirmed', 'nexus+jev': 'Nexus + Jev', 'nexus+groq': 'Nexus + Groq', 'nexus+gemini': 'Nexus + Gemini', 'nexus+jev+groq': 'Nexus + Jev + Groq', 'nexus+jev+groq+gemini': 'Nexus + Jev + Groq + Gemini' };
function tradeCard(t) {
  if (settings.get().tradePopups === false) return;
  const wrap = $('#tradecards') || (() => { const w = document.createElement('div'); w.id = 'tradecards'; document.body.appendChild(w); return w; })();
  const win = t.profit > 0;
  const secs = t.settled_at && t.placed_at ? Math.max(0, Math.round((Date.parse(t.settled_at) - Date.parse(t.placed_at)) / 1000)) : null;
  const pl = t.session_pl_after;
  const el = document.createElement('div');
  el.className = `tradecard ${win ? 'win' : 'loss'}`;
  el.setAttribute('role', 'status');
  // Compact: one line with the result, one quiet line of details. Tap to see more.
  const who = scrub(ORIGIN_LABEL[t.origin] || 'Nexus');
  el.innerHTML = `<div class="tc-row"><span class="tc-dot"></span><div class="tc-main"><div class="tc-title">${typeIcon(t)}${esc(t.label || t.contract_type)} <span class="dim">·</span> ${symIcon(t.symbol)}${esc(t.symbol)}</div>
      <div class="tc-sub">${esc(who)} · stake ${money(t.stake)}${secs != null ? ` · ${secs}s` : ''}${pl != null ? ` · session <b class="${pl < 0 ? 'down' : 'up'}">${money(pl, { sign: true })}</b>` : ''}</div></div>
      <div class="tc-amt">${money(t.profit, { sign: true })}</div><button class="tc-x" type="button" aria-label="Close">×</button></div>
    <div class="tc-more">${t.entry_spot != null ? `Entry ${esc(String(t.entry_spot))} → exit ${esc(String(t.exit_spot ?? '—'))} · ` : ''}${win ? `Paid ${money(t.stake + t.profit)}` : `Would have paid ${money(t.payout)}`} · ${esc((conn.type || 'demo').toUpperCase())} · ${new Date(t.settled_at || Date.now()).toLocaleTimeString('en-GB', { hour12: false })}</div>
    <div class="tc-bar"></div>`;
  el.onclick = (e) => { if (!e.target.closest('.tc-x')) el.classList.toggle('open'); };
  let timer = null; const close = () => { el.classList.add('out'); setTimeout(() => el.remove(), 250); };
  const arm = () => { clearTimeout(timer); timer = setTimeout(close, window.innerWidth <= 860 ? 5000 : 9000); el.classList.remove('paused'); };
  el.querySelector('.tc-x').onclick = close;
  el.onmouseenter = () => { clearTimeout(timer); el.classList.add('paused'); };
  el.onmouseleave = arm;
  wrap.prepend(el); arm();
  while (wrap.children.length > (window.innerWidth <= 860 ? 1 : 3)) wrap.lastChild.remove();
}

function confirmModal({ title, body, confirm = 'Confirm', danger = false, typeToConfirm = null }) {
  return new Promise((resolve) => {
    const m = $('#modal');
    m.innerHTML = `<div class="modal-back"><div class="modal" role="dialog" aria-modal="true"><h3>${esc(title)}</h3><div class="cap" style="font-size:13.5px;line-height:1.6">${body}</div>
      ${typeToConfirm ? `<div class="field" style="margin-top:12px"><label>Type <b>${esc(typeToConfirm)}</b> to continue</label><input class="input" id="m-type" autocomplete="off"></div>` : ''}
      <div class="row" style="justify-content:flex-end;margin-top:16px"><button class="btn" id="m-no" type="button">Cancel</button><button class="btn ${danger ? 'danger' : 'primary'}" id="m-yes" type="button" ${typeToConfirm ? 'disabled' : ''}>${esc(confirm)}</button></div></div></div>`;
    const done = (v) => { m.innerHTML = ''; resolve(v); };
    $('#m-no').onclick = () => done(false);
    $('#m-yes').onclick = () => done(true);
    if (typeToConfirm) $('#m-type').oninput = (e) => { $('#m-yes').disabled = e.target.value.trim().toUpperCase() !== typeToConfirm; };
    m.querySelector('.modal-back').onclick = (e) => { if (e.target.classList.contains('modal-back')) done(false); };
  });
}

const prefs = new Prefs({ settings, conn, engine });
const proofSync = new ProofSync(scanner); // shadow evidence backed up against your Deriv login (not in the simulator)
if (!SIM) scanner.archive = proofSync; // cloud tick archive for the history replay (quietly skipped until signed in)
ctx.prefs = prefs;
ctx.afterSignIn = async () => { const lo = await prefs.restore(); if (!SIM) proofSync.start(); if (lo?.page && lo.page !== 'dashboard' && lo.page !== 'connect') go(lo.page); return lo; };
ctx.resumeAutomation = () => resumeAutomation();

// Automation was running when you left: resume it (after a short countdown you can cancel).
async function resumeAutomation() {
  if(vps.enabled)return;
  for (let i = 0; i < 60 && market.state !== 'live'; i++) await new Promise((r) => setTimeout(r, 1000));
  if (market.state !== 'live' || engine.running) return;
  let cancelled = false;
  const b = document.createElement('div'); b.id = 'resumebar'; b.className = 'banner warn';
  const paint = (n) => { b.innerHTML = `<b>Resuming</b><span>Automation was running when you left — restarting on your ${esc(conn.type.toUpperCase())} account in ${n} s.</span><button class="btn sm" type="button" style="margin-left:auto">Don't resume</button>`; b.querySelector('button').onclick = () => { cancelled = true; b.remove(); prefs.schedule(0); log.info('prefs', 'Resume cancelled'); }; };
  paint(5); document.getElementById('banners')?.before(b);
  for (let n = 4; n >= 0 && !cancelled; n--) { await new Promise((r) => setTimeout(r, 1000)); if (!cancelled) paint(n); }
  b.remove();
  if (cancelled || engine.running || !conn.connected) return;
  log.info('prefs', 'Automation resumed where you left off'); startBot(); toast('Automation resumed', 'win');
}

async function switchAccount(type) {
  if (type === conn.type && conn.connected) return;
  if (type === 'real') {
    const ok = await confirmModal({ title: 'Switch to your REAL account?', body: 'Nexus will trade with real money. Stakes, recovery and stop rules apply exactly as set. Real mode always requires a confirmed positive edge before any automatic trade.', confirm: 'Use real account', danger: true, typeToConfirm: 'REAL' });
    if (!ok) return;
  }
  if(vps.active)return toast('Stop your current Server session before switching accounts.', 'warn');
  if (engine.running) engine.stop('account_switch');
  await conn.switchTo(type);
  scanner.setAccount(conn.type, conn.currency);
  prefs.schedule(300);
  dirtyFlag = true;
}

async function toggleTurbo() {
  if (!ctx.turboCfg.configured) { location.hash = 'automation'; return toast('No AI is reachable right now — check Automation → AI.', 'warn'); }
  const on = !settings.get().turbo;
  if (on && conn.type === 'real' && conn.connected && !(await confirmModal({ title: 'Turn on Turbo AI on your REAL account?', body: 'The AI will place its own trades at your base stake, across all markets and trade types, and review every Nexus trade — all within your session stop-loss and limits.', confirm: 'Turn on', danger: true }))) return;
  settings.update(on ? { turbo: true, aiReview: true } : { turbo: false }); // Turbo on switches the AI on; Turbo off leaves the AI reviewing
  log.info('turbo', `Turbo AI ${on ? 'ON (AI trades + reviews)' : 'OFF — AI stays on as reviewer'}`);
  toast(on ? (engine.running ? 'Turbo AI ON — the AI trades and reviews Nexus' : 'Turbo AI armed — it starts when you start automation') : 'Turbo AI OFF — the AI keeps reviewing Nexus trades (switch AI off to stop it)', on ? 'win' : '');
  if (on && engine.running) engine.turboTick(true);
}
// One selector, three clearly different modes.
async function setMode(m) {
  const cur = engine.mode();
  if (m === cur) return;
  if (m !== 'engine' && !ctx.turboCfg.configured) return toast('No AI is reachable right now — Engine only is available.', 'warn');
  if (m === 'turbo' && conn.type === 'real' && conn.connected && !(await confirmModal({ title: 'Switch to Turbo on your REAL account?', body: 'Nexus keeps trading its own proven setups, and the AIs may add their own picks — only from setups that passed the same proof checks, within your stop-loss and limits.', confirm: 'Switch to Turbo', danger: true }))) return;
  settings.update(m === 'engine' ? { aiReview: false, turbo: false } : m === 'review' ? { aiReview: true, turbo: false } : { aiReview: true, turbo: true });
  const TXT = { engine: 'Engine only — Nexus trades alone, no AI calls', review: 'Reviewer — the AI checks each Nexus trade before it is placed', turbo: 'Turbo — Nexus trades, and the AIs add picks from qualified setups' };
  log.info('turbo', `Mode: ${TXT[m]}`);
  toast(TXT[m], m === 'engine' ? '' : 'win');
  if (m === 'turbo' && engine.running) engine.turboTick(true);
}
async function toggleAI() {
  const s = settings.get(), on = !(s.aiReview || s.turbo);
  if (!on) { settings.update({ aiReview: false, turbo: false }); log.info('turbo', 'AI OFF — Nexus trades alone, no AI calls'); return toast('AI OFF — Nexus trades on its own (Turbo off too)'); }
  if (!ctx.turboCfg.configured) return toast('No AI is reachable right now.', 'warn');
  settings.update({ aiReview: true }); log.info('turbo', 'AI ON — reviewing every Nexus trade');
  toast(engine.running ? 'AI ON — every Nexus trade is reviewed first' : 'AI armed — it reviews trades once automation starts', 'win');
}

async function startBot() {
  if(await vps.command('start'))return;
  if (keep.isLeader === false) return toast('This tab is view-only. Use the tab that is already running Nexus.', 'warn');
  if (!conn.connected) return toast('Connect your Deriv account first.', 'warn');
  if (market.state !== 'live') return toast('Waiting for market data…', 'warn');
  try { await shared.assert(); } catch (e) { return toast(e.message, 'warn'); }
  engine.start();
}
async function stopBot() { if(!await vps.command('stop'))engine.stop('manual'); }

async function openCockpit() {
  try { await cockpit.open(); dirtyFlag = true; } catch (e) { toast(e.message, 'warn'); }
}

function debugReport() {
  const s = settings.get();
  return {
    generatedAt: new Date().toISOString(), version: VERSION, appId: APP_ID, simulator: SIM, url: location.origin,
    redirectUri: auth.redirectUri(), device: s.deviceLabel || deviceGuess(), userAgent: navigator.userAgent,
    features: { documentPiP: cockpit.supported, wakeLock: keep.wakeSupported, webLocks: !!navigator.locks, indexedDB: 'indexedDB' in window },
    tab: { leader: keep.isLeader, hidden: document.hidden, pauseGaps: keep.gaps.slice(-20), uptimeSec: Math.round((Date.now() - log.startedAt) / 1000) },
    account: { state: conn.state, error: conn.error, type: conn.type, id: maskId(conn.account?.account_id), currency: conn.currency, balance: s.hideBalances ? 'hidden' : conn.balance, loginKind: conn.kind, remembered: conn.remember, available: conn.accounts.map((a) => a.account_type), socket: conn.socket?.stats() },
    market: market.health(), scanner: scanner.summary(), topCandidates: scanner.ranked((c) => c.payoutOk).slice(0, 20).map((c) => ({ symbol: c.symbol, setup: c.spec.label, state: c.state, reason: c.reason, signal: c.quality, paysPct: +c.profitPct.toFixed(1), breakeven: +c.breakeven.toFixed(4), ev: +c.ev.toFixed(4), evCons: +c.evCons.toFixed(4), proof: { n: c.proofN, win: c.proofWin, lb: c.proofLb, status: c.proofStatus }, liveQuote: !c.provisional })),
    proofBoard: scanner.proofBoard(), stakeProbe: scanner.stakeProbe, stakeAdvice: scanner.stakeAdvice(), priceGap: scanner.priceGap, seed: scanner.seed,
    engine: engine.snapshot(), settings: s, settingsHash: settings.hash(),
    ledger: { total: ledger.trades.length, open: ledger.open().length }, counters: log.counters,
    errors: log.errors.slice(-60), events: log.events.slice(-600),
  };
}
function downloadDebug() {
  download(`nexus-debug_${stamp()}.json`, JSON.stringify(debugReport(), null, 2), 'application/json');
  log.info('system', 'Debug report downloaded');
}

// ---------- events ----------
document.addEventListener('click', (e) => {
  const a = e.target.closest('[data-act]');
  if (!a) return;
  const act = a.dataset.act;
  if (act === 'start') startBot();
  if (act === 'stop') stopBot();
  if (act === 'cockpit') cockpit.isOpen ? cockpit.close() : openCockpit();
  if (act === 'turbo') toggleTurbo();
  if (act === 'ai') toggleAI();
  if (act === 'mode') setMode(a.dataset.mode);
  if (act === 'more') { e.stopPropagation(); toggleDrawer(); return; }
  if (act === 'connect') { go('dashboard'); setTimeout(() => document.getElementById('d-link')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 60); }
});
const toggleDrawer = (open = !document.body.classList.contains('drawer')) => { document.body.classList.toggle('drawer', open); $('#side').classList.toggle('open', open); dirtyFlag = true; };
$('#menu-btn').onclick = () => toggleDrawer();
document.addEventListener('click', (e) => { if (document.body.classList.contains('drawer') && !e.target.closest('#side, #mobilebar, #menu-btn')) toggleDrawer(false); });
$('#hide-bal').onclick = () => settings.update({ hideBalances: !settings.get().hideBalances });
window.addEventListener('hashchange', route);

for (const ev of ['state', 'balance', 'connected', 'disconnected']) conn.on(ev, () => { dirtyFlag = true; });
scanner.tradeSocket = () => conn.socket;
conn.on('connected', () => { scanner.setAccount(conn.type, conn.currency); });
market.on('state', () => { dirtyFlag = true; });
addEventListener('nexus:ccy', () => { dirtyFlag = true; const y = scrollY; current?.page.unmount?.(ctx); current = null; route().then(() => scrollTo(0, y)).catch(() => {}); }); // amounts re-drawn in the new currency
market.on('tick', () => { dirtyFlag = true; });
scanner.on('update', () => { dirtyFlag = true; });
ledger.on('change', () => { dirtyFlag = true; });
settings.on('change', ({ next }) => { sounds.enabled = next.sounds; if (!mobileLiveGuard()) keep.setKeepAwake(next.keepAwake); dirtyFlag = true; });
// Extra markets (Jump / Step indices): reconnect the market feed with the new list.
market.extra = () => ({ jump: settings.get().mktJump, step: settings.get().mktStep });
settings.on('change', ({ prev, next }) => {
  if (!prev || (prev.mktJump === next.mktJump && prev.mktStep === next.mktStep)) return;
  log.info('market', `Markets changed — Jump indices ${next.mktJump ? 'on' : 'off'}, Step indices ${next.mktStep ? 'on' : 'off'}; reconnecting the market feed`);
  market.restart().catch(() => {});
});
engine.on('change', () => { dirtyFlag = true; });
engine.on('bought', () => sounds.play('buy'));
engine.on('started', () => { ctx.launchAt = Date.now(); dirtyFlag = true; });
engine.on('settled', (t) => { sounds.play(t.profit > 0 ? 'win' : 'loss'); tradeCard(t); });
engine.on('stopped', ({ reason, label }) => {
  sounds.play(reason === 'target' ? 'target' : reason === 'manual' ? 'buy' : 'stop');
  toast(`Automation stopped — ${label}`, reason === 'target' ? 'win' : reason === 'manual' ? '' : 'warn');
  notify(`Nexus stopped: ${label}`);
});
engine.on('foreign', () => !vps.active && toast('Another device or bot placed a trade on this account. Automation paused.', 'warn'));
engine.on('started', () => { if ('Notification' in window && Notification.permission === 'default') Notification.requestPermission().catch(() => {}); });
function notify(text) { try { if (document.hidden && Notification.permission === 'granted') new Notification('Nexus', { body: text, icon: '/assets/icon-192.png' }); } catch { /* */ } }

// ---------- boot ----------
async function boot() {
  $('#ver').textContent = `v${VERSION}${SIM ? ' · SIM' : ''}`;
  const checkVersion = async () => {
    try {
      const v = await (await fetch('/api/version', { cache: 'no-store' })).json();
      $('#ver').textContent = `v${VERSION} · build ${v.build}${SIM ? ' · SIM' : ''}`;
      $('#ver').classList.toggle('stale', v.deriv !== VERSION);
      $('#ver').title = v.deriv !== VERSION ? `v${v.deriv} is deployed — refresh to load it` : `Deployed ${v.env} build ${v.build}${v.commitMessage ? ` · ${v.commitMessage}` : ''}`;
      if (v.deriv !== VERSION && !document.getElementById('verstale')) { const b = document.createElement('div'); b.id = 'verstale'; b.className = 'banner warn'; b.innerHTML = `<b>Update</b><span>Nexus Binary Trader v${v.deriv} is deployed — <a href="" style="color:inherit"><b>refresh</b></a> to load it.</span>`; document.getElementById('banners').before(b); }
    } catch { /* offline */ }
  };
  checkVersion(); setInterval(checkVersion, 5 * 60e3);
  renderNav();
  route();
  setInterval(() => {
    const d = new Date();
    $('#h-clock').textContent = timeHMS(d);
    $('#h-date').textContent = d.toLocaleDateString('en-GB', { weekday: 'short', day: '2-digit', month: 'short' }).toUpperCase();
  }, 1000);
  setInterval(update, 600);
  sounds.enabled = settings.get().sounds;
  log.info('system', `Nexus v${VERSION} starting${SIM ? ' in SIMULATOR mode' : ''}`, { device: deviceGuess(), redirectUri: auth.redirectUri() });

  engine.turboCfg = () => ctx.turboCfg;
  turboStatus().then((t) => { ctx.turboCfg = t; dirtyFlag = true; });
  keep.startHeartbeat();
  if (mobileLiveGuard()) mountLiveGuard({ platform: 'binary', keep, get: () => settings.get().keepAwake, set: (v) => settings.update({ keepAwake: v }), subscribe: (fn) => settings.on('change', ({ next }) => fn(next.keepAwake)) });
  await keep.acquireTabLock();
  if (!mobileLiveGuard() && settings.get().keepAwake) keep.setKeepAwake(true);
  await ledger.load();
  await scanner.load();
  market.start();
  scanner.start();

  try {
    if (await auth.handleCallback()) toast('Signed in with Deriv', 'win');
  } catch (e) { log.error('auth', `Deriv sign-in failed: ${e.message}`); toast(`Sign-in failed: ${e.message}`, 'warn'); }
  const hadHash = !!location.hash;
  let leftOff = null;
  if (await conn.restore()) {
    leftOff = await prefs.restore(); // settings / demo-real / page / running, saved against your Deriv login
    if (!SIM && prefs.active) proofSync.start();
    if (leftOff?.accountType && conn.accountFor(leftOff.accountType)) conn.type = leftOff.accountType;
    if (!hadHash && leftOff?.page && leftOff.page !== 'dashboard' && leftOff.page !== 'connect') go(leftOff.page);
    const type = conn.accountFor(conn.type) ? conn.type : 'demo';
    if (type === 'real' && keep.isLeader) {
      // Never reconnect straight into real money without asking.
      const ok = await confirmModal({ title: 'Reconnect to your REAL account?', body: 'Last time you used your real account. Choose Demo to practise instead.', confirm: 'Use real account', danger: true });
      await conn.connect(ok ? 'real' : 'demo');
    } else await conn.connect(type);
  }
  // Keep saving while you use it: settings, page, demo/real, start/stop.
  settings.on('change', () => prefs.schedule());
  window.addEventListener('hashchange', () => prefs.schedule());
  engine.on('started', () => prefs.schedule(300));
  engine.on('stopped', () => prefs.schedule(300));
  if (leftOff?.running && conn.connected && keep.isLeader !== false) resumeAutomation();
  dirtyFlag = true;
}

boot().catch((e) => log.error('system', `Startup failed: ${e.message}`));
