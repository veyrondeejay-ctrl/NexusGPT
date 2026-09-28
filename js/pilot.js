// Engine controls shared by Nexus CFDs and Nexus Crypto — the same controls Nexus Binary has:
//  • a Start / Pause button in the middle of the phone tab bar, with today's P/L under it;
//  • an "Engine" sheet (phone and desktop): Start / Pause / Stop, how Nexus trades, which AI helps, the key
//    settings, the display currency (USD / KES) and the cockpit;
//  • the cockpit: an always-on-top mini window on a computer (Picture-in-Picture), a full-screen panel on a phone.
// Each trader supplies model() (what to show) and act(name, value) (what the buttons do).
import { Cockpit } from './cockpit.js';
import { fx } from './fx.js';
import { scrub } from './role.js';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const I = {
  play: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 4.5v15l12-7.5z" fill="currentColor"/></svg>',
  pause: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 4.5h3.6v15H7zM13.4 4.5H17v15h-3.6z" fill="currentColor"/></svg>',
  stop: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="6" y="6" width="12" height="12" rx="2" fill="currentColor"/></svg>',
  pip: '<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="5" width="18" height="14" rx="2"/><rect x="12" y="11" width="7" height="6" rx="1" fill="currentColor"/></svg>',
  gear: '<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/></svg>',
};
export const PILOT_ICONS = I;
const STATE = { run: 'Trading', pause: 'Paused', stop: 'Stopped', off: 'Not linked', confirm: 'Asks first' };

// ---------------------------------------------------------------- cockpit (same layout as Nexus Binary's)
export function cockpitHTML(m) {
  const pl = m.pl ?? 0, span = Math.max(1e-9, (m.target ?? Math.abs(m.stop || 1)) + Math.abs(m.stop || 0));
  const pos = Math.max(0, Math.min(1, (Math.abs(m.stop || 0) + pl) / span)), zero = Math.abs(m.stop || 0) / span;
  const row = (r) => `<li class="${r.open ? 'open' : r.pl > 0 ? 'won' : r.pl < 0 ? 'lost' : ''}"><div class="ckr-main"><span class="ckr-sym">${esc(r.sym)}</span><span class="ckr-type">${esc(r.type || '')}</span></div><div class="ckr-by"><span class="ckx-by ${esc(r.byCls || 'nexus')}"><i></i>${esc(r.by || 'Nexus')}</span></div><div class="ckr-pl ${r.pl > 0 ? 'up' : r.pl < 0 ? 'down' : ''}">${r.open ? `${r.pl != null ? `${fx.fmt(r.pl, { sign: true })}<small>LIVE</small>` : '<span class="ckr-live">LIVE</span>'}` : fx.fmt(r.pl, { sign: true })}</div></li>`;
  const lanes = (m.lanes || []).map((l) => `<div class="ckl ${l.tone || ''}" title="${esc(l.text || '')}"><span class="ckl-n"><i class="${esc(l.cls || 'nexus')}"></i>${esc(l.who)}</span><span class="ckl-bar"><b style="width:${Math.round((l.progress || 0) * 100)}%"></b></span><span class="ckl-t">${esc(l.label || '')}</span></div>`).join('');
  const st = m.state || 'off';
  return `<div class="ckx ${esc(m.theme)} ${m.real ? 'real' : ''}">
    <header class="ckx-top">
      <img src="${esc(m.logo)}" alt="Nexus">
      <div class="ckx-id"><b>NEXUS <span>${esc(m.brand)}</span></b><span>${esc(m.env || '')}</span></div>
      <span class="ckx-state ${st}"><i></i>${esc(m.stateText || STATE[st])}</span>
    </header>
    <section class="ckx-hero">
      <div class="k">${esc(m.plLabel || "Today's P/L")}</div>
      <div class="ckx-pl ${pl > 0 ? 'up' : pl < 0 ? 'down' : ''}">${fx.fmt(pl, { sign: true })}</div>
      ${m.stop ? `<div class="ckx-track"><span class="z" style="left:${(zero * 100).toFixed(1)}%"></span><span class="dot ${pl >= 0 ? 'up' : 'down'}" style="left:${(pos * 100).toFixed(1)}%"></span></div>
      <div class="ckx-ends"><span>Daily stop −${fx.fmt(Math.abs(m.stop))}</span><span>${m.target ? `Target +${fx.fmt(m.target)}` : 'No target'}</span></div>` : ''}
    </section>
    <section class="ckx-tel">${(m.tel || []).slice(0, 4).map(([k, v]) => `<div><span class="k">${esc(k)}</span><b>${v}</b></div>`).join('')}</section>
    <section class="ckx-lanes">${lanes || '<div class="ckl off"><span class="ckl-n"><i class="nexus"></i>Nexus Engine</span><span class="ckl-t">AI off</span></div>'}</section>
    <section class="ckx-list"><div class="k">${(m.rows || []).some((r) => r.open) ? 'Open now' : 'Last results'}</div>
      <ul>${(m.rows || []).slice(0, 6).map(row).join('') || '<li class="empty">No trades yet</li>'}</ul></section>
    <footer class="ckx-ctl">
      ${st === 'run' || st === 'confirm' ? `<button class="ckx-btn pause" data-ck="pause" type="button">${I.pause}Pause</button>` : `<button class="ckx-btn go" data-ck="play" type="button" ${st === 'off' ? 'disabled' : ''}>${I.play}Start</button>`}
      <button class="ckx-btn stop" data-ck="stop" type="button" ${st === 'off' ? 'disabled' : ''} title="${esc(m.stopHint || 'Stop and close')}">${I.stop}</button>
      <span class="ckx-hb">${new Date().toLocaleTimeString('en-GB', { hour12: false })}</span>
    </footer>
  </div>`;
}

// ---------------------------------------------------------------- engine sheet
function sheetHTML(m) {
  const st = m.state || 'off', seg = (k, opts, cur) => `<div class="plt-seg" role="group">${opts.map(([v, l, dis]) => `<button type="button" data-pk="${k}" data-v="${esc(v)}" class="${String(cur) === String(v) ? 'on' : ''}" ${dis ? 'disabled' : ''}>${esc(l)}</button>`).join('')}</div>`;
  return `<div class="plt-card" role="dialog" aria-label="Engine">
    <div class="plt-grab" aria-hidden="true"></div>
    <header class="plt-h"><img src="${esc(m.logo)}" alt=""><div><b>${esc(m.title || 'Engine')}</b><small>${esc(m.env || '')}</small></div><span class="ckx-state ${st}"><i></i>${esc(m.stateText || STATE[st])}</span><button class="plt-x" type="button" data-pk="close" aria-label="Close">×</button></header>
    <div class="plt-pl"><span>${esc(m.plLabel || "Today's P/L")}</span><b class="${(m.pl ?? 0) > 0 ? 'up' : (m.pl ?? 0) < 0 ? 'down' : ''}">${fx.fmt(m.pl ?? 0, { sign: true })}</b></div>
    <div class="plt-ctl">
      <button type="button" data-pk="play" class="go ${st === 'run' ? 'on' : ''}" ${st === 'off' ? 'disabled' : ''}>${I.play}<span>Start</span></button>
      <button type="button" data-pk="pause" class="pause ${st === 'pause' ? 'on' : ''}" ${st === 'off' ? 'disabled' : ''}>${I.pause}<span>Pause</span></button>
      <button type="button" data-pk="stop" class="stop ${st === 'stop' ? 'on' : ''}" ${st === 'off' ? 'disabled' : ''}>${I.stop}<span>Stop</span></button>
    </div>
    <p class="plt-note">${esc(m.ctlNote || '')}</p>
    ${m.autoOpts ? `<label class="plt-l">Placing trades</label>${seg('auto', m.autoOpts, m.auto)}` : ''}
    ${m.aiOpts ? `<label class="plt-l">AI</label>${seg('ai', m.aiOpts, m.ai)}` : ''}
    ${m.brainOpts ? `<label class="plt-l">Which AI</label>${seg('brain', m.brainOpts, m.brain)}` : ''}
    ${m.aiNote ? `<p class="plt-note">${esc(m.aiNote)}</p>` : ''}
    ${(m.fields || []).length ? `<div class="plt-fields">${m.fields.map((f) => `<label class="plt-f"><span>${esc(f.label)}</span><input type="number" inputmode="decimal" step="${esc(f.step || 'any')}" data-pf="${esc(f.k)}" value="${esc(f.value)}">${f.hint ? `<small>${esc(f.hint)}</small>` : ''}</label>`).join('')}</div>` : ''}
    <label class="plt-l">Show amounts in</label>${fx.switchHTML('plt-ccy')}
    <p class="plt-note">KES is for display only (≈ ${fx.rate.toFixed(1)} KES per USD); amounts you type stay in USD.</p>
    <div class="plt-links"><button type="button" data-pk="cockpit">${I.pip}Open cockpit</button>${(m.links || []).map(([l, k]) => `<button type="button" data-pk="link" data-v="${esc(k)}">${esc(l)}</button>`).join('')}</div>
  </div>`;
}

export function mountPilot({ model, act, theme = 'cfd', fabId = null }) {
  const root = document.createElement('div'); root.className = `plt ${theme}`; root.hidden = true; document.body.append(root);
  let open = false;
  const cockpit = new Cockpit(() => scrub(cockpitHTML({ ...model(), theme })), (el) => {
    el.onclick = (e) => { const b = e.target.closest('[data-ck]'); if (b) run(b.dataset.ck); };
  }, { title: 'Nexus cockpit', bodyClass: `ckx-body ${theme}`, height: 600 });
  const run = async (name, v) => {
    try {
      if (name === 'close') return show(false);
      if (name === 'cockpit') { show(false); return cockpit.isOpen ? cockpit.close() : cockpit.open(); }
      await act(name, v);
    } catch (e) { console.error(e); }
    update();
  };
  const show = (on) => { open = on; root.hidden = !on; document.documentElement.classList.toggle('plt-open', on); if (on) { root.__h = null; update(); requestAnimationFrame(() => root.classList.add('in')); } else root.classList.remove('in'); };
  root.addEventListener('click', (e) => { if (e.target === root) return show(false); const b = e.target.closest('[data-pk]'); if (b && !b.disabled) run(b.dataset.pk, b.dataset.v); });
  root.addEventListener('change', (e) => { const f = e.target.closest('[data-pf]'); if (f && f.value !== '') run('field', { k: f.dataset.pf, v: Number(f.value) }); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && open) show(false); });
  // Buttons anywhere on the page: data-pilot="open" opens the sheet, "cockpit" toggles the cockpit, "fab" = start/pause.
  document.addEventListener('click', (e) => {
    const b = e.target.closest('[data-pilot]'); if (!b) return;
    const k = b.dataset.pilot;
    if (k === 'open') show(true);
    else if (k === 'cockpit') run('cockpit');
    else if (k === 'fab') { const st = model().state; if (st === 'off') act('link'); else run(st === 'run' || st === 'confirm' ? 'pause' : 'play'); }
  });
  addEventListener('nexus:ccy', () => update());
  function fab(m) {
    const el = fabId && document.getElementById(fabId); if (!el) return;
    const st = m.state || 'off';
    const btn = st === 'off' ? `<button class="plt-fab link" data-pilot="fab" type="button" aria-label="Link your account"><img src="${esc(m.logo)}" alt=""></button>`
      : st === 'run' || st === 'confirm' ? `<button class="plt-fab pause" data-pilot="fab" type="button" aria-label="Pause">${I.pause}</button>`
        : `<button class="plt-fab go ${m.real ? 'real' : ''}" data-pilot="fab" type="button" aria-label="Start">${I.play}</button>`;
    const live = st === 'run' || st === 'confirm';
    const html = `${btn}<span class="plt-pl ${(m.pl ?? 0) < 0 ? 'down' : 'up'} ${live ? 'is-live' : ''}"><i></i>${fx.fmt(m.pl ?? 0, { sign: true, dp: Math.abs((m.pl ?? 0) * (fx.ccy === 'KES' ? fx.rate : 1)) >= 1000 ? 0 : 2 })}</span>`;
    el.dataset.st = st;
    if (el.__h !== html) { el.innerHTML = scrub(html); el.__h = html; }
  }
  function update() {
    const m = { ...model(), theme };
    fab(m);
    if (open) { const f = document.activeElement?.closest?.('[data-pf]'); if (!f) { const h = sheetHTML(m); if (root.__h !== h) { root.innerHTML = scrub(h); root.__h = h; } } }
    cockpit.update();
  }
  setInterval(update, 1000);
  update();
  return { update, show, cockpit };
}
