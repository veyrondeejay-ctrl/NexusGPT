// Nexus account gate, shared by every page: asks for the PIN (every 3 days), restores the account's settings,
// and keeps the account up to date with this browser's logins and settings. Simulators (?sim) skip it.
const SIM = new URLSearchParams(location.search).has('sim');
const post = (path, body) => fetch(`/api/account/${path}`, { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json', 'X-Nexus': '1' }, body: JSON.stringify(body || {}) })
  .then(async (r) => { const j = await r.json().catch(() => ({})); if (!r.ok) throw Object.assign(new Error(j.error || `Error ${r.status}`), { status: r.status }); return j; });

// Settings that travel with the account: every nexus.* key in this browser, except simulator state and
// per-device bookkeeping.
const SKIP = /sim|groq\.usage|\.m12$/i;
function collectLS() {
  const out = {};
  try { for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); if (k && k.startsWith('nexus.') && !SKIP.test(k)) { const v = localStorage.getItem(k); if (v != null && v.length < 60000) out[k] = v; } } } catch { /* */ }
  return out;
}
function applyLS(ls) { try { for (const [k, v] of Object.entries(ls || {})) if (k.startsWith('nexus.') && typeof v === 'string') localStorage.setItem(k, v); } catch { /* */ } }

let syncTimer = null, lastLS = '';
function startSync() {
  if (syncTimer) return;
  const run = (force) => {
    const ls = collectLS(), s = JSON.stringify(ls);
    const body = s !== lastLS ? { ls } : force ? {} : null;
    if (!body) return;
    post('sync', body).then(() => { if (body.ls) lastLS = s; }).catch(() => {});
  };
  setTimeout(() => run(true), 4000);
  let n = 0; syncTimer = setInterval(() => run(++n % 4 === 0), 30000); // settings every 30 s if changed; logins every 2 min
  addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') run(true); });
  addEventListener('nexus:saved', () => setTimeout(() => run(true), 1500)); // pages fire this after a login
}

const CSS = `
@import url('https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&family=JetBrains+Mono:wght@500;600&display=swap');
@font-face{font-family:'Anton';src:url('/assets/fonts/Anton-Regular.woff') format('woff');font-display:swap}
@font-face{font-family:'NexusMark';src:url('/assets/fonts/ZenDots-Nexus.woff') format('woff');font-display:block}
.ng{position:fixed;inset:0;z-index:99999;display:flex;justify-content:center;overflow-y:auto;padding:20px 16px;font-family:Inter,-apple-system,system-ui,sans-serif;color:#f5f5f7;background:#000;animation:ngIn .5s ease both}
.ng.over{background:rgba(0,0,0,.35)}
.ng canvas.ng-space{position:fixed;inset:0;width:100%;height:100%;z-index:-1;pointer-events:none}
.ng *{box-sizing:border-box}
@keyframes ngIn{from{opacity:0}to{opacity:1}}
.ng-card{position:relative;width:min(420px,100%);margin:auto 0;height:max-content;padding:36px 30px 24px;border-radius:32px;text-align:center;
  background:rgba(30,30,34,.5);border:1px solid rgba(255,255,255,.14);backdrop-filter:blur(40px) saturate(1.8);-webkit-backdrop-filter:blur(40px) saturate(1.8);
  box-shadow:0 50px 120px -30px rgba(0,0,0,.95),inset 0 1px 0 rgba(255,255,255,.18),inset 0 -1px 0 rgba(255,255,255,.04);animation:ngUp .8s cubic-bezier(.2,.8,.2,1) both}
.ng-card::before{content:'';position:absolute;inset:0;border-radius:inherit;background:linear-gradient(180deg,rgba(255,255,255,.08),transparent 30%);pointer-events:none}
@keyframes ngUp{from{opacity:0;transform:translateY(30px) scale(.97)}to{opacity:1;transform:none}}
.ng-logo{width:72px;height:72px;margin:0 auto}
.ng-logo img{width:72px;height:72px;border-radius:50%;box-shadow:0 0 0 1px rgba(255,255,255,.14),0 16px 40px rgba(0,0,0,.7)}
.ng-wm{margin:14px 0 0;font:400 17px NexusMark,Anton,sans-serif;letter-spacing:.04em;color:rgba(245,245,247,.85)}
.ng h2{margin:18px 0 0;font:400 clamp(40px,11vw,52px)/1.02 Anton,'Arial Narrow',sans-serif;text-transform:uppercase;letter-spacing:.012em;color:#f5f5f7}
.ng h2 span{color:rgba(245,245,247,.5)}
.ng .ng-sub{margin:12px auto 0;max-width:320px;color:#a1a1a6;font-size:15px;line-height:1.5}
.ng label{display:block;text-align:left;font:500 12px Inter,sans-serif;letter-spacing:.02em;color:#a1a1a6;margin:26px 0 8px 4px}
.ng input{width:100%;height:60px;background:rgba(0,0,0,.35);border:1px solid rgba(255,255,255,.14);border-radius:16px;color:#f5f5f7;font:600 16px Inter,system-ui,sans-serif;padding:0 14px;outline:none;transition:border-color .2s,box-shadow .2s,background .2s}
.ng input:focus{border-color:rgba(255,255,255,.5);background:rgba(0,0,0,.45);box-shadow:0 0 0 4px rgba(255,255,255,.08)}
.ng input.pin{letter-spacing:.7em;font:500 26px 'JetBrains Mono',ui-monospace,monospace;text-align:center;padding-left:.7em}
.ng input.pin::placeholder{color:rgba(255,255,255,.25);letter-spacing:.55em;font-size:18px}
.ng button.go{display:flex;align-items:center;justify-content:center;gap:10px;width:100%;height:56px;margin-top:18px;border:0;border-radius:999px;color:#000;font:600 17px Inter,sans-serif;cursor:pointer;background:#f5f5f7;box-shadow:0 12px 30px -12px rgba(0,0,0,.9);transition:transform .15s,background .2s}
.ng button.go:hover{background:#fff}.ng button.go svg{width:18px;height:18px;transition:transform .2s}.ng button.go:hover svg{transform:translateX(3px)}
.ng button.go:focus{outline:none}.ng button.go:focus-visible{outline:2px solid rgba(255,255,255,.6);outline-offset:3px}
.ng button.go:active{transform:scale(.98)}.ng button.go:disabled{opacity:.55;cursor:wait}
.ng button.try{width:100%;height:48px;margin-top:10px;border-radius:999px;border:1px solid rgba(255,255,255,.18);background:rgba(255,255,255,.05);color:#f5f5f7;font:600 15px Inter,sans-serif;cursor:pointer}.ng button.try:hover{background:rgba(255,255,255,.1)}
.ng .ng-err{min-height:18px;margin-top:12px;color:#ff6961;font-size:13px}
.ng .ng-err:not(:empty){animation:ngShake .35s}
@keyframes ngShake{25%{transform:translateX(-6px)}75%{transform:translateX(6px)}}
.ng .ng-alt{margin-top:2px;font-size:14.5px}.ng .ng-alt a{color:#2997ff;cursor:pointer;text-decoration:none}.ng .ng-alt a:hover{text-decoration:underline;text-underline-offset:3px}
.ng .ng-new{margin-top:22px;padding:18px;border:1px solid rgba(255,255,255,.14);border-radius:18px;background:rgba(0,0,0,.3)}.ng .ng-new span{display:block;font:500 12px Inter,sans-serif;color:#a1a1a6}.ng .ng-new b{display:block;font:500 38px 'JetBrains Mono',ui-monospace,monospace;letter-spacing:.2em;color:#f5f5f7;margin-top:6px}
.ng .ng-sim{display:flex;align-items:center;gap:10px;margin:18px 0 0;padding:12px 14px;border-radius:14px;background:rgba(0,0,0,.3);border:1px solid rgba(255,255,255,.08);text-align:left;font-size:12.5px;line-height:1.45;color:#a1a1a6}.ng .ng-sim b{font:600 12.5px 'JetBrains Mono',monospace;letter-spacing:.08em;color:#f5f5f7;padding:2px 6px;border-radius:6px;background:rgba(255,255,255,.1)}
.ng .ng-note{display:flex;align-items:center;justify-content:center;gap:8px;margin:20px 0 0;padding-top:18px;border-top:1px solid rgba(255,255,255,.08);font-size:13px;color:#8e8e93;line-height:1.5}
.ng .ng-note svg{flex:none;width:17px;height:17px;color:#8e8e93}
.ng .ng-help{margin:14px 0 0;padding:14px 16px;border-radius:16px;background:rgba(0,0,0,.28);border:1px solid rgba(255,255,255,.08);text-align:left;font-size:13.5px;color:#a1a1a6;line-height:1.55}.ng .ng-help b{color:#f5f5f7;font-weight:600}
@media (max-width:480px){.ng-card{padding:30px 20px 20px;border-radius:28px}.ng input{height:56px}.ng button.go{height:54px}}
@media (prefers-reduced-motion:reduce){.ng,.ng-card{animation:none}}
`;
const ARROW = '<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 10h12M11 5l5 5-5 5"/></svg>';
const SHIELD = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6l8-3z"/><path d="M9 12l2 2 4-4"/></svg>';

// The 3D space behind the card: the home page already draws one; anywhere else the PIN screen brings its own.
function backdrop(wrap) {
  if (document.getElementById('space')) { wrap.classList.add('over'); return () => {}; }
  const cv = document.createElement('canvas'); cv.className = 'ng-space'; wrap.appendChild(cv);
  let g = null, gone = false;
  import('./globe.js').then(({ mountGlobe }) => { if (!gone) g = mountGlobe(cv, { intro: true, layout: (w, h) => (w < 760 ? { top: h * 0.55, r: Math.max(w * 0.9, 340), fadeFrom: h * 0.8 } : { top: h * 0.52, r: Math.max(w * 0.6, h * 1.1), fadeFrom: h * 0.8 }) }); }).catch(() => {});
  return () => { gone = true; g?.destroy(); };
}

function show({ reason } = {}) {
  return new Promise((resolve) => {
    let mode = 'pin', sentTo = '', newPin = '';
    const wrap = document.createElement('div'); wrap.className = 'ng'; wrap.setAttribute('role', 'dialog'); wrap.setAttribute('aria-modal', 'true');
    const st = document.createElement('style'); st.textContent = CSS; document.head.appendChild(st);
    const box = document.createElement('div'); box.style.cssText = 'display:contents'; wrap.appendChild(box);
    const stopSpace = backdrop(wrap);
    document.documentElement.classList.add('ng-open');
    const close = () => { stopSpace(); wrap.remove(); document.documentElement.classList.remove('ng-open'); resolve(true); };
    const digits = (i) => i.addEventListener('input', () => { i.value = i.value.replace(/\D/g, '').slice(0, 8); });
    const render = () => {
      const pin = mode === 'pin', ask = mode === 'forgot', set = mode === 'set';
      const title = pin ? 'NEXUS <span>UNLOCK</span>' : ask ? 'FORGOT <span>PIN?</span>' : 'NEW <span>ADMIN PIN</span>';
      const sub = pin ? (reason === 'expired' ? 'Your 3 days are up — enter your PIN to carry on where you left off.' : 'Enter your PIN to restore your workspace exactly as you left it.')
        : ask ? 'No problem — here\'s how to get back in.' : mode === 'done' ? 'This is your new admin PIN. Write it down — the old one no longer works.' : `Code sent to ${sentTo}. Enter it and Nexus will make you a new admin PIN.`;
      box.innerHTML = `<form class="ng-card" novalidate>
        <div class="ng-logo"><img src="/assets/scanner-on.webp" alt=""></div><div class="ng-wm">NEXUS</div>
        <h2>${title}</h2><p class="ng-sub">${sub}</p>
        ${pin ? '<label for="ng-pin">PIN</label><input id="ng-pin" class="pin" name="pin" type="password" inputmode="numeric" pattern="[0-9]*" maxlength="8" autocomplete="current-password" placeholder="○○○○○○" required>' : ''}
        ${ask ? '<div class="ng-help"><b>Using a PIN from your admin?</b> Ask them for a new one — they can make it for you in seconds.</div><div class="ng-help"><b>Admin/Founder?</b> We\'ll send a code to your Telegram (or email if Telegram is down).</div>' : ''}
        ${set ? '<label for="ng-code">Code</label><input id="ng-code" class="pin" inputmode="numeric" pattern="[0-9]*" maxlength="6" autocomplete="one-time-code" placeholder="○○○○○○" required>' : ''}
        ${mode === 'done' ? `<div class="ng-new"><span>New admin PIN</span><b>${newPin}</b></div>` : ''}
        <button class="go" type="submit">${pin ? 'Unlock' : ask ? 'Send me a code' : mode === 'done' ? 'I\'ve saved it — continue' : 'Make my new PIN'} ${ARROW}</button>
        ${pin ? '<button class="try" type="button" data-demo>Try the demo</button>' : ''}
        <div class="ng-err" role="alert"></div>
        <div class="ng-alt">${pin ? '<a data-m="forgot">Forgot PIN?</a>' : mode === 'done' ? '' : '<a data-m="pin">Back to PIN</a>'}</div>
        ${pin ? '<p class="ng-sim"><span>Enter <b>1234</b> to go to simulation mode. Enter your own PIN for actual Demo and Real trading.</span></p>' : ''}
        <p class="ng-note">${SHIELD}<span>${pin ? 'Trusted device access lasts 3 days.' : mode === 'done' ? 'You can see it again any time in Admin settings.' : 'Only the Admin/Founder receives this code.'}</span></p></form>`;
      const f = box.querySelector('form');
      box.querySelectorAll('.pin').forEach(digits);
      box.querySelector('input')?.focus();
      const sw = box.querySelector('[data-m]'); if (sw) sw.onclick = () => { mode = sw.dataset.m; render(); };
      const dm = box.querySelector('[data-demo]'); if (dm) dm.onclick = () => { box.querySelector('#ng-pin').value = '1234'; f.requestSubmit(); };
      f.onsubmit = async (e) => {
        e.preventDefault();
        const err = box.querySelector('.ng-err'), btn = box.querySelector('.go');
        const v = (id) => box.querySelector(id)?.value || '';
        if (pin && !/^\d{4,8}$/.test(v('#ng-pin'))) return (err.textContent = 'Your PIN is 4 to 8 digits');
        if (set && !/^\d{6}$/.test(v('#ng-code'))) return (err.textContent = 'The code is 6 digits');
        btn.disabled = true; err.textContent = '';
        try {
          if (pin) { const r = await post('unlock', { pin: v('#ng-pin'), vid: (() => { try { return localStorage.getItem('nexus.vid'); } catch { return null; } })() }); applyLS(r.ls); return close(); }
          if (ask) { const r = await post('owner', { action: 'send', purpose: 'forgot' }); sentTo = (r.sentTo || []).join(' and '); mode = 'set'; return render(); }
          if (mode === 'done') return close();
          const r = await post('owner', { action: 'set', code: v('#ng-code') }); applyLS(r.ls); newPin = r.pin; mode = 'done'; return render();
        } catch (x) { err.textContent = x.message; btn.disabled = false; const i = box.querySelector('#ng-pin'); if (i) { i.value = ''; i.focus(); } }
      };
    };
    render(); document.body.appendChild(wrap);
  });
}

// If the 3 days run out while a page is open, the next API call says so: ask for the PIN, then reload.
let asking = false;
function watchForLock() {
  const orig = window.fetch.bind(window);
  window.fetch = async (...args) => {
    const r = await orig(...args);
    const u = String(args[0]?.url || args[0]);
    if (r.ok && /\/api\/(auth\/(pat|token)|capital\/login|crypto\/link)\b/.test(u)) dispatchEvent(new Event('nexus:saved')); // new login → save it to the account
    if (r.status === 401 && !asking && /\/api\//.test(String(args[0]?.url || args[0]))) {
      // clone() itself can throw if a fetch wrapper has already disturbed the body.
      // This best-effort lock check must not interfere with the original response.
      let j = {};
      try { j = await r.clone().json(); } catch { /* unreadable or already-consumed response */ }
      if (j.code === 'NexusLocked') { asking = true; show({ reason: 'expired' }).then(() => location.reload()); }
    }
    return r;
  };
}

// On the home page, let the preloader finish before asking for the PIN.
const afterPreloader = () => new Promise((res) => { const t0 = Date.now(); const w = () => (!document.body.classList.contains('loading') || Date.now() - t0 > 4000 ? res() : setTimeout(w, 60)); w(); });

// ---- Demo profile (PIN 1234): the whole of Nexus on simulated markets — no real accounts, no AIs. Every trader page
// opens in simulator mode, users see the non-admin view, and a strip across the top says what this is.
const DEMO_KEY = 'nexus.demo';
const isTrader = /^\/(deriv|capital|crypto)\//.test(location.pathname);
export const isDemo = () => { try { return localStorage.getItem(DEMO_KEY) === '1'; } catch { return false; } };
function setDemo(on) { try { if (on) localStorage.setItem(DEMO_KEY, '1'); else localStorage.removeItem(DEMO_KEY); } catch { /* */ } }
const DEMO_CSS = `
.nx-demo{position:fixed;left:0;right:0;top:0;z-index:99990;height:30px;overflow:hidden;display:flex;align-items:center;background:linear-gradient(90deg,#0d1f1c,#1f1a10 50%,#1a1328);border-bottom:1px solid rgba(255,255,255,.1);font:600 12px/1 Inter,system-ui,sans-serif;color:#f5f5f7;letter-spacing:.02em}
.nx-demo .trk{display:inline-flex;white-space:nowrap;animation:nxDemo 38s linear infinite;will-change:transform}
.nx-demo span{display:inline-flex;align-items:center;gap:10px;padding:0 28px}
.nx-demo b{font:400 13px Anton,Impact,sans-serif;letter-spacing:.08em;color:#ffd78a}
.nx-demo i{width:6px;height:6px;border-radius:50%;background:#34d399;box-shadow:0 0 8px #34d399}
@keyframes nxDemo{to{transform:translateX(-50%)}}
html.demo body{padding-top:30px!important}
@media (prefers-reduced-motion:reduce){.nx-demo .trk{animation:none}}
`;
function demoStrip() {
  if (document.querySelector('.nx-demo')) return;
  const st = document.createElement('style'); st.textContent = DEMO_CSS; document.head.appendChild(st);
  const one = '<span><i></i><b>NEXUS IS COMING SOON</b>This is a simulated Nexus profile — simulated markets, no real accounts, no real money</span>';
  const el = document.createElement('div'); el.className = 'nx-demo'; el.setAttribute('role', 'note');
  el.innerHTML = `<div class="trk">${one.repeat(4)}${one.repeat(4)}</div>`;
  document.body.prepend(el);
}
function applyDemo() {
  document.documentElement.classList.add('demo', 'role-user');
  // The simulators count as admin unless told otherwise: the demo sees Nexus the way a user does.
  if (!window.nexusAccount) window.nexusAccount = { unlocked: true, demo: true, admin: false, name: 'DEMO', lock: lockNow };
  const go = () => { demoStrip(); if (SIM && isTrader) import('./demo.js').catch(() => {}); };
  if (document.body) go(); else addEventListener('DOMContentLoaded', go, { once: true });
}
if (SIM && isDemo()) applyDemo();

// ---- Visitor count and "who's online" for the admin (a random id per browser; only a hash is kept on the server).
(() => {
  let vid; try { vid = localStorage.getItem('nexus.vid'); if (!vid) { vid = (crypto.randomUUID?.() || String(Math.random()).slice(2) + Date.now()); localStorage.setItem('nexus.vid', vid); } } catch { vid = null; }
  if (!vid) return;
  const page = location.pathname === '/' ? 'home' : location.pathname.split('/')[1] + (SIM ? '-sim' : '');
  const send = (kind) => fetch('/api/stats', { method: 'POST', keepalive: true, credentials: 'same-origin', headers: { 'Content-Type': 'application/json', 'X-Nexus': '1' }, body: JSON.stringify({ vid, kind, page }) }).catch(() => {});
  send(location.pathname === '/' ? 'visit' : 'ping');
  window.__nexusSeen = () => send('seen'); // right after unlocking, so the admin sees who it is straight away
  setInterval(() => { if (document.visibilityState === 'visible') send('ping'); }, 60000);
})();

export let account = null;
export async function ensureUnlocked() {
  if (SIM) return null;
  const root = document.documentElement; root.classList.add('ng-wait'); // pages can hold their entrance until we know
  try { return await unlockFlow(); } finally { root.classList.remove('ng-wait'); }
}
async function unlockFlow() {
  let st;
  for (let i = 0; i < 3 && !st; i++) { try { st = await (await fetch('/api/account/status', { cache: 'no-store', credentials: 'same-origin' })).json(); } catch { await new Promise((r) => setTimeout(r, 1500)); } }
  if (!st || st.gate === false) return null;
  if (st.unlocked && !st.demo) setDemo(false);
  if (!st.unlocked) { await afterPreloader(); await show(); st = await (await fetch('/api/account/status', { cache: 'no-store', credentials: 'same-origin' })).json().catch(() => st); }
  account = st; window.nexusAccount = { ...st, lock: lockNow };
  setDemo(!!st.demo);
  window.__nexusSeen?.();
  if (st.demo) {
    // Trader pages always open in simulator mode for the demo.
    if (isTrader && !SIM) { location.replace(location.pathname + (location.search ? `${location.search}&sim` : '?sim') + location.hash); await new Promise(() => {}); }
    applyDemo(); watchForLock(); return st;
  }
  document.documentElement.classList.toggle('role-user', !st.admin); // user PINs don't see Nexus internals
  watchForLock(); startSync();
  return st;
}

export { post as accountPost };
export async function lockNow({ signOut = false } = {}) {
  try { await post('sync', { ls: collectLS() }); } catch { /* */ }
  await post('lock', { signOut }).catch(() => {});
  location.reload();
}

// Support chat: home page only (not inside the traders), loaded after the page itself.
if (!/\/(deriv|capital|crypto)\//.test(location.pathname)) setTimeout(() => import('./support.js').catch(() => {}), 1200);
