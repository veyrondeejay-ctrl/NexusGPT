// Support chat on every Nexus page: a round button opens a small chat. Choose AI (instant answers) or Human (goes to
// the Nexus team on Telegram; their replies appear here). The conversation is private to this browser.
// Pictures: add up to 4 with the clip button, by pasting or by dropping them on the chat — they wait above the message
// box (remove any with ✕) and go with the message when you press send. Photos from the team show here too.
const LS_T = 'nexus.support.t', LS_MODE = 'nexus.support.mode', LS_MSGS = 'nexus.support.msgs', LS_SEEN = 'nexus.support.seen';
const get = (k, d) => { try { return localStorage.getItem(k) ?? d; } catch { return d; } };
const set = (k, v) => { try { localStorage.setItem(k, v); } catch { /* */ } };
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const newId = () => { const a = new Uint8Array(16); crypto.getRandomValues(a); return [...a].map((b) => (b % 36).toString(36)).join('') + Date.now().toString(36); };
const page = location.pathname.includes('/deriv/') ? 'Binary' : location.pathname.includes('/capital/') ? 'CFDs' : location.pathname.includes('/crypto/') ? 'Crypto' : 'Home';
const home = page === 'Home';

const CSS = `
.nx-chat-b{position:fixed;right:16px;bottom:calc(16px + env(safe-area-inset-bottom));z-index:100000;width:58px;height:58px;border-radius:50%;border:0;padding:0;cursor:pointer;color:#fff;
  background:url(/assets/ui/chat-base.webp) center/100% 100% no-repeat;filter:drop-shadow(0 10px 18px rgba(0,0,0,.7));transition:transform .25s cubic-bezier(.2,.8,.2,1)}
.nx-chat-b .tdot{position:absolute;border-radius:50%;background:#f5f7f8;animation:nxType 1.35s ease-in-out infinite}
.nx-chat-b .tdot:nth-child(1){left:39.28%;top:47.12%;width:4.94%;height:4.91%;animation-delay:0.00s}
.nx-chat-b .tdot:nth-child(2){left:47.59%;top:47.12%;width:4.82%;height:5.03%;animation-delay:0.18s}
.nx-chat-b .tdot:nth-child(3){left:55.78%;top:47.12%;width:4.94%;height:4.91%;animation-delay:0.36s}
@keyframes nxType{0%,60%,100%{transform:translateY(0);opacity:.45}25%{transform:translateY(-55%);opacity:1}}
@media (prefers-reduced-motion:reduce){.nx-chat-b .tdot{animation:none;opacity:1}}
.nx-chat-b:hover{transform:scale(1.06)}
.nx-chat-b i{position:absolute;top:-2px;right:-2px;min-width:18px;height:18px;padding:0 5px;border-radius:9px;background:#30d5c8;color:#041210;font:700 11px/18px Inter,sans-serif;font-style:normal;display:none}
.nx-chat-b.unread i{display:block}
.nx-chat{position:fixed;right:18px;bottom:calc(84px + env(safe-area-inset-bottom));z-index:100001;width:min(380px,calc(100vw - 24px));height:min(560px,calc(100vh - 120px));display:flex;flex-direction:column;border-radius:22px;overflow:hidden;
  background:#0f1013;border:1px solid rgba(255,255,255,.12);box-shadow:0 30px 80px -20px #000;font:14px/1.45 Inter,system-ui,sans-serif;color:#f5f5f7;transform-origin:100% 100%;animation:nxChatIn .35s cubic-bezier(.2,.8,.2,1)}
@keyframes nxChatIn{from{opacity:0;transform:translateY(12px) scale(.96)}}
.nx-chat .hd{display:flex;align-items:center;gap:10px;padding:14px 14px 10px;border-bottom:1px solid rgba(255,255,255,.08)}
.nx-chat .hd img{width:30px;height:30px;border-radius:50%}.nx-chat .hd b{flex:1;font-weight:600}.nx-chat .hd small{display:block;font-size:11.5px;color:#8e8e93;font-weight:400}
.nx-chat .hd button.x{width:30px;height:30px;border-radius:50%;border:0;background:rgba(255,255,255,.07);color:#fff;cursor:pointer;font-size:16px}
.nx-chat .mode{display:grid;grid-template-columns:1fr 1fr;margin:10px 14px 0;padding:3px;border-radius:999px;background:rgba(255,255,255,.06)}
.nx-chat .mode button{height:32px;border:0;border-radius:999px;background:none;color:#a1a1a6;font:600 13px Inter,sans-serif;cursor:pointer}
.nx-chat .mode button.on{background:#f5f5f7;color:#000}
.nx-chat .hint{margin:8px 14px 0;font-size:12px;color:#8e8e93}
.nx-chat .log{flex:1;overflow-y:auto;padding:12px 14px;display:flex;flex-direction:column;gap:8px;overscroll-behavior:contain}
.nx-chat .m{max-width:86%;padding:9px 12px;border-radius:16px;white-space:pre-wrap;word-wrap:break-word}
.nx-chat .m.user{align-self:flex-end;background:#f5f5f7;color:#000;border-bottom-right-radius:5px}
.nx-chat .m.ai,.nx-chat .m.owner{align-self:flex-start;background:rgba(255,255,255,.08);border-bottom-left-radius:5px}
.nx-chat .m.owner{background:rgba(48,213,200,.14);border:1px solid rgba(48,213,200,.3)}
.nx-chat .m small{display:block;font-size:10.5px;opacity:.6;margin-bottom:2px}
.nx-chat .m.system{align-self:center;max-width:94%;background:none;color:#8e8e93;font-size:12px;text-align:center;padding:2px 8px}
.nx-chat .m.typing{color:#8e8e93}
.nx-chat .qs{display:flex;gap:6px;overflow-x:auto;padding:8px 12px 0;scrollbar-width:none;-webkit-overflow-scrolling:touch}.nx-chat .qs::-webkit-scrollbar{display:none}
.nx-chat .qs button{flex:none;padding:6px 11px;border-radius:999px;border:1px solid rgba(255,255,255,.16);background:rgba(255,255,255,.05);color:#e5e5ea;font:500 12.5px/1.2 Inter,sans-serif;cursor:pointer;white-space:nowrap}
.nx-chat .qs button:hover{border-color:rgba(48,213,200,.55);color:#fff}
.nx-chat form{display:flex;gap:8px;padding:10px 12px calc(12px + env(safe-area-inset-bottom));border-top:1px solid rgba(255,255,255,.08)}
.nx-chat textarea{flex:1;resize:none;height:42px;max-height:120px;padding:10px 12px;border-radius:14px;border:1px solid rgba(255,255,255,.14);background:#07080a;color:#fff;font:14px/1.4 Inter,sans-serif;outline:none}
.nx-chat textarea:focus{border-color:rgba(255,255,255,.4)}
.nx-chat form button{width:42px;height:42px;border-radius:50%;border:0;background:#f5f5f7;color:#000;cursor:pointer;display:grid;place-items:center}.nx-chat form button svg{width:18px;height:18px}
.nx-chat form button:disabled{opacity:.5}
.nx-chat form .att{background:rgba(255,255,255,.08);color:#e5e5ea}.nx-chat form .att:hover{background:rgba(255,255,255,.14)}
.nx-chat .m .pic{display:block;max-width:100%;max-height:260px;border-radius:10px;margin:2px 0;cursor:zoom-in;background:rgba(255,255,255,.06);min-width:80px;min-height:60px;object-fit:cover}
.nx-chat .m.user .pic{margin:0}
.nx-chat .tray{display:flex;gap:8px;padding:10px 12px 0;overflow-x:auto}
.nx-chat .tray div{position:relative;flex:none;width:64px;height:64px;border-radius:12px;overflow:hidden;border:1px solid rgba(255,255,255,.16);background:#07080a}
.nx-chat .tray img{width:100%;height:100%;object-fit:cover;display:block}
.nx-chat .tray button{position:absolute;top:3px;right:3px;width:20px;height:20px;border-radius:50%;border:0;background:rgba(0,0,0,.72);color:#fff;font:600 12px/20px Inter,sans-serif;cursor:pointer;padding:0}
.nx-chat .tray .busy{display:grid;place-items:center;color:#8e8e93;font-size:11px}
.nx-chat.drop::after{content:'Drop pictures to add them';position:absolute;inset:8px;border-radius:18px;border:2px dashed rgba(48,213,200,.7);background:rgba(8,10,12,.82);display:grid;place-items:center;font:600 15px Inter,sans-serif;color:#e5fffb;pointer-events:none;z-index:3}
@media (min-width:901px){.toast-wrap,.toasts{bottom:88px!important}}
@media (max-width:760px){
  .nx-chat{right:0;left:0;bottom:0;width:100%;height:min(88vh,640px);border-radius:22px 22px 0 0;transform-origin:50% 100%}
  ${home ? '.nx-chat-b{right:16px;bottom:calc(16px + env(safe-area-inset-bottom));width:52px;height:52px}' : '.nx-chat-b{right:12px;bottom:calc(92px + env(safe-area-inset-bottom));width:48px;height:48px}'}
}
@media (prefers-reduced-motion:reduce){.nx-chat{animation:none}}
`;
const QUICK = [
  ['Real account PIN', 'Hello, I would like a real account PIN for the free trial.'],
  ['Suggestions', 'Hello, I have improvement suggestions.'],
  ['Connect my broker', 'Hello, I need help connecting my broker account.'],
  ['PIN not working', 'Hello, my PIN is not working.'],
  ['Report a problem', 'Hello, I would like to report a problem.'],
  ['Plans & pricing', 'Hello, I have a question about plans and pricing.'],
];
const CLIP = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21.4 11.1l-8.5 8.5a5.5 5.5 0 0 1-7.8-7.8l8.5-8.5a3.7 3.7 0 0 1 5.2 5.2l-8.5 8.5a1.8 1.8 0 0 1-2.6-2.6l7.8-7.8"/></svg>';
const SEND = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12h14M13 6l6 6-6 6"/></svg>';

let tid = get(LS_T, ''); if (!/^[a-z0-9]{20,40}$/i.test(tid)) { tid = newId(); set(LS_T, tid); }
let mode = get(LS_MODE, 'ai') === 'human' ? 'human' : 'ai';
let msgs = (() => { try { return JSON.parse(get(LS_MSGS, '[]')) || []; } catch { return []; } })();
let open = false, busy = false, pollT = null;
let pending = [], shrinking = 0; const MAX_PICS = 4; // pictures waiting to go with the next message
const save = () => set(LS_MSGS, JSON.stringify(msgs.slice(-120)));
const nextI = () => (msgs.length ? Math.max(...msgs.map((m) => m.i ?? -1)) + 1 : 0);

function mount() {
  if (document.querySelector('.nx-chat-b')) return;
  const st = document.createElement('style'); st.textContent = CSS; document.head.appendChild(st);
  const b = document.createElement('button'); b.className = 'nx-chat-b'; b.type = 'button'; b.setAttribute('aria-label', 'Support chat'); b.innerHTML = '<span class="tdot"></span><span class="tdot"></span><span class="tdot"></span><i>1</i>';
  b.onclick = () => (open ? close() : show());
  document.body.appendChild(b);
  if (home) { const s = document.createElement('style'); s.textContent = '.snd{right:84px!important}@media (max-width:760px){.snd{right:78px!important}}'; document.head.appendChild(s); }
  checkUnread(); setInterval(() => { if (!open && mode === 'human' && msgs.length) poll(true); }, 30000);
}
function checkUnread() { const seen = Number(get(LS_SEEN, '0')); document.querySelector('.nx-chat-b')?.classList.toggle('unread', msgs.some((m) => m.from === 'owner' && m.i >= seen)); }

// "Talk to us" buttons open the chat straight in Human mode (also when clicked before this file had loaded).
window.nexusChat = (m = 'human') => { mount(); if (m !== mode) { mode = m; set(LS_MODE, mode); } if (open) close(); show(); };
if (window.__nxChatWant) { window.__nxChatWant = 0; setTimeout(() => window.nexusChat(), 50); }
function show() {
  open = true; set(LS_SEEN, String(nextI())); checkUnread();
  const p = document.createElement('div'); p.className = 'nx-chat'; p.setAttribute('role', 'dialog'); p.setAttribute('aria-label', 'Nexus support');
  const logo = document.querySelector('.mark img, .ng-logo img, img[src*="scanner-on"]')?.getAttribute('src') || '/assets/scanner-on.webp';
  p.innerHTML = `<div class="hd"><img src="${esc(logo)}" alt=""><b>Nexus Support<small>${mode === 'ai' ? 'AI assistant · answers straight away' : 'The Nexus team · replies here'}</small></b><button class="x" type="button" aria-label="Close">✕</button></div>
    <div class="mode" role="tablist"><button type="button" data-m="ai" class="${mode === 'ai' ? 'on' : ''}">AI</button><button type="button" data-m="human" class="${mode === 'human' ? 'on' : ''}">Human</button></div>
    <p class="hint">${mode === 'ai' ? 'Ask anything about using Nexus.' : 'Your message goes to the Nexus team. You can close this and come back for the reply.'}</p>
    <div class="log" aria-live="polite"></div>
    <div class="qs" aria-label="Quick messages">${QUICK.map(([l], i) => `<button type="button" data-q="${i}">${esc(l)}</button>`).join('')}</div>
    <div class="tray" hidden></div><form><button type="button" class="att" aria-label="Send a picture" title="Send a picture">${CLIP}</button><input type="file" accept="image/*" multiple hidden><textarea id="nx-chat-in" rows="1" placeholder="Type a message…" maxlength="1500"></textarea><button type="submit" aria-label="Send">${SEND}</button></form>`;
  document.body.appendChild(p);
  p.querySelector('.x').onclick = close;
  p.querySelectorAll('[data-m]').forEach((x) => { x.onclick = () => { mode = x.dataset.m; set(LS_MODE, mode); close(); show(); }; });
  const ta = p.querySelector('textarea');
  p.querySelectorAll('[data-q]').forEach((x) => { x.onclick = () => { ta.value = QUICK[+x.dataset.q][1]; ta.dispatchEvent(new Event('input')); ta.focus(); ta.setSelectionRange(ta.value.length, ta.value.length); }; });
  ta.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); p.querySelector('form').requestSubmit(); } });
  ta.addEventListener('input', () => { ta.style.height = '42px'; ta.style.height = `${Math.min(120, ta.scrollHeight)}px`; });
  p.querySelector('form').onsubmit = (e) => { e.preventDefault(); sendAll(ta.value); };
  const fi = p.querySelector('input[type=file]');
  p.querySelector('.att').onclick = () => fi.click();
  fi.onchange = () => { const fs = [...(fi.files || [])]; fi.value = ''; addPics(fs); };
  p.addEventListener('paste', (e) => { const fs = [...(e.clipboardData?.files || [])].filter((f) => /^image\//.test(f.type)); const items = [...(e.clipboardData?.items || [])].filter((it) => it.kind === 'file' && /^image\//.test(it.type)).map((it) => it.getAsFile()).filter(Boolean); const all = fs.length ? fs : items; if (all.length) { e.preventDefault(); addPics(all); } });
  let dragN = 0;
  p.addEventListener('dragenter', (e) => { if ([...(e.dataTransfer?.types || [])].includes('Files')) { e.preventDefault(); dragN++; p.classList.add('drop'); } });
  p.addEventListener('dragover', (e) => { if ([...(e.dataTransfer?.types || [])].includes('Files')) e.preventDefault(); });
  p.addEventListener('dragleave', () => { if (--dragN <= 0) { dragN = 0; p.classList.remove('drop'); } });
  p.addEventListener('drop', (e) => { dragN = 0; p.classList.remove('drop'); const fs = [...(e.dataTransfer?.files || [])].filter((f) => /^image\//.test(f.type)); if (fs.length || e.dataTransfer?.files?.length) e.preventDefault(); if (fs.length) addPics(fs); });
  p.querySelector('.tray').addEventListener('click', (e) => { const x = e.target.closest('[data-rm]'); if (x) { pending.splice(+x.dataset.rm, 1); drawTray(); } else { const im = e.target.closest('img'); if (im) import('./img-shrink.js').then((m) => m.viewImage(im.src)); } });
  drawTray();
  p.querySelector('.log').addEventListener('click', async (e) => { const im = e.target.closest('.pic'); if (im) (await import('./img-shrink.js')).viewImage(im.src); });
  draw(); setTimeout(() => ta.focus(), 50);
  poll(); pollT = setInterval(poll, 5000);
}
function note(text) { msgs.push({ i: -1, from: 'system', text }); draw(); msgs = msgs.filter((m) => m.i !== -1); }
async function addPics(files) {
  files = files.filter((f) => /^image\//.test(f.type));
  const room = MAX_PICS - pending.length - shrinking; if (!files.length) return;
  if (room <= 0) return note(`Up to ${MAX_PICS} pictures per message.`);
  if (files.length > room) note(`Up to ${MAX_PICS} pictures per message — added the first ${room}.`);
  const { shrinkImage } = await import('./img-shrink.js');
  for (const f of files.slice(0, room)) {
    shrinking++; drawTray();
    try { pending.push(await shrinkImage(f)); } catch (e) { note(e.message); }
    shrinking--; drawTray();
  }
  document.querySelector('#nx-chat-in')?.focus();
}
function drawTray() {
  const tr = document.querySelector('.nx-chat .tray'); if (!tr) return;
  tr.hidden = !pending.length && !shrinking;
  tr.innerHTML = pending.map((src, k) => `<div><img src="${esc(src)}" alt="Picture to send"><button type="button" data-rm="${k}" aria-label="Remove picture" title="Remove">✕</button></div>`).join('') + (shrinking ? '<div class="busy">Adding…</div>' : '');
  const btn = document.querySelector('.nx-chat form button[type=submit]'); if (btn) btn.disabled = busy || shrinking > 0;
}
// Send: the pictures (each its own message) with the text on the last one — or just the text.
async function sendAll(text) {
  if (busy || shrinking) return;
  const pics = pending.slice(); text = String(text || '').trim();
  if (!pics.length) return send(text);
  pending = []; drawTray();
  for (let k = 0; k < pics.length; k++) await send(k === pics.length - 1 ? text : '', pics[k]);
}
function close() { open = false; clearInterval(pollT); document.querySelector('.nx-chat')?.remove(); set(LS_SEEN, String(nextI())); checkUnread(); }
function draw(typing) {
  const log = document.querySelector('.nx-chat .log'); if (!log) return;
  const who = { ai: 'Nexus AI', owner: 'Nexus team' };
  log.innerHTML = (msgs.length ? '' : `<div class="m ai"><small>Nexus AI</small>Hi! How can we help? Ask about PINs, connecting your broker, limits or the simulation.</div>`)
    + msgs.map((m) => `<div class="m ${esc(m.from)}">${who[m.from] ? `<small>${who[m.from]}</small>` : ''}${m.src || m.img ? `<img class="pic" alt="Picture" loading="lazy" src="${esc(m.src || `/api/support?t=${tid}&img=${encodeURIComponent(m.img)}`)}">` : ''}${esc(m.text)}</div>`).join('')
    + (typing ? '<div class="m ai typing">Typing…</div>' : '');
  log.scrollTop = log.scrollHeight;
}
function merge(list) { let added = false; for (const m of list || []) if (!msgs.some((x) => x.i === m.i)) { msgs.push(m); added = true; } msgs.sort((a, b) => a.i - b.i); if (added) { save(); if (open) { draw(); set(LS_SEEN, String(nextI())); } checkUnread(); } }
async function poll(quiet) {
  try { const r = await fetch(`/api/support?t=${tid}&after=${nextI()}`, { credentials: 'same-origin', cache: 'no-store' }); if (r.ok) merge((await r.json()).msgs); } catch { /* offline */ }
}
async function send(text, img = null) {
  text = String(text || '').trim(); if ((!text && !img) || busy) return;
  if (img && mode !== 'human') { mode = 'human'; set(LS_MODE, mode); close(); show(); } // pictures go to the team
  busy = true; const ta = document.querySelector('#nx-chat-in'), btn = document.querySelector('.nx-chat form button[type=submit]');
  if (ta) { ta.value = ''; ta.style.height = '42px'; } if (btn) btn.disabled = true;
  const temp = { i: 1e9, from: 'user', text, ...(img ? { src: img } : {}) }; msgs.push(temp); draw(mode === 'ai');
  try {
    const r = await fetch('/api/support', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json', 'X-Nexus': '1' }, body: JSON.stringify({ t: tid, mode, text, where: page, ...(img ? { img } : {}) }) });
    const j = await r.json().catch(() => ({}));
    msgs = msgs.filter((m) => m !== temp);
    if (!r.ok) { msgs.push({ i: -1, from: 'system', text: j.error || 'Could not send — check your connection and try again.' }); draw(); msgs = msgs.filter((m) => m.i !== -1); }
    else merge(j.msgs);
  } catch { msgs = msgs.filter((m) => m !== temp); msgs.push({ i: -1, from: 'system', text: 'Could not send — check your connection and try again.' }); draw(); msgs = msgs.filter((m) => m.i !== -1); }
  busy = false; if (btn) btn.disabled = false; draw(); document.querySelector('#nx-chat-in')?.focus();
}

if (document.body) mount(); else addEventListener('DOMContentLoaded', mount, { once: true });
