import {ask} from './nexus-ui.js';
// Home page: PIN lock, "signed in as", and — for admin PINs only — the Admin settings page (#admin).
import { ensureUnlocked, lockNow, accountPost } from '/js/gate.js';
import { mountInbox } from '/js/inbox.js';
let inbox = null;
const badge = (n) => `<i class="ibx-badge" data-ibx${n ? '' : ' hidden'}>${n > 99 ? '99+' : n}</i>`;

const esc = (x) => String(x ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const $ = (s, r = document) => r.querySelector(s);
const when = (t) => (t ? new Date(t).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : 'never');
const left = (t) => { const d = (t - Date.now()) / 864e5; return d >= 1 ? `${Math.round(d)} day${Math.round(d) === 1 ? '' : 's'} left` : `${Math.max(1, Math.round(d * 24))} h left`; };
let a = null;
// Profile pictures: the letter, or one of the Nexus avatars (assets/avatars). The choice is a nexus.* setting, so it
// travels with the PIN to other devices.
const AVATARS = ['av-01.webp', 'av-02.webp', 'av-03.webp', 'av-04.webp', 'av-05.webp', 'av-06.webp', 'av-07.webp', 'av-08.webp'];
const AV_KEY = 'nexus.avatar';
const avSrc = (f) => new URL(`../assets/avatars/${f}`, import.meta.url).href;
const myAvatar = () => { try { const v = localStorage.getItem(AV_KEY); return AVATARS.includes(v) ? v : null; } catch { return null; } };
const letter = () => (a?.name || 'N').replace(/[^A-Za-z]/g, '').slice(0, 1).toUpperCase() || 'N';
const avatarHTML = () => { const v = myAvatar(); return v ? `<img src="${esc(avSrc(v))}" alt="">` : esc(letter()); };
function pickAvatar(redraw) {
  const cur = myAvatar();
  const box = document.createElement('div'); box.className = 'avp'; box.setAttribute('role', 'dialog');
  box.innerHTML = `<div class="box"><h4>Profile picture</h4><p>${AVATARS.length ? 'Pick an avatar, or keep your letter.' : 'Keep your letter — Nexus avatars are coming soon.'}</p>
    <div class="grid"><button type="button" data-v="" class="${cur ? '' : 'on'}" aria-label="Letter">${esc(letter())}</button>${AVATARS.map((f) => `<button type="button" data-v="${esc(f)}" class="${cur === f ? 'on' : ''}" aria-label="Avatar"><img src="${esc(avSrc(f))}" alt=""></button>`).join('')}</div>
    <button class="close" type="button">Done</button></div>`;
  box.onclick = (e) => {
    const b = e.target.closest('[data-v]');
    if (b) { try { if (b.dataset.v) localStorage.setItem(AV_KEY, b.dataset.v); else localStorage.removeItem(AV_KEY); } catch { /* */ } dispatchEvent(new Event('nexus:saved')); box.querySelectorAll('[data-v]').forEach((x) => x.classList.toggle('on', x === b)); redraw(); }
    if (e.target === box || e.target.closest('.close')) box.remove();
  };
  document.body.appendChild(box);
}
const PART = { deriv: 'Deriv', capital: 'Capital.com', bybit: 'Bybit' };

// ---------------------------------------------------------------- Admin settings
let stats = null, signupList = [];
let pins = [], me = null, lastNew = null, chan = null, flash = null, ownerNew = null;
const api = async (body) => {
  const r = await fetch('/api/account/admin', { method: body ? 'POST' : 'GET', credentials: 'same-origin', headers: { 'Content-Type': 'application/json', 'X-Nexus': '1' }, body: body ? JSON.stringify(body) : undefined });
  const j = await r.json().catch(() => ({})); if (!r.ok) throw new Error(j.error || `Error ${r.status}`);
  pins = j.pins || pins; me = j.me || me; if (j.stats) stats = j.stats; if (j.signups) signupList = j.signups; return j;
};

async function adminPage() {
  const box = $('#adm');
  box.innerHTML = '<div class="panel">Loading…</div>';
  try { await api(); chan = a.owner ? await accountPost('owner', { action: 'channels' }).catch(() => null) : null; } catch (e) { box.innerHTML = `<div class="panel msg err">${esc(e.message)}</div>`; return; }
  draw();
  clearInterval(liveT);
  liveT = setInterval(async () => {
    if (location.hash !== '#admin' || document.hidden) return;
    try { await api(); } catch { return; }
    const box = $('#adm-stats'); if (box) { const t = document.createElement('div'); t.innerHTML = statsPanel(); box.replaceWith(t.firstElementChild); }
    document.querySelectorAll('[data-live="demoNow"]').forEach((el) => { el.textContent = stats?.demoNow ?? 0; });
  }, 30000);
}
let liveT = null;

function inboxPanel() {
  const n = inbox?.unread || 0, list = inbox?.threads || [];
  return `<div class="panel ibx-panel"><div style="display:flex;align-items:center;gap:12px;flex-wrap:wrap"><div style="flex:1;min-width:200px"><h3 style="margin:0">Inbox ${badge(n)}</h3>
    <p class="cap" style="margin:4px 0 0">Everyone who picked “Human” in the chat — one conversation per person, kept for good. Replies go to their chat and to your Telegram; Telegram replies show here.</p></div>
    <button class="btn pri" data-a="inbox" type="button">Open inbox${n ? ` · ${n} new` : ''}</button></div>
    ${list.length ? `<div class="ibx-mini">${list.slice(0, 3).map((e) => `<button type="button" data-a="inbox" data-t="${esc(e.tid)}"><b>${esc(e.who)}</b> <small>#${esc(e.short)}</small>${e.unread ? ` <i class="ibx-badge">${e.unread}</i>` : ''}<span>${e.lastFrom === 'owner' ? 'You: ' : ''}${esc(e.lastText)}</span></button>`).join('')}</div>` : ''}</div>`;
}

function draw() {
  const box = $('#adm');
  const users = pins.filter((p) => !p.admin && !p.demo).length, admins = pins.filter((p) => p.admin).length;
  box.innerHTML = `
    <div class="top"><div><h2>Admin settings</h2><p class="sub">${users} user PIN${users === 1 ? '' : 's'} · ${admins} admin${admins === 1 ? '' : 's'}. Only admin PINs see this page.</p></div></div>
    <div class="panel"><a href="/api/vps-page/index.html" style="color:inherit;font-weight:700">Server control ↗</a></div>
    ${inboxPanel()}
    ${statsPanel()}
    <div class="panel"><h3>Generate a PIN</h3><p class="cap">Give it the person's name. User PINs can trade but have no admin access, and each keeps the first Deriv, Capital.com and Bybit account it logs into.</p>
      <form class="row" id="gen"><div class="fld" style="flex:2"><label for="g-name">Name</label><input class="inp" id="g-name" maxlength="40" placeholder="e.g. Brian" required></div>
        <div class="fld"><label for="g-days">Access</label><select class="inp" id="g-days"><option value="7" selected>7 Days</option><option value="30">30 Days</option><option value="custom">Custom input</option></select></div>
        <div class="fld" id="g-custom" hidden><label for="g-n">Number of days</label><input class="inp" id="g-n" type="number" min="1" max="3650" inputmode="numeric" placeholder="e.g. 45 · empty = no limit"></div>
        <div class="fld"><label for="g-role">Role</label><select class="inp" id="g-role"><option value="user">User</option><option value="admin">Admin</option></select></div>
        <button class="btn pri" type="submit">Generate PIN</button></form>
      ${lastNew ? `<div class="newpin"><div><div style="color:var(--muted);font-size:12.5px">New PIN for <b style="color:#eaf0f8">${esc(lastNew.name)}</b></div><b class="pin">${esc(lastNew.pin)}</b></div><button class="btn sm" data-copy="${esc(lastNew.pin)}" type="button">Copy PIN</button><button class="btn sm" data-copy="${esc(`Your Nexus PIN: ${lastNew.pin}\nOpen ${location.origin} and enter it.${lastNew.days ? ` It works for ${lastNew.days} day${lastNew.days === '1' ? '' : 's'}.` : ''}`)}" type="button">Copy message</button></div>` : ''}
      ${flash ? `<div class="msg ${flash.kind}">${esc(flash.text)}</div>` : ''}
    </div>
    <div class="panel"><h3>PINs</h3><p class="cap">Switch a PIN off or on, change how long it works, or reset the account it captured so the person can log into a different one.</p>
      <div class="pins">${pins.map(row).join('')}</div></div>
    ${launchPanel()}
    ${a.owner ? ownerPanel() : ''}`;
  $('#g-days').onchange = () => { const c = $('#g-days').value === 'custom'; $('#g-custom').hidden = !c; if (c) $('#g-n').focus(); };
  $('#gen').onsubmit = async (e) => {
    e.preventDefault();
    let days = $('#g-days').value;
    if (days === 'custom') { days = $('#g-n').value.trim(); if (days && !(+days >= 1)) { flash = { kind: 'err', text: 'Enter a number of days (1 or more), or leave it empty for no limit' }; return draw(); } }
    try { const j = await api({ action: 'create', name: $('#g-name').value.trim() || 'Unnamed', days: days || null, admin: $('#g-role').value === 'admin' }); lastNew = { pin: j.pin, name: $('#g-name').value.trim(), days }; flash = null; draw(); }
    catch (x) { flash = { kind: 'err', text: x.message }; draw(); }
  };
  box.onclick = onClick;
}

// Visitors and who's online. Active = a Nexus page open in the last 5 minutes.
function statsPanel() {
  const s = stats; if (!s) return '';
  const max = Math.max(1, ...s.days.map((d) => d.visits));
  const bars = s.days.map((d) => `<div class="sb"><i style="height:${Math.max(3, Math.round((d.visits / max) * 64))}px" title="${d.visits} visits · ${d.unique} unique"></i><small>${new Date(d.date).toLocaleDateString('en-GB', { weekday: 'short' })}</small><b>${d.visits}</b></div>`).join('');
  const tile = (n, l, sub = '') => `<div class="st"><b>${n}</b><span>${l}</span>${sub ? `<small>${sub}</small>` : ''}</div>`;
  return `<div class="panel" id="adm-stats"><h3>Activity <span class="live-dot" title="Refreshes every 30 seconds"></span></h3><p class="cap">Live — refreshes every 30 seconds. Active now = a Nexus page open in the last 5 minutes.</p>
    <div class="stats-grid">${tile(s.activeNow, 'Active now', `${s.signedInNow} with a PIN · ${s.demoNow} in the demo`)}${tile(s.demoNow, 'In the demo now', `${s.demoNow === 1 ? 'person' : 'people'} using PIN 1234 right now`)}${tile(s.activeToday, 'Active today')}${tile(s.visitsToday, 'Visits today', `${s.uniqueToday} unique`)}${tile(s.visits7d, 'Visits, 7 days')}${tile(s.visitsAll, 'All-time visits', s.since ? `since ${new Date(s.since).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}` : '')}</div>
    <div class="spark">${bars}</div>
    ${s.namesNow?.length ? `<p class="cap" style="margin:12px 0 0">Online with a PIN: ${s.namesNow.map((n) => `<b style="color:#eaf0f8">${esc(n)}</b>`).join(', ')}</p>` : ''}</div>`;
}

function launchPanel() {
  const l = signupList;
  return `<div class="panel"><h3>Launch list</h3><p class="cap">${l.length} ${l.length === 1 ? 'person' : 'people'} asked to hear when Nexus launches (from the home page).</p>
    ${l.length ? `<div class="row" style="margin-bottom:10px"><button class="btn sm" type="button" data-copy="${esc(l.map((x) => x.contact).join('\n'))}">Copy all</button></div>
    <div style="max-height:260px;overflow:auto;border:1px solid var(--line);border-radius:12px">${l.map((x) => `<div style="display:flex;justify-content:space-between;gap:10px;padding:9px 12px;border-bottom:1px solid var(--line);font-size:13.5px"><b style="font-weight:600">${esc(x.contact)}</b><span style="color:var(--muted)">${when(x.t)}</span></div>`).join('')}</div>` : ''}</div>`;
}

function row(p) {
  const self = p.id === me;
  const access = p.access === 'active' ? (p.expiresAt ? `<span class="pill active">ACTIVE</span> <small style="color:var(--muted)">${left(p.expiresAt)}</small>` : '<span class="pill active">ACTIVE</span> <small style="color:var(--muted)">no limit</small>') : `<span class="pill ${p.access}">${p.access.toUpperCase()}</span>`;
  const dv = stats?.demo;
  const bound = p.demo ? `<div class="demo-live"><i class="live-dot"></i><b data-live="demoNow">${stats?.demoNow ?? 0}</b> active now</div><div><span>Visited:</span> <b>${dv ? dv.visits : 0}</b> time${dv?.visits === 1 ? '' : 's'} · <b>${dv ? dv.people : 0}</b> ${dv?.people === 1 ? 'person' : 'people'}</div><div><span>Today:</span> <b>${dv ? dv.today : 0}</b></div><div style="color:var(--muted);font-size:12px">Simulation for everyone who enters this PIN — no real accounts, no AI</div>` : p.admin ? '<span style="color:var(--muted)">Admins can use any account</span>' : Object.keys(PART).map((k) => (p.bound?.[k] ? `<div><span>${PART[k]}:</span> <b>${esc(p.bound[k].label)}</b><button data-a="reset" data-part="${k}" data-id="${p.id}" title="Reset — lets ${esc(p.name)} log into a different ${PART[k]} account" type="button">✕ reset</button></div>` : `<div><span>${PART[k]}:</span> not yet</div>`)).join('');
  return `<div class="pinrow">
    <div class="nm"><b>${esc(p.name)}</b> ${p.owner ? '<span class="pill owner">FOUNDER</span>' : p.demo ? '<span class="pill demo">DEMO</span>' : p.admin ? '<span class="pill admin">ADMIN</span>' : ''}${self ? ' <small style="display:inline;color:var(--muted)">(you)</small>' : ''}<small>Last used ${when(p.lastUsed)}</small></div>
    <div>${p.pin ? `<span class="code" data-pin="${esc(p.pin)}">••••••</span> <button class="btn sm" data-a="show" type="button">Show</button>` : '<span style="color:var(--muted)">—</span>'}</div>
    <div>${access}</div>
    <div class="cap-acc">${bound}</div>
    <div class="acts">${p.owner ? '' : p.demo ? `
      ${p.access === 'active' ? `<button class="btn sm warn" data-a="revoke" data-id="${p.id}" type="button">Switch off</button>` : `<button class="btn sm" data-a="restore" data-id="${p.id}" type="button">Switch on</button>`}
      <button class="btn sm" data-a="days" data-id="${p.id}" type="button">Days…</button>` : `
      ${p.access === 'active' ? `<button class="btn sm warn" data-a="revoke" data-id="${p.id}" type="button" ${self ? 'disabled' : ''}>Switch off</button>` : `<button class="btn sm" data-a="restore" data-id="${p.id}" type="button">Switch on</button>`}
      <button class="btn sm" data-a="days" data-id="${p.id}" type="button">Days…</button>
      <button class="btn sm" data-a="role" data-id="${p.id}" data-admin="${p.admin ? '' : '1'}" type="button" ${self ? 'disabled' : ''}>${p.admin ? 'Make user' : 'Make admin'}</button>
      <button class="btn sm" data-a="rename" data-id="${p.id}" type="button">Rename</button>
      <button class="btn sm" data-a="newpin" data-id="${p.id}" data-n="${esc(p.name)}" type="button" ${self ? 'disabled' : ''}>New PIN</button>
      <button class="btn sm bad" data-a="delete" data-id="${p.id}" data-n="${esc(p.name)}" type="button" ${self ? 'disabled' : ''}>Delete</button>`}</div>
  </div>`;
}

function ownerPanel() {
  const c = chan || {};
  const tg = c.telegram ? '<span class="pill active">CONNECTED</span>' : c.telegramBot ? '<span class="pill expired">BOT SET · CHAT NOT FOUND</span>' : '<span class="pill revoked">NOT SET UP</span>';
  return `<div class="panel" id="own"><h3>Your Admin/Founder PIN</h3><p class="cap">Replacing it (or resetting it if forgotten, from the lock screen) needs a code sent to your Telegram — or your email when Telegram is down. Nexus then makes a new PIN nobody else has and shows it to you.</p>
    <div class="row" style="margin-bottom:12px;align-items:center"><span>Telegram ${tg}</span><span>Email ${c.email ? '<span class="pill active">SET</span>' : '<span class="pill revoked">NOT SET UP</span>'}</span>${c.telegramBot && !c.telegram ? '<button class="btn sm" data-a="tg" type="button">Connect Telegram</button><small style="color:var(--muted)">Send /start to your bot first</small>' : ''}</div>
    <div class="row" id="chg"><button class="btn" data-a="send-code" type="button" ${c.telegram || c.email ? '' : 'disabled'}>Send me a code</button>
      <div class="fld"><label for="o-code">Code</label><input class="inp" id="o-code" inputmode="numeric" maxlength="6"></div>
      <button class="btn pri" data-a="set-pin" type="button">Make my new PIN</button></div>
    <div class="msg" id="o-msg"></div>${ownerNew ? `<div class="newpin"><div><div style="color:var(--muted);font-size:12.5px">Your new Admin/Founder PIN — the old one no longer works</div><b class="pin">${esc(ownerNew)}</b></div><button class="btn sm" data-copy="${esc(ownerNew)}" type="button">Copy PIN</button></div>` : ''}</div>`;
}

async function onClick(e) {
  const b = e.target.closest('button'); if (!b) return;
  if (b.dataset.copy) { try { await navigator.clipboard.writeText(b.dataset.copy); b.textContent = 'Copied ✓'; } catch { await ask('Copy this:', 'input', b.dataset.copy); } return; }
  const act = b.dataset.a; if (!act) return;
  if (act === 'inbox') { inbox?.open(b.dataset.t || null); return; }
  const id = b.dataset.id, msg = $('#o-msg');
  try {
    if (act === 'show') { const c = b.previousElementSibling; const shown = c.textContent !== '••••••'; c.textContent = shown ? '••••••' : c.dataset.pin; b.textContent = shown ? 'Show' : 'Hide'; return; }
    if (act === 'revoke' || act === 'restore') await api({ action: act, id });
    if (act === 'days') { const d = await ask('How many days from now should this PIN work? Leave empty for no limit.', 'input','7'); if (d === null) return; await api({ action: 'days', id, days: d.trim() || null }); }
    if (act === 'role') { if (!await ask(b.dataset.admin ? 'Give this PIN admin access (it will see this page)?' : 'Make this PIN a normal user?')) return; await api({ action: 'role', id, admin: !!b.dataset.admin }); }
    if (act === 'rename') { const n = await ask('New name:','input'); if (!n) return; await api({ action: 'rename', id, name: n }); }
    if (act === 'delete') { if (!await ask(`Delete ${b.dataset.n}'s PIN? Their saved logins and settings are removed.`)) return; await api({ action: 'delete', id }); }
    if (act === 'reset') { if (!await ask(`Reset the captured ${PART[b.dataset.part]} account? The person is signed out of it and can then log into a different one.`)) return; await api({ action: 'reset', id, part: b.dataset.part }); }
    if (act === 'tg') { const r = await accountPost('owner', { action: 'connect-telegram' }); chan = r; draw(); $('#o-msg').className = 'msg ok'; $('#o-msg').textContent = `Telegram connected (${r.name}) — check your chat.`; return; }
    if (act === 'send-code') { const r = await accountPost('owner', { action: 'send', purpose: 'change' }); msg.className = 'msg ok'; msg.textContent = `Code sent to ${r.sentTo.join(' and ')}.`; return; }
    if (act === 'set-pin') {
      const r = await accountPost('owner', { action: 'set', code: $('#o-code').value.trim() });
      ownerNew = r.pin; await api(); draw(); return;
    }
    if (act === 'newpin') {
      if (!await ask(`Give ${b.dataset.n} a new PIN? Their current PIN stops working straight away; their saved logins and settings stay.`)) return;
      const j = await api({ action: 'newpin', id }); lastNew = { pin: j.pin, name: j.name, days: '' }; flash = null; draw(); return;
    }
    flash = null; draw();
  } catch (x) { if (msg && ['send-code', 'set-pin', 'tg'].includes(act)) { msg.className = 'msg err'; msg.textContent = x.message; } else { flash = { kind: 'err', text: x.message }; draw(); } }
}

// Runs last, so everything above is defined before the page is drawn (e.g. when opened straight at #admin).
a = await ensureUnlocked();
// Demo profile: every trader opens in simulator mode.
if (a?.demo) document.querySelectorAll('a[href^="/deriv/"], a[href^="/capital/"], a[href^="/crypto/"]').forEach((l) => { if (!/[?&]sim\b/.test(l.getAttribute('href'))) l.setAttribute('href', `${l.getAttribute('href')}?sim`); });
if (a?.unlocked) {
  const bar = $('#acct'); bar.hidden = false;
  const drawBar = () => {
    const h = Math.max(0, Math.round((a.expiresAt - Date.now()) / 36e5));
    bar.innerHTML = `<button class="av" type="button" id="av-btn" title="Change profile picture" aria-label="Change profile picture">${avatarHTML()}</button><span>Signed in as <b>${esc(a.name)}</b> · PIN again in ${h >= 24 ? Math.round(h / 24) + ' days' : h + ' h'}</span>
      ${a.admin ? `<button id="ibx-btn" type="button" title="Messages from the Human chat">Inbox${badge(inbox?.unread || 0)}</button><button id="adm-btn" type="button">${location.hash === '#admin' ? '← Platforms' : 'Admin settings'}</button>` : ''}
      <button id="news-btn" type="button" title="Market news and your weather">News</button><button id="lock" type="button">Lock</button><button id="out" type="button" title="Lock and sign this device out of Deriv, Capital.com and Bybit (your PIN brings them back)">Sign out here</button>`;
    $('#lock').onclick = () => lockNow();
    $('#news-btn').onclick = () => { if (location.hash === '#admin') location.hash = ''; setTimeout(() => document.getElementById('news')?.scrollIntoView({ behavior: 'smooth' }), 60); };
    $('#av-btn').onclick = () => pickAvatar(drawBar);
    $('#out').onclick = async () => { if (await ask('Sign this device out of Nexus, Deriv, Capital.com and Bybit? Your PIN brings them all back.')) lockNow({ signOut: true }); };
    if (a.admin) { $('#adm-btn').onclick = () => { location.hash = location.hash === '#admin' ? '' : '#admin'; }; $('#ibx-btn').onclick = () => inbox?.open(); }
    // Phone: a round badge opens an app-style sheet with the same actions.
    let mini = $('#acct-mini');
    if (!mini) { mini = document.createElement('button'); mini.id = 'acct-mini'; mini.className = 'acct-mini'; mini.type = 'button'; mini.setAttribute('aria-label', 'Account'); bar.after(mini); }
    mini.innerHTML = avatarHTML() + (a.admin ? badge(inbox?.unread || 0) : '');
    let sh = $('#sheet');
    if (!sh) { sh = document.createElement('div'); sh.id = 'sheet'; sh.className = 'sheet'; document.body.appendChild(sh); sh.addEventListener('click', (e) => { if (e.target === sh) sh.classList.remove('open'); }); }
    sh.innerHTML = `<div class="pane"><div class="grab"></div><h4>${esc(a.name)}</h4><p>Unlocked on this device · PIN again in ${h >= 24 ? Math.round(h / 24) + ' days' : h + ' h'}</p>
      <button class="nbtn" data-s="avatar" type="button">Change profile picture</button>
      ${a.admin ? `<button class="nbtn pri" data-s="inbox" type="button">Inbox${badge(inbox?.unread || 0)}</button>` : ''}
      ${a.admin ? `<button class="nbtn pri" data-s="admin" type="button">${location.hash === '#admin' ? 'Back to traders' : 'Admin settings'}</button>` : ''}
      <button class="nbtn" data-s="news" type="button">Market news &amp; weather</button>
      <button class="nbtn" data-s="lock" type="button">Lock Nexus</button><button class="nbtn" data-s="out" type="button">Sign out on this device</button></div>`;
    mini.onclick = () => sh.classList.add('open');
    sh.querySelector('.pane').onclick = async (e) => { const b = e.target.closest('[data-s]'); if (!b) return; sh.classList.remove('open');
      if (b.dataset.s === 'inbox') inbox?.open();
      if (b.dataset.s === 'admin') location.hash = location.hash === '#admin' ? '' : '#admin';
      if (b.dataset.s === 'avatar') pickAvatar(drawBar);
      if (b.dataset.s === 'news') { if (location.hash === '#admin') location.hash = ''; setTimeout(() => document.getElementById('news')?.scrollIntoView({ behavior: 'smooth' }), 60); }
      if (b.dataset.s === 'lock') lockNow();
      if (b.dataset.s === 'out' && await ask('Sign this device out of Nexus, Deriv, Capital.com and Bybit? Your PIN brings them all back.')) lockNow({ signOut: true }); };
  };
  if (a.admin) {
    inbox = mountInbox();
    inbox.onUnread((n) => {
      document.querySelectorAll('[data-ibx]').forEach((el) => { el.hidden = !n; el.textContent = n > 99 ? '99+' : n; });
      document.title = document.title.replace(/^\(\d+\+?\) /, '') ; if (n) document.title = `(${n > 99 ? '99+' : n}) ${document.title}`;
      if (location.hash === '#admin' && $('.ibx-panel')) { const p = $('.ibx-panel'); const t = document.createElement('div'); t.innerHTML = inboxPanel(); p.replaceWith(t.firstElementChild); }
    });
    if (new URLSearchParams(location.search).has('inbox') || location.hash === '#inbox') inbox.open();
  }
  const route = () => { const on = a.admin && location.hash === '#admin'; document.body.classList.toggle('view-admin', on); drawBar(); if (on) adminPage(); };
  addEventListener('hashchange', route); route();
}


// "Try the demo": switch this browser to the demo profile (PIN 1234 — simulation only) and reload.
document.getElementById('try-demo')?.addEventListener('click', async (e) => {
  const b = e.currentTarget; b.disabled = true; b.textContent = 'Opening the demo…';
  try { await accountPost('unlock', { pin: '1234' }); location.reload(); } catch (x) { b.disabled = false; b.textContent = 'Try the demo'; await ask(x.message,'notice'); }
});
// "Coming soon" launch list.
document.getElementById('soon-f')?.addEventListener('submit', async (e) => {
  e.preventDefault();
  const f = e.currentTarget, inp = f.querySelector('input'), msg = document.getElementById('soon-msg'), btn = f.querySelector('button');
  const contact = inp.value.trim(); if (!contact) { msg.className = 'soon-msg err'; msg.textContent = 'Enter your email address'; return; }
  btn.disabled = true;
  try {
    const r = await fetch('/api/signup', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json', 'X-Nexus': '1' }, body: JSON.stringify({ contact }) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error || 'Could not sign you up — try again');
    msg.className = 'soon-msg ok'; msg.textContent = j.already ? 'You are already on the list — we will be in touch.' : 'You are on the list. We will tell you the moment Nexus opens.'; inp.value = '';
  } catch (x) { msg.className = 'soon-msg err'; msg.textContent = x.message; }
  btn.disabled = false;
});
