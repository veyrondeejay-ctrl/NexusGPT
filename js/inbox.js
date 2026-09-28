// Admin inbox (admin PINs only, home page): every support chat that reached the team ("Human"), one conversation per
// visitor, kept permanently. Answer from here — the reply lands in the visitor's chat and is copied to Telegram — and
// answers given on Telegram show up here too. A badge counts unread messages; a new message pops up a notice (and a
// system notification when allowed) wherever you are on the home page.
// The main admin sees every conversation and can hide any from the other admins; every other admin also has a
// private "Main admin" conversation (their messages go to the main admin, and to Telegram). Pictures both ways.
const esc = (x) => String(x ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const API = '/api/account/inbox';
const req = async (q = '', body = null) => {
  const r = await fetch(`${API}${q}`, { method: body ? 'POST' : 'GET', credentials: 'same-origin', cache: 'no-store', headers: { 'Content-Type': 'application/json', 'X-Nexus': '1' }, body: body ? JSON.stringify(body) : undefined });
  const j = await r.json().catch(() => ({})); if (!r.ok) throw new Error(j.error || `Error ${r.status}`); return j;
};
const ago = (t) => { const s = Math.max(0, (Date.now() - t) / 1000); return s < 60 ? 'now' : s < 3600 ? `${Math.floor(s / 60)}m` : s < 86400 ? `${Math.floor(s / 3600)}h` : s < 7 * 86400 ? `${Math.floor(s / 86400)}d` : new Date(t).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }); };
const clock = (t) => new Date(t).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
const dayOf = (t) => { const d = new Date(t), today = new Date(); const y = new Date(); y.setDate(today.getDate() - 1); return d.toDateString() === today.toDateString() ? 'Today' : d.toDateString() === y.toDateString() ? 'Yesterday' : d.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: d.getFullYear() === today.getFullYear() ? undefined : 'numeric' }); };
const initial = (w) => (String(w || 'V').replace(/[^A-Za-z]/g, '').slice(0, 1) || 'V').toUpperCase();
const HUE = (s) => { let h = 0; for (const c of String(s)) h = (h * 31 + c.charCodeAt(0)) % 360; return h; };
const WHERE = { home: 'Home page', deriv: 'Binary', binary: 'Binary', capital: 'CFDs', cfds: 'CFDs', crypto: 'Crypto' };

const CSS = `
.ibx-badge{display:inline-grid;place-items:center;min-width:18px;height:18px;padding:0 5px;margin-left:6px;border-radius:9px;background:#ff453a;color:#fff;font:700 11px/1 Inter,system-ui,sans-serif;vertical-align:1px;box-sizing:border-box}
.ibx-badge[hidden]{display:none}
.ibx{position:fixed;inset:0;z-index:100010;background:rgba(0,0,0,.6);display:flex;align-items:center;justify-content:center;opacity:0;transition:opacity .2s;font-family:Inter,system-ui,sans-serif;color:#eef0f5}
.ibx.in{opacity:1}
.ibx-win{width:min(1100px,96vw);height:min(760px,92vh);background:#0d0e12;border:1px solid rgba(255,255,255,.1);border-radius:20px;display:grid;grid-template-columns:340px minmax(0,1fr);overflow:hidden;box-shadow:0 30px 80px rgba(0,0,0,.7)}
.ibx-side{display:flex;flex-direction:column;min-height:0;border-right:1px solid rgba(255,255,255,.08);background:#0a0b0e}
.ibx-hd{display:flex;align-items:center;gap:10px;padding:16px 16px 12px}
.ibx-hd h3{margin:0;font:700 18px Inter,sans-serif;flex:1}
.ibx-hd small{color:#8e8e93;font-size:12px}
.ibx-x{width:34px;height:34px;border-radius:50%;border:1px solid rgba(255,255,255,.14);background:none;color:#c7c7cc;font:400 20px/1 system-ui;cursor:pointer;flex:none}
.ibx-find{margin:0 14px 10px;height:38px;border-radius:10px;border:1px solid rgba(255,255,255,.1);background:#15161b;color:#fff;padding:0 12px;font:14px Inter,sans-serif;outline:0}
.ibx-tools{display:flex;gap:6px;padding:0 14px 10px}
.ibx-tools button{flex:1;height:30px;border-radius:8px;border:1px solid rgba(255,255,255,.1);background:none;color:#a1a1a6;font:600 12px Inter,sans-serif;cursor:pointer}
.ibx-tools button.on{background:#f5f5f7;color:#000;border-color:#f5f5f7}
.ibx-list{flex:1;overflow-y:auto;min-height:0;padding:0 8px 10px}
.ibx-it{display:grid;grid-template-columns:40px minmax(0,1fr) auto;gap:10px;align-items:center;width:100%;padding:10px 8px;border:0;border-radius:12px;background:none;color:inherit;text-align:left;cursor:pointer}
.ibx-it:hover{background:rgba(255,255,255,.04)}
.ibx-it.sel{background:rgba(48,213,200,.1)}
.ibx-av{width:40px;height:40px;border-radius:50%;display:grid;place-items:center;font:700 16px Inter,sans-serif;color:#fff}
.ibx-it b{display:block;font:600 14px Inter,sans-serif;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.ibx-it b small{font-weight:500;color:#8e8e93;font-size:11.5px;margin-left:4px}
.ibx-it span{display:block;font-size:12.5px;color:#8e8e93;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;margin-top:2px}
.ibx-it.unread b,.ibx-it.unread span{color:#fff}
.ibx-it .meta{display:flex;flex-direction:column;align-items:flex-end;gap:5px;font-size:11.5px;color:#8e8e93}
.ibx-it .meta i{font-style:normal;min-width:20px;height:20px;border-radius:10px;background:#30d5c8;color:#00201d;font:700 11px/20px Inter,sans-serif;text-align:center;padding:0 5px;box-sizing:border-box}
.ibx-empty{padding:30px 18px;color:#8e8e93;font-size:13.5px;text-align:center;line-height:1.5}
.ibx-main{display:flex;flex-direction:column;min-height:0;min-width:0}
.ibx-ch{display:flex;align-items:center;gap:12px;padding:14px 18px;border-bottom:1px solid rgba(255,255,255,.08)}
.ibx-ch .who{flex:1;min-width:0}
.ibx-ch .who b{display:block;font:700 16px Inter,sans-serif;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.ibx-ch .who small{color:#8e8e93;font-size:12px}
.ibx-back{display:none;width:34px;height:34px;border-radius:50%;border:1px solid rgba(255,255,255,.14);background:none;color:#fff;font:400 18px/1 system-ui;cursor:pointer;flex:none}
.ibx-msgs{flex:1;overflow-y:auto;padding:16px 18px;display:flex;flex-direction:column;gap:6px;min-height:0}
.ibx-day{align-self:center;margin:10px 0 4px;padding:3px 10px;border-radius:999px;background:rgba(255,255,255,.06);color:#a1a1a6;font:600 11px Inter,sans-serif}
.ibx-m{max-width:76%;padding:9px 12px 7px;border-radius:16px;font-size:14px;line-height:1.45;white-space:pre-wrap;word-wrap:break-word}
.ibx-m small{display:block;margin-top:3px;font-size:10.5px;opacity:.6;text-align:right}
.ibx-m.user{align-self:flex-start;background:#1c1d23;border-bottom-left-radius:5px}
.ibx-m.owner{align-self:flex-end;background:#0f5f59;color:#e8fffc;border-bottom-right-radius:5px}
.ibx-m.ai{align-self:flex-start;background:transparent;border:1px dashed rgba(255,255,255,.14);color:#a1a1a6;border-bottom-left-radius:5px}
.ibx-m.ai::before{content:'AI assistant';display:block;font:700 10px Inter,sans-serif;letter-spacing:.08em;text-transform:uppercase;color:#8e8e93;margin-bottom:3px}
.ibx-m.system{align-self:center;max-width:90%;background:none;color:#6e6e73;font-size:11.5px;text-align:center;padding:2px 8px}
.ibx-m.system small{display:none}
.ibx-send{display:flex;gap:8px;align-items:flex-end;padding:12px 14px calc(12px + env(safe-area-inset-bottom));border-top:1px solid rgba(255,255,255,.08)}
.ibx-send textarea{flex:1;min-height:44px;max-height:160px;resize:none;border-radius:14px;border:1px solid rgba(255,255,255,.12);background:#15161b;color:#fff;padding:11px 14px;font:15px/1.4 Inter,sans-serif;outline:0}
.ibx-send button{height:44px;padding:0 18px;border-radius:14px;border:0;background:#30d5c8;color:#00201d;font:700 14px Inter,sans-serif;cursor:pointer}
.ibx-send button:disabled{opacity:.5;cursor:default}
.ibx-note{padding:0 16px 8px;font-size:11.5px;color:#6e6e73}
.ibx-err{padding:0 16px 8px;font-size:12.5px;color:#ff6961}
.ibx-pic{display:block;max-width:100%;max-height:300px;border-radius:10px;margin:2px 0 4px;cursor:zoom-in;background:rgba(255,255,255,.06);min-width:90px;min-height:60px;object-fit:cover}
.ibx-m .by{display:block;font:700 10.5px Inter,sans-serif;letter-spacing:.04em;opacity:.7;margin-bottom:2px}
.ibx-send .ibx-att{width:44px;height:44px;padding:0;flex:none;border-radius:50%;border:0;background:rgba(255,255,255,.08);color:#e5e5ea;display:grid;place-items:center;cursor:pointer}
.ibx-att svg{width:18px;height:18px}.ibx-send .ibx-att:hover{background:rgba(255,255,255,.14);color:#fff}
.ibx-tray{display:flex;gap:8px;padding:10px 14px 0;overflow-x:auto}
.ibx-tray div{position:relative;flex:none;width:72px;height:72px;border-radius:12px;overflow:hidden;border:1px solid rgba(255,255,255,.16);background:#07080a}
.ibx-tray img{width:100%;height:100%;object-fit:cover;display:block;cursor:zoom-in}
.ibx-tray button{position:absolute;top:4px;right:4px;width:22px;height:22px;border-radius:50%;border:0;background:rgba(0,0,0,.72);color:#fff;font:600 12px/22px Inter,sans-serif;cursor:pointer;padding:0}
.ibx-tray .busy{display:grid;place-items:center;color:#8e8e93;font-size:11px}
.ibx-main{position:relative}
.ibx-main.drop::after{content:'Drop pictures to add them';position:absolute;inset:10px;border-radius:16px;border:2px dashed rgba(48,213,200,.7);background:rgba(8,10,12,.85);display:grid;place-items:center;font:600 16px Inter,sans-serif;color:#e5fffb;pointer-events:none;z-index:3}
.ibx-hide{height:32px;padding:0 12px;border-radius:999px;border:1px solid rgba(255,255,255,.14);background:none;color:#c7c7cc;font:600 12px Inter,sans-serif;cursor:pointer;white-space:nowrap;flex:none}
.ibx-hide.on{background:rgba(255,159,10,.14);border-color:rgba(255,159,10,.5);color:#ffd08a}
.ibx-tag{display:inline-block;margin-left:6px;padding:1px 6px;border-radius:6px;font:700 9.5px Inter,sans-serif;letter-spacing:.05em;vertical-align:1px;background:rgba(255,159,10,.16);color:#ffd08a}
.ibx-askb{height:32px;padding:0 12px;border-radius:999px;border:1px solid rgba(167,139,250,.45);background:rgba(167,139,250,.12);color:#ddd2ff;font:600 12px Inter,sans-serif;cursor:pointer;white-space:nowrap;flex:none;display:inline-flex;align-items:center;gap:6px}
.ibx-askb.on{background:#a78bfa;color:#140b2e;border-color:#a78bfa}
.ibx-ask{border-top:1px solid rgba(167,139,250,.3);background:linear-gradient(180deg,rgba(167,139,250,.07),rgba(167,139,250,.02));display:flex;flex-direction:column;max-height:46%;min-height:0}
.ibx-ask .top{display:flex;align-items:center;gap:8px;padding:9px 14px 0;font:700 11px Inter,sans-serif;letter-spacing:.08em;text-transform:uppercase;color:#c9b8ff}
.ibx-ask .top span{flex:1}.ibx-ask .top small{font:500 11px Inter,sans-serif;letter-spacing:0;text-transform:none;color:#8e8e93}
.ibx-ask .top{padding-bottom:8px;border-bottom:1px solid rgba(167,139,250,.14)}
.ibx-ask .log{overflow-y:auto;padding:10px 14px 8px;display:flex;flex-direction:column;gap:8px;min-height:0}
.ibx-ask .q{align-self:flex-end;max-width:85%;padding:7px 11px;border-radius:12px;background:rgba(255,255,255,.07);font-size:13px;white-space:pre-wrap}
.ibx-ask .a{align-self:flex-start;max-width:92%;padding:9px 12px;border-radius:12px;background:rgba(167,139,250,.13);border:1px solid rgba(167,139,250,.28);font-size:13.5px;line-height:1.45;white-space:pre-wrap}
.ibx-ask .a .acts{display:flex;gap:6px;margin-top:8px}
.ibx-ask .a .acts button{height:28px;padding:0 10px;border-radius:8px;border:1px solid rgba(255,255,255,.16);background:rgba(0,0,0,.25);color:#f5f5f7;font:600 12px Inter,sans-serif;cursor:pointer}
.ibx-ask .a .acts button.pri{background:#a78bfa;border-color:#a78bfa;color:#140b2e}
.ibx-ask .a small{display:block;margin-top:4px;font-size:10.5px;color:#8e8e93}
.ibx-ask .row{display:flex;gap:8px;padding:6px 14px 10px;align-items:flex-end}
.ibx-ask .row textarea{flex:1;min-height:38px;max-height:120px;resize:none;border-radius:12px;border:1px solid rgba(167,139,250,.35);background:#120f1c;color:#fff;padding:9px 12px;font:14px/1.4 Inter,sans-serif;outline:0}
.ibx-ask .row button{height:38px;padding:0 13px;border-radius:12px;border:0;background:#a78bfa;color:#140b2e;font:700 13px Inter,sans-serif;cursor:pointer;white-space:nowrap}
.ibx-ask .row button.ghost{background:rgba(167,139,250,.15);color:#e3d9ff;border:1px solid rgba(167,139,250,.4)}
.ibx-ask .row button:disabled{opacity:.55;cursor:default}
.ibx-ask .empty{color:#a89fc4;font-size:12.5px;padding:2px 0 4px}
.ibx-mask{float:left;margin:0 10px 0 0;padding:0;border:0;background:none;color:#c9b8ff;font:600 10.5px Inter,sans-serif;cursor:pointer;opacity:0;transition:opacity .15s}
.ibx-m:hover .ibx-mask,.ibx-mask:focus{opacity:1}
@media (hover:none){.ibx-mask{opacity:.85}}
.ibx-ask .row{flex-wrap:wrap}.ibx-ask .row textarea{min-width:180px}
.ibx-tag.sens{background:rgba(255,69,58,.18);color:#ff9f97}
.ibx-alert{margin:0 18px;padding:9px 12px;border-radius:12px;background:rgba(255,69,58,.1);border:1px solid rgba(255,69,58,.35);color:#ffc9c4;font-size:12.5px;line-height:1.45}
.ibx-tag.adm{background:rgba(167,139,250,.18);color:#d4c6ff}
.ibx-it.pin{border:1px solid rgba(167,139,250,.28);margin-bottom:6px}
.ibx-pick{flex:1;display:grid;place-items:center;color:#6e6e73;font-size:14px;text-align:center;padding:30px}
.ibx-toast{position:fixed;right:16px;top:16px;z-index:100020;max-width:340px;display:flex;gap:10px;align-items:flex-start;padding:12px 14px;border-radius:14px;background:#15161b;border:1px solid rgba(48,213,200,.45);box-shadow:0 18px 40px rgba(0,0,0,.6);color:#eef0f5;font:13.5px/1.4 Inter,system-ui,sans-serif;cursor:pointer;transform:translateY(-10px);opacity:0;transition:transform .3s,opacity .3s}
.ibx-toast.in{transform:none;opacity:1}
.ibx-toast b{display:block;font-weight:700}
.ibx-toast span{color:#a1a1a6;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
@media (max-width:760px){
  .ibx{align-items:stretch}
  .ibx-win{width:100vw;height:100%;border-radius:0;border:0;grid-template-columns:1fr}
  .ibx-win.open .ibx-side{display:none}
  .ibx-win:not(.open) .ibx-main{display:none}
  .ibx-back{display:block}
  .ibx-hide{padding:0 9px;font-size:11px}.ibx-askb{padding:0 9px;font-size:11px}.ibx-askb .lg{display:none}
  .ibx-ask{max-height:55%}.ibx-hide .lg{display:none}
  .ibx-ch{gap:9px;padding-left:12px;padding-right:12px}.ibx-ch .ibx-av{width:34px;height:34px;font-size:14px}
  .ibx-ch .who small{display:block;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
  html.ibx-on .nx-chat-b,html.ibx-on .nx-chat{display:none!important}
  .ibx-hd{padding-top:calc(14px + env(safe-area-inset-top))}
  .ibx-ch{padding-top:calc(12px + env(safe-area-inset-top))}
  .ibx-m{max-width:86%}
  .ibx-toast{left:12px;right:12px;max-width:none;top:calc(12px + env(safe-area-inset-top))}
}`;

export function mountInbox() {
  if (!document.getElementById('ibx-css')) { const st = document.createElement('style'); st.id = 'ibx-css'; st.textContent = CSS; document.head.append(st); }
  const state = { threads: [], unread: 0, sel: null, thread: null, filter: 'all', q: '', open: false, known: null, err: '', owner: false, sending: false, pending: [], shrinking: 0, ask: false, asking: false, askErr: '' };
  const MAX_PICS = 4; // pictures waiting to go with the next reply
  const listeners = new Set();
  let root = null, pollT = null, threadT = null;
  const emit = () => { for (const f of listeners) try { f(state.unread); } catch { /* */ } };

  // ---- notifications
  const beep = () => { try { const C = window.AudioContext || window.webkitAudioContext; const c = new C(); const o = c.createOscillator(), g = c.createGain(); o.type = 'sine'; o.frequency.value = 880; g.gain.setValueAtTime(0.0001, c.currentTime); g.gain.exponentialRampToValueAtTime(0.12, c.currentTime + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, c.currentTime + 0.35); o.connect(g).connect(c.destination); o.start(); o.stop(c.currentTime + 0.4); } catch { /* */ } };
  const toast = (e) => {
    document.querySelector('.ibx-toast')?.remove();
    const t = document.createElement('div'); t.className = 'ibx-toast';
    t.innerHTML = `<div class="ibx-av" style="width:34px;height:34px;font-size:14px;background:hsl(${HUE(e.tid)} 45% 32%)">${esc(initial(e.who))}</div><div><b>${esc(e.who)} · #${esc(e.short)}</b><span>${esc(e.lastText)}</span></div>`;
    t.onclick = () => { t.remove(); open(e.tid); };
    document.body.append(t); requestAnimationFrame(() => t.classList.add('in'));
    setTimeout(() => { t.classList.remove('in'); setTimeout(() => t.remove(), 400); }, 8000);
    beep();
    try { if ('Notification' in window && Notification.permission === 'granted' && document.hidden) { const n = new Notification(`Nexus inbox — ${e.who}`, { body: e.lastText, tag: `nexus-${e.tid}` }); n.onclick = () => { window.focus(); open(e.tid); n.close(); }; } } catch { /* */ }
  };
  // New visitor messages since the last check → a notice (not on the first load, and not for the chat you are reading).
  const notice = (threads) => {
    const seen = state.known; state.known = new Map(threads.map((e) => [e.tid, `${e.last}|${e.unread}`]));
    if (!seen) return;
    for (const e of threads) if (e.unread > 0 && (e.mine ? e.lastFrom === 'owner' : ['user', 'ai'].includes(e.lastFrom)) && seen.get(e.tid) !== `${e.last}|${e.unread}` && !(state.open && state.sel === e.tid)) { if (state.open) beep(); else toast(e); break; }
  };

  async function refresh() {
    try {
      const j = await req(); const threads = (j.threads || []).sort((a, b) => (b.mine ? 1 : 0) - (a.mine ? 1 : 0));
      const sig = JSON.stringify([j.owner, j.unread, threads.map((e) => [e.tid, e.last, e.unread, e.lastText, e.hidden, e.alert, e.who])]);
      const changed = sig !== state.listSig || state.err;
      state.owner = !!j.owner; state.threads = threads; state.unread = j.unread || 0; state.err = ''; state.listSig = sig;
      notice(state.threads); emit(); if (changed) drawList();
    } catch (e) { if (state.err !== e.message) { state.err = e.message; draw(); } }
  }
  async function loadThread(tid, markRead = true) {
    try {
      const j = await req(`?t=${encodeURIComponent(tid)}${markRead ? '' : '&peek=1'}`);
      if (state.sel !== tid) return;
      const grew = !state.thread || j.thread.msgs.length !== state.thread.msgs.length;
      const sig = JSON.stringify([j.thread.msgs.length, j.thread.msgs.at(-1)?.t, j.thread.hidden, j.thread.alert, (j.thread.notes || []).length, j.thread.who]);
      const changed = sig !== state.threadSig || !state.thread;
      state.thread = j.thread; state.threadSig = sig;
      const e = state.threads.find((x) => x.tid === tid); if (e && markRead && e.unread) { state.unread -= e.unread; e.unread = 0; emit(); drawList(); }
      if (changed) draw(grew);
    } catch (e) { if (state.err !== e.message) { state.err = e.message; draw(); } }
  }
  function open(tid = null) {
    state.open = true;
    if (!root) {
      root = document.createElement('div'); root.className = 'ibx'; root.setAttribute('role', 'dialog'); root.setAttribute('aria-label', 'Inbox');
      root.addEventListener('click', onClick); root.addEventListener('input', onInput); root.addEventListener('keydown', onKey); root.addEventListener('change', onChange);
      root.addEventListener('paste', onPaste); root.addEventListener('dragenter', onDragEnter); root.addEventListener('dragover', onDragOver); root.addEventListener('dragleave', onDragLeave); root.addEventListener('drop', onDrop);
      document.body.append(root); requestAnimationFrame(() => root.classList.add('in'));
      document.documentElement.style.overflow = 'hidden'; document.documentElement.classList.add('ibx-on');
    }
    if (tid) select(tid); else { draw(); refresh(); }
  }
  function close() {
    state.open = false; state.sel = null; state.thread = null; clearInterval(threadT);
    if (root) { root.remove(); root = null; } document.documentElement.style.overflow = ''; document.documentElement.classList.remove('ibx-on');
  }
  function select(tid) {
    if (tid !== state.sel) { state.pending = []; state.askErr = ''; state.threadSig = null; }
    state.sel = tid; state.thread = null; draw(true);
    clearInterval(threadT); loadThread(tid); threadT = setInterval(() => state.sel && loadThread(state.sel), 5000);
  }
  function listHTML() {
    const q = state.q.toLowerCase();
    const rows = state.threads.filter((e) => (state.filter === 'unread' ? e.unread > 0 : true) && (!q || `${e.who} ${e.short} ${e.lastText} ${e.where}`.toLowerCase().includes(q)));
    if (!rows.length) return `<div class="ibx-empty">${state.threads.length ? 'Nothing matches.' : 'No messages yet.<br>When someone picks “Human” in the chat, their conversation appears here.'}</div>`;
    const fromYou = (e) => (e.mine ? e.lastFrom === 'user' : e.lastFrom === 'owner');
    return rows.map((e) => `<button class="ibx-it ${e.tid === state.sel ? 'sel' : ''} ${e.unread ? 'unread' : ''} ${e.mine ? 'pin' : ''}" data-t="${esc(e.tid)}" type="button">
      <div class="ibx-av" style="background:${e.kind === 'admin' ? 'linear-gradient(160deg,#7c5cff,#3b2a8f)' : `hsl(${HUE(e.tid)} 45% 32%)`}">${esc(initial(e.who))}</div>
      <div style="min-width:0"><b>${esc(e.who)}${e.mine ? '' : `<small>#${esc(e.short)}</small>`}${e.kind === 'admin' ? '<i class="ibx-tag adm">ADMIN</i>' : ''}${e.alert ? '<i class="ibx-tag sens">SENSITIVE</i>' : ''}${e.hidden ? '<i class="ibx-tag">HIDDEN</i>' : ''}</b><span>${fromYou(e) ? 'You: ' : e.lastFrom === 'ai' ? 'AI: ' : ''}${esc(e.lastText)}</span></div>
      <div class="meta">${e.last ? esc(ago(e.last)) : ''}${e.unread ? `<i>${e.unread}</i>` : ''}</div></button>`).join('');
  }
  function threadHTML() {
    const e = state.threads.find((x) => x.tid === state.sel) || {}, t = state.thread;
    const mine = !!(t?.mine || e.mine), adminChat = (t?.kind || e.kind) === 'admin', hidden = !!(t?.hidden ?? e.hidden);
    const sub = mine ? 'Private — only you and the main admin see this' : adminChat ? 'An admin writing to you · private to the two of you'
      : `${esc(WHERE[t?.where || e.where] || t?.where || e.where || 'Chat')} · first message ${t?.created ? new Date(t.created).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : '—'}${t ? ` · ${t.msgs.filter((m) => m.from === 'user').length} from them` : ''}`;
    const hideBtn = state.owner && !adminChat ? `<button class="ibx-hide ${hidden ? 'on' : ''}" data-a="hide" type="button" title="${hidden ? 'Other admins can’t see this conversation — tap to show it to them' : 'Hide this conversation from the other admins'}">${hidden ? 'Hidden<span class="lg"> from admins</span>' : 'Hide<span class="lg"> from admins</span>'}</button>` : '';
    const askBtn = !mine && !adminChat ? `<button class="ibx-askb ${state.ask ? 'on' : ''}" data-a="ask" type="button" title="Ask AI for help with this chat — only admins see it"><svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3l1.9 4.6L18.5 9.5 13.9 11.4 12 16l-1.9-4.6L5.5 9.5l4.6-1.9z"/><path d="M19 15l.8 2 2 .8-2 .8-.8 2-.8-2-2-.8 2-.8z"/></svg>Ask AI</button>` : '';
    const head = `<div class="ibx-ch"><button class="ibx-back" data-a="back" type="button" aria-label="Back">‹</button><div class="ibx-av" style="background:${adminChat ? 'linear-gradient(160deg,#7c5cff,#3b2a8f)' : `hsl(${HUE(state.sel)} 45% 32%)`}">${esc(initial(t?.who || e.who))}</div>
      <div class="who"><b>${esc(t?.who || e.who || 'Visitor')} ${mine ? '' : `<small style="font-weight:500">#${esc(t?.short || e.short || '')}</small>`}</b><small>${sub}</small></div>
      ${askBtn}${hideBtn}<button class="ibx-x" data-a="close" type="button" aria-label="Close">×</button></div>`;
    if (!t) return `${head}<div class="ibx-pick">Loading…</div>`;
    const alertNote = (t.alert || e.alert) && state.owner ? '<div class="ibx-alert">🚨 Someone asked the AI for something confidential here. Only you can see this chat until you show it to the other admins.</div>' : '';
    let lastDay = '', html = '';
    for (const m of t.msgs) {
      const d = dayOf(m.t); if (d !== lastDay) { html += `<div class="ibx-day">${esc(d)}</div>`; lastDay = d; }
      // In your own "Main admin" chat your messages sit on the right; everywhere else the team's answers do.
      const right = mine ? m.from === 'user' : m.from === 'owner';
      const cls = m.from === 'ai' ? 'ai' : m.from === 'system' ? 'system' : right ? 'owner' : 'user';
      const by = m.from === 'owner' && !mine && m.by ? `<span class="by">${esc(m.by)}</span>` : mine && m.from === 'owner' ? '<span class="by">Main admin</span>' : '';
      const pic = m.src || m.img ? `<img class="ibx-pic" alt="Picture" loading="lazy" src="${esc(m.src || `/api/support?t=${encodeURIComponent(state.sel)}&img=${encodeURIComponent(m.img)}`)}">` : '';
      const askOne = !mine && !adminChat && m.from === 'user' ? `<button class="ibx-mask" type="button" data-a="askmsg" data-i="${m.i}" title="Send this message to Ask AI">✦ Ask AI</button>` : '';
      html += `<div class="ibx-m ${cls}">${by}${pic}${esc(m.text)}<small>${askOne}${clock(m.t)}</small></div>`;
    }
    if (!t.msgs.length) html = `<div class="ibx-pick">${mine ? 'Write to the main admin — they see it here and on Telegram.' : 'No messages yet.'}</div>`;
    const note = mine ? 'Goes to the main admin (here and on their Telegram).' : adminChat ? 'Goes to this admin’s inbox and is copied to your Telegram.' : 'Goes to their chat on Nexus and is copied to Telegram.';
    return `${head}${alertNote}<div class="ibx-msgs" id="ibx-msgs">${html}</div>
      ${state.err ? `<div class="ibx-err">${esc(state.err)}</div>` : ''}
      ${state.ask && !mine && !adminChat ? askHTML(t) : ''}
      ${state.pending.length || state.shrinking ? `<div class="ibx-tray">${state.pending.map((src, k) => `<div><img src="${esc(src)}" alt="Picture to send"><button type="button" data-rm="${k}" aria-label="Remove picture" title="Remove">✕</button></div>`).join('')}${state.shrinking ? '<div class="busy">Adding…</div>' : ''}</div>` : ''}
      <div class="ibx-send"><button class="ibx-att" data-a="attach" type="button" title="Add pictures (or paste / drop them)" aria-label="Add pictures"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21.4 11.1l-8.5 8.5a5.5 5.5 0 0 1-7.8-7.8l8.5-8.5a3.7 3.7 0 0 1 5.2 5.2l-8.5 8.5a1.8 1.8 0 0 1-2.6-2.6l7.8-7.8"/></svg></button><input type="file" id="ibx-file" accept="image/*" multiple hidden>
        <textarea id="ibx-txt" rows="1" maxlength="1500" placeholder="${mine ? 'Message the main admin…' : `Reply to ${esc(t.who || 'this visitor')}…`}"></textarea><button data-a="send" type="button" ${state.sending || state.shrinking ? 'disabled' : ''}>${state.sending ? 'Sending…' : 'Send'}</button></div>
      <div class="ibx-note">${note} Enter sends · Shift+Enter for a new line · paste or drop pictures.</div>`;
  }
  // Ask AI: a private helper panel (admins only) — its answers can be put in the reply box or copied.
  function askHTML(t) {
    const notes = t.notes || [];
    const log = notes.length ? notes.map((n, k) => `<div class="q">${esc(n.q)}</div><div class="a">${esc(n.a)}<small>${esc(n.by || 'Admin')} asked · ${clock(n.t)}</small><div class="acts"><button class="pri" type="button" data-use="${k}">Use as reply</button><button type="button" data-copy="${k}">Copy</button></div></div>`).join('')
      : '<div class="empty">Ask anything about this chat — e.g. “What is the customer asking?”, “Draft a friendly reply”, “How do I explain the Capital.com API key?”. Only admins see this; nothing is sent to the customer.</div>';
    return `<div class="ibx-ask"><div class="top"><span>✦ Ask AI</span><small>Private to admins</small></div>
      <div class="log" id="ibx-asklog">${log}${state.asking ? '<div class="a">Thinking…</div>' : ''}${state.askErr ? `<div class="empty" style="color:#ff9f97">${esc(state.askErr)}</div>` : ''}</div>
      <div class="row"><textarea id="ibx-askq" rows="1" maxlength="1500" placeholder="Ask AI about this chat…"></textarea><button class="ghost" type="button" data-a="latest" ${state.asking || !lastCustomer(t) ? 'disabled' : ''} title="Send the customer's latest message to the AI">Latest message</button><button class="ghost" type="button" data-a="draft" ${state.asking ? 'disabled' : ''}>Draft a reply</button><button type="button" data-a="askgo" ${state.asking ? 'disabled' : ''}>Ask</button></div></div>`;
  }
  // The customer's newest message(s): everything they sent since the team last answered.
  function lastCustomer(t) {
    const out = [];
    for (const m of [...(t?.msgs || [])].reverse()) { if (m.from === 'owner') break; if (m.from === 'user') out.unshift(m); }
    return out.length ? out : null;
  }
  const quote = (ms) => ms.map((m) => `“${m.text || ''}${m.img || m.src ? `${m.text ? ' ' : ''}[picture]` : ''}”`).join('\n');
  function askAbout(ms) { if (ms?.length) { state.ask = true; ask(`The customer's latest message${ms.length > 1 ? 's' : ''}:\n${quote(ms)}\n\nWhat do they need, and what should I reply? Give me a reply ready to send.`); } }
  async function ask(q) {
    if (!state.sel || state.asking) return;
    const tid = state.sel; state.asking = true; state.askErr = ''; draw();
    try {
      const j = await req('', { t: tid, action: 'ask', q });
      if (state.sel === tid && state.thread) state.thread.notes = j.notes;
      const box = root?.querySelector('#ibx-askq'); if (box && q) box.value = '';
    } catch (e) { state.askErr = e.message; }
    state.asking = false; draw();
    const lg = root?.querySelector('#ibx-asklog'); if (lg) lg.scrollTop = lg.scrollHeight;
  }
  function drawList() {
    const l = root?.querySelector('.ibx-list'); if (!l) return draw();
    const top = l.scrollTop; l.innerHTML = listHTML(); l.scrollTop = top;
    const hd = root.querySelector('.ibx-hd small'); if (hd) hd.textContent = state.unread ? `${state.unread} unread` : 'All read';
    const f = root.querySelectorAll('.ibx-tools [data-f]'); if (f[0]) f[0].textContent = `All (${state.threads.length})`; if (f[1]) f[1].textContent = `Unread (${state.threads.filter((e) => e.unread).length})`;
  }
  function draw(scroll = false) {
    if (!root) return;
    const txt = root.querySelector('#ibx-txt'), keep = txt ? { v: txt.value, s: txt.selectionStart, f: document.activeElement === txt } : null;
    const aq = root.querySelector('#ibx-askq'), keepQ = aq ? { v: aq.value, f: document.activeElement === aq } : null;
    const al = root.querySelector('#ibx-asklog'), alAt = al ? al.scrollHeight - al.scrollTop - al.clientHeight < 40 : true;
    const box = root.querySelector('#ibx-msgs'), atBottom = !box || box.scrollHeight - box.scrollTop - box.clientHeight < 60;
    const listScroll = root.querySelector('.ibx-list')?.scrollTop || 0;
    root.innerHTML = `<div class="ibx-win ${state.sel ? 'open' : ''}">
      <aside class="ibx-side"><div class="ibx-hd"><h3>Inbox</h3><small>${state.unread ? `${state.unread} unread` : 'All read'}</small><button class="ibx-x" data-a="close" type="button" aria-label="Close">×</button></div>
        <input class="ibx-find" id="ibx-find" placeholder="Search name, #id or message" value="${esc(state.q)}" autocomplete="off">
        <div class="ibx-tools"><button data-f="all" class="${state.filter === 'all' ? 'on' : ''}" type="button">All (${state.threads.length})</button><button data-f="unread" class="${state.filter === 'unread' ? 'on' : ''}" type="button">Unread (${state.threads.filter((e) => e.unread).length})</button>${'Notification' in window && Notification.permission === 'default' ? '<button data-a="notify" type="button">Alerts</button>' : ''}</div>
        <div class="ibx-list">${listHTML()}</div></aside>
      <section class="ibx-main">${state.sel ? threadHTML() : `<div class="ibx-pick">${state.err ? esc(state.err) : 'Pick a conversation to read and reply.'}</div>`}</section></div>`;
    const l = root.querySelector('.ibx-list'); if (l) l.scrollTop = listScroll;
    const t2 = root.querySelector('#ibx-txt');
    if (t2 && keep) { t2.value = keep.v; if (keep.f) { t2.focus(); t2.setSelectionRange(keep.s, keep.s); } autosize(t2); }
    const q2 = root.querySelector('#ibx-askq'); if (q2 && keepQ) { q2.value = keepQ.v; if (keepQ.f) q2.focus(); }
    const al2 = root.querySelector('#ibx-asklog'); if (al2 && alAt) al2.scrollTop = al2.scrollHeight;
    const b2 = root.querySelector('#ibx-msgs'); if (b2 && (scroll || atBottom)) b2.scrollTop = b2.scrollHeight;
    const f = root.querySelector('#ibx-find'); if (f && document.activeElement?.id !== 'ibx-find' && state.focusFind) { f.focus(); f.setSelectionRange(f.value.length, f.value.length); state.focusFind = false; }
  }
  const autosize = (t) => { t.style.height = 'auto'; t.style.height = `${Math.min(160, t.scrollHeight)}px`; };
  // Send: each waiting picture as its own message, the text on the last one (or just the text).
  async function send() {
    const t = root?.querySelector('#ibx-txt'); if (!t || !state.sel || state.sending || state.shrinking) return;
    const text = t.value.trim(), pics = state.pending.slice(); if (!text && !pics.length) return;
    const tid = state.sel; state.sending = true; draw();
    try {
      let j = null, tg = true;
      if (!pics.length) j = await req('', { t: tid, text });
      for (let k = 0; k < pics.length; k++) { j = await req('', { t: tid, text: k === pics.length - 1 ? text : '', img: pics[k] }); state.pending.shift(); tg = tg && j.telegram; }
      const t2 = root?.querySelector('#ibx-txt'); if (t2) t2.value = '';
      if (state.sel === tid) state.thread = j.thread;
      state.err = (pics.length ? tg : j.telegram) ? '' : 'Sent — Telegram could not be reached for the copy.';
      state.sending = false; refresh(); draw(true);
    } catch (e) { state.sending = false; state.err = e.message; draw(); }
  }
  async function addPics(files) {
    files = [...files].filter((f) => /^image\//.test(f.type)); if (!files.length || !state.sel) return;
    const room = MAX_PICS - state.pending.length - state.shrinking;
    if (room <= 0) { state.err = `Up to ${MAX_PICS} pictures per message.`; return draw(); }
    state.err = files.length > room ? `Up to ${MAX_PICS} pictures per message — added the first ${room}.` : '';
    const { shrinkImage } = await import('./img-shrink.js');
    for (const f of files.slice(0, room)) {
      state.shrinking++; draw();
      try { state.pending.push(await shrinkImage(f)); } catch (x) { state.err = x.message; }
      state.shrinking--; draw();
    }
    root?.querySelector('#ibx-txt')?.focus();
  }
  async function hide() {
    const on = !(state.thread?.hidden);
    try { await req('', { t: state.sel, action: 'hide', hidden: on }); if (state.thread) state.thread.hidden = on; const e = state.threads.find((x) => x.tid === state.sel); if (e) e.hidden = on; draw(); }
    catch (e) { state.err = e.message; draw(); }
  }
  function onClick(e) {
    if (e.target === root) return close();
    const it = e.target.closest('[data-t]'); if (it) return select(it.dataset.t);
    const f = e.target.closest('[data-f]'); if (f) { state.filter = f.dataset.f; return draw(); }
    const a = e.target.closest('[data-a]')?.dataset.a;
    if (a === 'close') close();
    if (a === 'back') { state.sel = null; state.thread = null; clearInterval(threadT); draw(); }
    if (a === 'send') send();
    if (a === 'hide') hide();
    if (a === 'ask') { state.ask = !state.ask; draw(); if (state.ask) { root.querySelector('#ibx-askq')?.focus(); const lg = root.querySelector('#ibx-asklog'); if (lg) lg.scrollTop = lg.scrollHeight; } }
    if (a === 'askgo') { const q = root.querySelector('#ibx-askq')?.value.trim(); if (q) ask(q); }
    if (a === 'latest') askAbout(lastCustomer(state.thread));
    if (a === 'askmsg') { const m = state.thread?.msgs?.find((x) => String(x.i) === e.target.closest('[data-i]')?.dataset.i); if (m) askAbout([m]); }
    if (a === 'draft') ask('Draft a reply to the customer\'s latest message, ready to send.');
    const use = e.target.closest('[data-use]'), cp = e.target.closest('[data-copy]');
    if (use || cp) {
      const n = state.thread?.notes?.[+(use || cp).dataset[use ? 'use' : 'copy']]; if (!n) return;
      if (use) { const tx = root.querySelector('#ibx-txt'); if (tx) { tx.value = n.a; autosize(tx); tx.focus(); } }
      else navigator.clipboard?.writeText(n.a).then(() => { cp.textContent = 'Copied ✓'; setTimeout(() => { if (cp.isConnected) cp.textContent = 'Copy'; }, 1500); }).catch(() => {});
      return;
    }
    if (a === 'attach') root.querySelector('#ibx-file')?.click();
    const rm = e.target.closest('[data-rm]'); if (rm) { state.pending.splice(+rm.dataset.rm, 1); draw(); return; }
    const pic = e.target.closest('.ibx-pic, .ibx-tray img'); if (pic) import('./img-shrink.js').then((m) => m.viewImage(pic.src));
    if (a === 'notify') Notification.requestPermission().then(() => draw());
  }
  function onChange(e) {
    if (e.target.id !== 'ibx-file') return;
    const fs = [...(e.target.files || [])]; e.target.value = ''; addPics(fs);
  }
  const picsIn = (dt) => { const f = [...(dt?.files || [])].filter((x) => /^image\//.test(x.type)); return f.length ? f : [...(dt?.items || [])].filter((it) => it.kind === 'file' && /^image\//.test(it.type)).map((it) => it.getAsFile()).filter(Boolean); };
  const isFiles = (e) => [...(e.dataTransfer?.types || [])].includes('Files');
  let dragN = 0;
  function onPaste(e) { if (!state.sel) return; const fs = picsIn(e.clipboardData); if (fs.length) { e.preventDefault(); addPics(fs); } }
  function onDragEnter(e) { if (!isFiles(e) || !state.sel) return; e.preventDefault(); dragN++; root.querySelector('.ibx-main')?.classList.add('drop'); }
  function onDragOver(e) { if (isFiles(e)) e.preventDefault(); }
  function onDragLeave() { if (--dragN <= 0) { dragN = 0; root?.querySelector('.ibx-main')?.classList.remove('drop'); } }
  function onDrop(e) { if (!isFiles(e)) return; e.preventDefault(); dragN = 0; root.querySelector('.ibx-main')?.classList.remove('drop'); addPics(picsIn(e.dataTransfer)); }
  function onInput(e) { if (e.target.id === 'ibx-find') { state.q = e.target.value; state.focusFind = true; draw(); } if (e.target.id === 'ibx-txt' || e.target.id === 'ibx-askq') autosize(e.target); }
  function onKey(e) {
    if (e.target.id === 'ibx-askq' && e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); const q = e.target.value.trim(); if (q) ask(q); return; }
    if (e.key === 'Escape') close(); if (e.target.id === 'ibx-txt' && e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); send(); } }

  refresh(); pollT = setInterval(() => { if (!document.hidden || !state.open) refresh(); }, 15000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) refresh(); });
  return {
    open, close, refresh,
    onUnread(f) { listeners.add(f); f(state.unread); return () => listeners.delete(f); },
    get unread() { return state.unread; },
    get threads() { return state.threads; },
    stop() { clearInterval(pollT); clearInterval(threadT); },
  };
}
