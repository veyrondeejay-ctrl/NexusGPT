// Home page motion: the 3D space (planet canvas + scroll journey), the preloader, the trader stage (segmented tabs,
// arrows, swipe, auto-turn), pointer light, the trailing cursor ring, the live card art and scroll reveals.
import { mountGlobe } from './globe.js';
import { mountTicker } from './ticker.js';

const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
const $ = (s) => document.querySelector(s);

// ---- 3D space. The planet's crest sits just under the headline; scrolling sinks the camera toward the horizon.
const phone = () => innerWidth < 760;
const globe = mountGlobe($('#space'), {
  intro: true, aurora: true, color: 0, hold: !!document.getElementById('pre'), interactive: true,
  layout: (w, h) => phone()
    ? { top: h * 0.5, r: Math.max(w * 0.9, 340), fadeFrom: h * 0.8 }
    : { top: h * 0.47, r: Math.max(w * 0.62, h * 1.1), fadeFrom: h * 0.78 },
});
window.nexusSpace = globe;
const hdr = document.querySelector('header');
const ridden = [...document.querySelectorAll('[data-rv]')];
let sTick = false;
// Scroll-linked motion, written once per frame and only when a value changes. Positions come from a cache of each
// section's layout position (not its on-screen box, which the animation itself moves — reading that would make the
// motion chase itself and judder), refreshed on resize and once images have loaded.
const heroEls = [...document.querySelectorAll('.hero, .stage-wrap')], stageEl = document.getElementById('stage');
const tops = new Map();
const docTop = (el) => { let y = 0; for (let n = el; n; n = n.offsetParent) y += n.offsetTop; return y; };
const measure = () => { for (const el of ridden) tops.set(el, { t: docTop(el), h: el.offsetHeight }); };
let lastS = '', smallOn = null;
// The screen height the motion is measured against. On phones the address bar sliding in and out changes the height
// by ~60 px while you scroll; following that would make every section jump, so only a real change (rotation, a
// resized window) counts.
let vhW = innerWidth, vhH = innerHeight;
const stableVH = () => { if (innerWidth !== vhW || Math.abs(innerHeight - vhH) > 160) { vhW = innerWidth; vhH = innerHeight; } return vhH; };
const onScroll = () => {
  if (sTick) return; sTick = true;
  requestAnimationFrame(() => {
    sTick = false;
    const sy = scrollY, vh = stableVH();
    const k = Math.min(1, sy / (vh * 1.2)), sv = reduce ? '0' : k.toFixed(3);
    if (sv !== lastS) { lastS = sv; for (const el of heroEls) el.style.setProperty('--s', sv); globe.set({ lift: k }); stageEl?.classList.toggle('away', k > 0.6); stageEl?.classList.toggle('far', k > 0.85); }
    const small = sy > 8; if (small !== smallOn) { smallOn = small; hdr?.classList.toggle('small', small); }
    // Every section rides the scroll: lift, shrink and tilt back near the top; sink and tilt away near the bottom.
    for (const el of ridden) {
      if (!el.classList.contains('set')) continue;
      const m = tops.get(el); if (!m) continue;
      // Taller than most of the screen (the news block on a phone): measured from its middle it would count as
      // leaving while you read its top — it stays put instead.
      if (m.h > vh * 0.7) { if (el._x !== '0') { el._x = '0'; el.style.setProperty('--x', '0'); } if (el._y !== '0') { el._y = '0'; el.style.setProperty('--y', '0'); } continue; }
      const c = m.t + m.h / 2 - sy;
      const x = reduce ? 0 : Math.max(0, Math.min(1, (vh * 0.42 - c) / (vh * 0.45))), y = reduce ? 0 : Math.max(0, Math.min(1, (c - vh * 0.82) / (vh * 0.35)));
      const xs = x.toFixed(3), ys = y.toFixed(3);
      if (el._x !== xs) { el._x = xs; el.style.setProperty('--x', xs); }
      if (el._y !== ys) { el._y = ys; el.style.setProperty('--y', ys); }
    }
  });
};
addEventListener('resize', () => { measure(); onScroll(); }, { passive: true });
addEventListener('load', () => { measure(); onScroll(); });
addEventListener('scroll', onScroll, { passive: true }); onScroll();

// ---- Page entrance, after the preloader: the Nexus mark flies into the header, the rim light turns from white to
// colour, the planet swings up, the headline rises word by word and the cards fly in from deep space and spread out.
function splitWords() {
  let i = 0;
  for (const line of document.querySelectorAll('#h1 .l1, #h1 .l2')) {
    const parts = [];
    for (const n of [...line.childNodes]) {
      if (n.nodeType === 3) n.textContent.split(/(\s+)/).forEach((w) => { if (!w) return; parts.push(/^\s+$/.test(w) ? document.createTextNode(w) : Object.assign(document.createElement('span'), { className: 'w', textContent: w })); });
      else parts.push(n);
    }
    line.replaceChildren(...parts);
    line.querySelectorAll('.w').forEach((w) => w.style.setProperty('--i', i++));
  }
}
splitWords();
let revealed = false;
function reveal(pre) {
  if (revealed) return; revealed = true;
  globe.set({ color: 1, dolly: true });
  const img = pre?.querySelector('.mk img'), to = document.querySelector('.mark img');
  if (img && to && !reduce) {
    const a = img.getBoundingClientRect(), b = to.getBoundingClientRect();
    const fly = img.cloneNode(); fly.className = 'fly'; Object.assign(fly.style, { left: `${a.left}px`, top: `${a.top}px`, width: `${a.width}px`, height: `${a.height}px` });
    pre.appendChild(fly); img.style.visibility = 'hidden'; document.body.classList.add('flying');
    requestAnimationFrame(() => requestAnimationFrame(() => { fly.style.transform = `translate(${b.left - a.left + (b.width - a.width) / 2}px, ${b.top - a.top + (b.height - a.height) / 2}px) scale(${b.width / a.width})`; }));
    setTimeout(() => { document.body.classList.remove('flying'); fly.remove(); }, 1150);
  }
  pre?.classList.add('done'); document.body.classList.remove('loading');
  setTimeout(() => pre?.remove(), 1200);
  // The content enters once the PIN screen (if any) is out of the way.
  const root = document.documentElement, blocked = () => root.classList.contains('ng-wait') || root.classList.contains('ng-open');
  const go = () => {
    document.body.classList.add('in');
    const st = document.getElementById('stage');
    if (st) setTimeout(() => { st.classList.remove('stack'); st.classList.add('spread'); setTimeout(() => st.classList.remove('spread'), 2000); }, reduce ? 0 : 650);
  };
  const wait = () => (blocked() ? setTimeout(wait, 80) : go());
  setTimeout(wait, 120);
}
let welcomeStarted = false;
window.nexusWelcomeState = 'pending';
function playWelcome() {
  if (welcomeStarted) return;
  const voice = new Audio(new URL('../assets/landing/welcome.mp3', import.meta.url).href);
  voice.preload = 'auto'; voice.volume = 0.95;
  const gestures = ['pointerup', 'touchend', 'click', 'keydown'];
  const remove = () => gestures.forEach(t => removeEventListener(t, retry, true));
  const finish = () => {
    if (window.nexusWelcomeState === 'done') return;
    window.nexusWelcomeState = 'done'; remove();
    window.nexusHomeMusic?.start();
  };
  voice.addEventListener('ended', finish, { once: true });
  voice.addEventListener('error', finish, { once: true });
  let attempting = false;
  const attempt = () => {
    if (attempting || welcomeStarted || window.nexusWelcomeState === 'done') return;
    attempting = true;
    const started = voice.play();
    // Start the music silently in the same gesture; mobile browsers may reject a new play() 11 seconds later.
    window.nexusHomeMusic?.prime();
    started.then(() => {
      welcomeStarted = true; window.nexusWelcomeState = 'playing'; window.nexusWelcomeBlocked = false; remove();
      window.nexusHomeMusic?.paint();
    }).catch(() => { attempting = false; window.nexusWelcomeBlocked = true; window.nexusHomeMusic?.paint(); });
  };
  window.nexusStartWelcome = attempt;
  const retry = () => attempt();
  gestures.forEach(t => addEventListener(t, retry, true));
  attempt();
}
if (!document.getElementById('pre')) reveal(null);
mountTicker(document.getElementById('tkr'));
{ const tk = document.getElementById('tkr'); if (tk && 'IntersectionObserver' in window) new IntersectionObserver(([e]) => tk.classList.toggle('off', !e.isIntersecting)).observe(tk); }

// ---- Preloader: a white ring and bar fill (the colour arrives with the page), then the page takes over.
(() => {
  const pre = $('#pre'); if (!pre) return;
  const ring = $('#pre-ring'), n = $('#pre-n'), bar = $('#pre-bar'), trio = [...pre.querySelectorAll('.trio b')], msg = $('#pre-msg');
  const seen = (() => { try { return sessionStorage.getItem('nexus.pre') === '1'; } catch { return false; } })();
  const warp = document.documentElement.classList.contains('warp-in'); // back from a trader: its own transition covers this
  const dur = reduce || warp ? 150 : seen ? 900 : 2400, t0 = performance.now();
  const lines = ['Preparing your trading desk…', 'Waking the AIs…', 'Checking the markets…', 'Ready.'];
  let loaded = document.readyState === 'complete'; addEventListener('load', () => { loaded = true; });
  const ease = (x) => 1 - Math.pow(1 - x, 3);
  const tick = (now) => {
    const k = Math.min(1, (now - t0) / dur), p = ease(k) * (loaded || k < 0.92 ? 1 : 0.92);
    ring.style.strokeDashoffset = String(490 * (1 - p)); bar.style.width = `${p * 100}%`; n.textContent = `${Math.round(p * 100)}%`;
    trio.forEach((d, i) => d.classList.toggle('on', p >= (i + 1) / 3 - 0.02));
    msg.textContent = lines[Math.min(lines.length - 1, Math.floor(p * (lines.length - 0.01)))];
    if (k < 1 || !loaded) return requestAnimationFrame(tick);
    try { sessionStorage.setItem('nexus.pre', '1'); } catch { /* */ }
    setTimeout(() => reveal(pre), 220);
  };
  requestAnimationFrame(tick);
})();

// ---- 3D stage: three floating cards on a turntable, driven by the tabs, arrows, swipes and a slow auto-turn.
const stage = $('#stage'), seg = $('#seg'), pager = $('#pager');
const cards = stage ? [...stage.querySelectorAll('.tr')] : [];
const ACC = ['#30d5c8', '#e3b567', '#a78bfa'];
let active = 0, auto = null;
function show(i, user = false) {
  active = (i + cards.length) % cards.length;
  cards.forEach((c, k) => { let d = k - active; if (d > 1) d -= cards.length; if (d < -1) d += cards.length; c.dataset.pos = String(d); c.tabIndex = d === 0 ? 0 : -1; });
  seg?.querySelectorAll('button').forEach((b, k) => { b.classList.toggle('on', k === active); b.setAttribute('aria-selected', String(k === active)); });
  if (seg) seg.dataset.on = String(active);
  const th = seg?.querySelector('.thumb'); if (th) th.style.transform = `translateX(${active * 100}%)`;
  pager?.querySelectorAll('i').forEach((d, k) => d.classList.toggle('on', k === active)); pager?.style.setProperty('--pc', ACC[active]);
  if (user) { clearInterval(auto); auto = null; setTimeout(startAuto, 12000); }
}
function startAuto() { if (reduce || auto) return; auto = setInterval(() => { if (scrollY < innerHeight * 0.6) show(active + 1); }, 6000); }
if (cards.length) {
  show(0); setTimeout(startAuto, 5000);
  seg?.querySelectorAll('button').forEach((b, k) => b.addEventListener('click', () => show(k, true)));
  $('#prev')?.addEventListener('click', () => show(active - 1, true));
  $('#next')?.addEventListener('click', () => show(active + 1, true));
  // A side card comes to the front instead of opening.
  cards.forEach((c, k) => c.addEventListener('click', (e) => { if (c.dataset.pos !== '0') { e.preventDefault(); show(k, true); } }));
  addEventListener('keydown', (e) => { if (document.body.classList.contains('view-admin') || document.documentElement.classList.contains('ng-open')) return; if (e.key === 'ArrowRight') show(active + 1, true); if (e.key === 'ArrowLeft') show(active - 1, true); });
  let sx = null, sy = 0;
  // The stage follows the finger (or mouse) while dragging, then glides on to the next card.
  let dragging = false;
  stage.addEventListener('pointerdown', (e) => { sx = e.clientX; sy = e.clientY; dragging = false; }, { passive: true });
  stage.addEventListener('pointermove', (e) => {
    if (sx == null) return; const dx = e.clientX - sx, dy = e.clientY - sy;
    if (!dragging && Math.abs(dx) > 8 && Math.abs(dx) > Math.abs(dy)) dragging = true;
    if (dragging) stage.style.setProperty('--drag', Math.max(-1, Math.min(1, dx / innerWidth)).toFixed(3));
  }, { passive: true });
  const release = (e) => {
    if (sx == null) return; const dx = e.clientX - sx, dy = e.clientY - sy; sx = null;
    stage.classList.add('snap'); stage.style.setProperty('--drag', '0'); setTimeout(() => stage.classList.remove('snap'), 600);
    if (dragging && Math.abs(dx) > 40 && Math.abs(dx) > Math.abs(dy)) { show(active + (dx < 0 ? 1 : -1), true); stage.dataset.swiped = '1'; setTimeout(() => delete stage.dataset.swiped, 50); }
    dragging = false;
  };
  stage.addEventListener('pointerup', release); stage.addEventListener('pointercancel', release);
  stage.addEventListener('click', (e) => { if (stage.dataset.swiped) e.preventDefault(); }, true);
  stage.addEventListener('pointerenter', () => { clearInterval(auto); auto = null; });
  stage.addEventListener('pointerleave', () => setTimeout(startAuto, 3000));
}

// ---- Desktop: the whole card stage pivots round its centre to follow the cursor.
if (stage && !reduce && matchMedia('(hover: hover) and (pointer: fine)').matches) {
  let tx = 0, ty = 0, cx = 0, cy = 0;
  addEventListener('pointermove', (e) => { tx = (e.clientX / innerWidth - 0.5) * 16; ty = (e.clientY / innerHeight - 0.5) * -9; }, { passive: true });
  document.addEventListener('pointerleave', () => { tx = ty = 0; kick(); });
  let running = false;
  const spin = () => { cx += (tx - cx) * 0.06; cy += (ty - cy) * 0.06; stage.style.setProperty('--ry', `${cx.toFixed(2)}deg`); stage.style.setProperty('--rx', `${cy.toFixed(2)}deg`); if (Math.abs(tx - cx) + Math.abs(ty - cy) > 0.02 && scrollY < innerHeight * 1.3) requestAnimationFrame(spin); else running = false; };
  const kick = () => { if (!running) { running = true; requestAnimationFrame(spin); } };
  addEventListener('pointermove', kick, { passive: true });
}

// ---- Mouse: a soft light follows the pointer across the front card, which leans a few degrees.
if (!reduce && matchMedia('(hover: hover) and (pointer: fine)').matches) {
  for (const c of cards) {
    const face = c.querySelector('.face'); const shine = document.createElement('span'); shine.className = 'shine'; face.appendChild(shine);
    c.addEventListener('pointermove', (e) => {
      if (c.dataset.pos !== '0') return;
      const r = face.getBoundingClientRect(), x = (e.clientX - r.left) / r.width, y = (e.clientY - r.top) / r.height;
      face.style.setProperty('--mx', `${x * 100}%`); face.style.setProperty('--my', `${y * 100}%`);
      face.style.transform = `rotateX(${(0.5 - y) * 6}deg) rotateY(${(x - 0.5) * 8}deg)`;
    });
    c.addEventListener('pointerleave', () => { face.style.transform = ''; });
  }
  const ringEl = document.createElement('div'); ringEl.className = 'cur-ring'; document.body.appendChild(ringEl);
  let x = -100, y = -100, rx = x, ry = y;
  addEventListener('pointermove', (e) => {
    x = e.clientX; y = e.clientY; ringEl.classList.add('on');
    ringEl.classList.toggle('big', !!e.target.closest?.('a, button, [role="button"], .tr, select, label, [data-a]'));
    const card = e.target.closest?.('.tr, .ctas a');
    ringEl.style.setProperty('--ring', card?.classList.contains('cfd') || card?.getAttribute('href') === '/capital/' ? '#e3b567' : card?.classList.contains('cry') || card?.getAttribute('href') === '/crypto/' ? '#a78bfa' : '#30d5c8');
  }, { passive: true });
  addEventListener('pointerdown', () => ringEl.classList.add('down'));
  addEventListener('pointerup', () => ringEl.classList.remove('down'));
  document.addEventListener('pointerleave', () => ringEl.classList.remove('on'));
  let ringOn = false;
  const loop = () => { rx += (x - rx) * 0.2; ry += (y - ry) * 0.2; ringEl.style.transform = `translate3d(${rx}px, ${ry}px, 0)`; if (Math.abs(x - rx) + Math.abs(y - ry) > 0.3) requestAnimationFrame(loop); else ringOn = false; };
  addEventListener('pointermove', () => { if (!ringOn) { ringOn = true; requestAnimationFrame(loop); } }, { passive: true });
}

// ---- Scroll reveals: sections float in from deep space; numbers count up.
(() => {
  const els = [...document.querySelectorAll('[data-rv]')];
  if (reduce || !('IntersectionObserver' in window)) { els.forEach((e) => e.classList.add('in')); return; }
  const io = new IntersectionObserver((es) => es.forEach((e) => {
    if (!e.isIntersecting) return; e.target.classList.add('in'); io.unobserve(e.target);
    // Hand over to the scroll ride once the fly-in has finished — easing into the scroll position instead of snapping to it.
    const d = parseFloat(getComputedStyle(e.target).getPropertyValue('--d')) || 0;
    setTimeout(() => { measure(); e.target.classList.add('set', 'ease'); onScroll(); setTimeout(() => e.target.classList.remove('ease'), 550); }, 1250 + d * 1000);
    e.target.querySelectorAll?.('[data-n]').forEach((b) => {
      const to = +b.dataset.n, suf = b.dataset.suf || '', t0 = performance.now();
      const step = (now) => { const k = Math.min(1, (now - t0) / 1400), v = Math.round(to * (1 - Math.pow(1 - k, 3))); b.textContent = v + suf; if (k < 1) requestAnimationFrame(step); };
      requestAnimationFrame(step);
    });
  }), { threshold: 0.18, rootMargin: '0px 0px -8% 0px' });
  els.forEach((e) => io.observe(e));
})();

// ---- Live card art (decorative, not real prices). Updates only while the card is on screen.
const onScreen = (el) => { if (document.hidden || el.closest('.tr')?.dataset.pos !== '0') return false; const r = el.getBoundingClientRect(); return r.bottom > 0 && r.top < innerHeight; };
const loopArt = (el, fn, ms) => { const go = () => { if (onScreen(el)) fn(); setTimeout(() => requestAnimationFrame(go), ms); }; fn(); if (!reduce) go(); };

// Binary: a smooth teal tick line with a glowing area and a live price tag.
(() => {
  const svg = $('#bin-art'); if (!svg) return;
  const W = 300, H = 176, N = 40;
  svg.innerHTML = `<defs><linearGradient id="ba" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#30d5c8" stop-opacity=".42"/><stop offset="1" stop-color="#30d5c8" stop-opacity="0"/></linearGradient>
    <filter id="bg"><feGaussianBlur stdDeviation="3"/></filter></defs>
    <g stroke="rgba(48,213,200,.07)">${[40, 80, 120].map((y) => `<line x1="0" x2="${W}" y1="${y}" y2="${y}"/>`).join('')}</g>
    <path class="ar" fill="url(#ba)"/><path class="gl" fill="none" stroke="#30d5c8" stroke-width="5" opacity=".5" filter="url(#bg)"/><path class="ln" fill="none" stroke="#7ce9df" stroke-width="2.4" stroke-linejoin="round" stroke-linecap="round"/>
    <line class="vx" stroke="rgba(48,213,200,.35)" stroke-dasharray="2 3"/><circle class="dt2" r="9" fill="#30d5c8" opacity=".25"/><circle class="dt" r="4.5" fill="#dffffa" stroke="#30d5c8" stroke-width="2"/>
    <g class="tg"><rect rx="5" width="50" height="20" fill="rgba(4,20,18,.9)" stroke="#30d5c8"/><text x="25" y="14" text-anchor="middle" font-family="JetBrains Mono, monospace" font-size="11" font-weight="600" fill="#d6fbf7"></text></g>`;
  const ar = svg.querySelector('.ar'), ln = svg.querySelector('.ln'), gl = svg.querySelector('.gl'), dt = svg.querySelector('.dt'), dt2 = svg.querySelector('.dt2'), tg = svg.querySelector('.tg'), tt = tg.querySelector('text'), vx = svg.querySelector('.vx');
  const pts = []; let v = 87, d = 0;
  const next = () => { d = d * 0.85 + (Math.random() - 0.5) * 0.9; v += d; if (v < 80) d += 0.4; if (v > 95) d -= 0.4; return v; };
  for (let i = 0; i < N; i++) pts.push(next());
  const draw = () => {
    pts.push(next()); pts.shift();
    const hi = Math.max(...pts) + 1.5, lo = Math.min(...pts) - 1.5, X = (i) => (i / (N - 1)) * (W - 70), Y = (q) => 20 + (1 - (q - lo) / (hi - lo)) * (H - 50);
    let p = `M${X(0)} ${Y(pts[0])}`;
    for (let i = 1; i < N; i++) { const x0 = X(i - 1), x1 = X(i), mx = (x0 + x1) / 2; p += ` C${mx} ${Y(pts[i - 1])} ${mx} ${Y(pts[i])} ${x1} ${Y(pts[i])}`; }
    ln.setAttribute('d', p); gl.setAttribute('d', p); ar.setAttribute('d', `${p} L${X(N - 1)} ${H} L0 ${H} Z`);
    const lx = X(N - 1), ly = Y(pts[N - 1]);
    for (const c of [dt, dt2]) { c.setAttribute('cx', lx); c.setAttribute('cy', ly); }
    vx.setAttribute('x1', lx); vx.setAttribute('x2', lx); vx.setAttribute('y1', ly + 8); vx.setAttribute('y2', H);
    tg.setAttribute('transform', `translate(${lx - 25} ${Math.max(0, ly - 34)})`); tt.textContent = pts[N - 1].toFixed(2);
  };
  loopArt(svg, draw, 650);
})();

// CFDs: the three market changes beside the window tick up and down.
(() => {
  const g = $('#cfd-chg'); if (!g) return;
  const vals = [0.42, 1.18, -0.31];
  const draw = () => {
    g.querySelectorAll('text').forEach((t, i) => {
      vals[i] = Math.max(-2, Math.min(2.5, vals[i] + (Math.random() - 0.5) * 0.06)); const up = vals[i] >= 0;
      t.innerHTML = `${up ? '+' : '−'}${Math.abs(vals[i]).toFixed(2)}%<tspan dx="6" fill="${up ? '#2fe0a8' : '#ff5a70'}">${up ? '▲' : '▼'}</tspan>`;
    });
  };
  loopArt(g.ownerSVGElement, draw, 1600);
})();

// Crypto: live candles. The price ticks, the newest candle grows, every couple of seconds a new one opens and the
// chart slides left; an EMA follows, volume bars sit underneath and a violet tag rides the price.
(() => {
  const svg = $('#cry-art'); if (!svg) return;
  const W = 300, H = 176, N = 22, cw = (W - 56) / N;
  svg.innerHTML = `<defs><linearGradient id="cem" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#7c5cf0" stop-opacity=".2"/><stop offset="1" stop-color="#c4b5fd"/></linearGradient></defs>
    <g stroke="rgba(255,255,255,.05)">${[36, 76, 116].map((y) => `<line x1="0" x2="${W}" y1="${y}" y2="${y}"/>`).join('')}</g>
    <g class="vo"></g><g class="cs"></g><path class="em" fill="none" stroke="url(#cem)" stroke-width="1.8"/>
    <line class="px" x1="0" stroke="rgba(196,181,253,.55)" stroke-dasharray="3 3"/><circle class="pd" r="3.5" fill="#e7d6ff"/>
    <g class="tag"><rect rx="5" width="54" height="20" fill="#7c5cf0"/><text x="27" y="14" text-anchor="middle" font-family="JetBrains Mono, monospace" font-size="11" font-weight="700" fill="#fff"></text></g>`;
  const cs = svg.querySelector('.cs'), vo = svg.querySelector('.vo'), em = svg.querySelector('.em'), px = svg.querySelector('.px'), pd = svg.querySelector('.pd'), tag = svg.querySelector('.tag'), tagT = tag.querySelector('text');
  let p = 100, drift = 0.02, born = performance.now(); const candles = [];
  const nextPrice = () => { drift += (Math.random() - 0.5) * 0.03; drift = Math.max(-0.1, Math.min(0.14, drift)); p = Math.max(80, p + drift + (Math.random() - 0.5) * 0.8); return p; };
  for (let i = 0; i < N; i++) { const o = p; let h = o, l = o; for (let j = 0; j < 8; j++) { const v = nextPrice(); h = Math.max(h, v); l = Math.min(l, v); } candles.push({ o, h, l, c: p, v: 0.3 + Math.random() * 0.7 }); }
  const draw = () => {
    const now = performance.now(), last = candles[candles.length - 1];
    const v = nextPrice(); last.c = v; last.h = Math.max(last.h, v); last.l = Math.min(last.l, v); last.v = Math.min(1, last.v + Math.random() * 0.05);
    if (now - born > 2000) { candles.push({ o: last.c, h: last.c, l: last.c, c: last.c, v: 0.15 }); if (candles.length > N) candles.shift(); born = now; }
    const hi = Math.max(...candles.map((c) => c.h)), lo = Math.min(...candles.map((c) => c.l)), pad = (hi - lo) * 0.1 || 1;
    const Y = (q) => 14 + (1 - (q - lo + pad) / (hi - lo + 2 * pad)) * (H - 58), X = (i) => i * cw + cw / 2 + 2;
    let bars = '', vols = '', ema = '', e = candles[0].c;
    candles.forEach((c, i) => {
      const x = X(i), up = c.c >= c.o, col = up ? '#22e6a6' : '#ff4d8d', y1 = Y(Math.max(c.o, c.c)), y2 = Y(Math.min(c.o, c.c));
      bars += `<line x1="${x}" x2="${x}" y1="${Y(c.h)}" y2="${Y(c.l)}" stroke="${col}" stroke-width="1.1"/><rect x="${x - cw * 0.32}" y="${y1}" width="${cw * 0.64}" height="${Math.max(1.5, y2 - y1)}" rx="1" fill="${col}"/>`;
      vols += `<rect x="${x - cw * 0.32}" y="${H - 6 - c.v * 30}" width="${cw * 0.64}" height="${c.v * 30}" fill="${up ? 'rgba(34,230,166,.28)' : 'rgba(255,77,141,.28)'}"/>`;
      e = e + (c.c - e) * 0.25; ema += `${i ? 'L' : 'M'}${x} ${Y(e) + 6} `;
    });
    cs.innerHTML = bars; vo.innerHTML = vols; em.setAttribute('d', ema);
    const lx = X(candles.length - 1), ly = Y(last.c);
    px.setAttribute('x2', W - 54); px.setAttribute('y1', ly); px.setAttribute('y2', ly); pd.setAttribute('cx', lx); pd.setAttribute('cy', ly);
    tag.setAttribute('transform', `translate(${W - 54} ${Math.max(0, Math.min(H - 60, ly - 10))})`); tagT.textContent = (last.c * 596.9).toFixed(0).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  };
  loopArt(svg, draw, 220);
})();

// ---- Music (home page only): begin after the welcome voice finishes. Browsers may require a tap for audio.
(() => {
  const btn = document.getElementById('snd'); if (!btn) return;
  let want = true; // Each fresh homepage load starts with sound enabled; the visitor can mute this visit.
  const audio = new Audio(new URL('../assets/landing/music.mp3', import.meta.url).href);
  audio.loop = true; audio.preload = 'auto'; audio.volume = 0;
  const TARGET = 0.35; let fadeT = null;
  const fade = (to, ms, done) => {
    clearInterval(fadeT); const from = audio.volume, t0 = performance.now();
    fadeT = setInterval(() => { const k = Math.min(1, (performance.now() - t0) / ms); audio.volume = from + (to - from) * k; if (k >= 1) { clearInterval(fadeT); done?.(); } }, 40);
  };
  const paint = () => { const on = want && !audio.paused && window.nexusWelcomeState === 'done'; btn.classList.toggle('on', on); btn.classList.toggle('ask', want && (window.nexusWelcomeBlocked || audio.paused && window.nexusWelcomeState === 'done')); btn.setAttribute('aria-pressed', String(on)); btn.setAttribute('aria-label', window.nexusWelcomeBlocked ? 'Tap to start welcome audio' : on ? 'Mute music' : 'Play music'); };
  const play = () => { if (!want || window.nexusWelcomeState !== 'done') return; audio.play().then(() => { fade(TARGET, 2500); paint(); }).catch(() => paint()); };
  const stop = () => fade(0, 600, () => { audio.pause(); paint(); });
  window.nexusHomeMusic = { start: play, paint, prime: () => { if (want && audio.paused) audio.play().then(paint).catch(() => {}); } };
  // Browsers only allow sound after the visitor interacts, and they don't all count the same things (iPhones ignore
  // the first finger-down). So every kind of interaction tries again until the music is actually playing.
  const GESTURES = ['pointerdown', 'pointerup', 'touchend', 'click', 'keydown'];
  const first = (e) => {
    if (e.target.closest?.('#snd') || !want || !audio.paused || window.nexusWelcomeState !== 'done') return;
    audio.play().then(() => { GESTURES.forEach((t) => removeEventListener(t, first, true)); fade(TARGET, 2500); paint(); }).catch(() => paint());
  };
  GESTURES.forEach((t) => addEventListener(t, first, true));
  btn.addEventListener('click', () => {
    if (window.nexusWelcomeState === 'pending') { window.nexusStartWelcome?.(); return; }
    want = !want;
    if (want) play(); else stop();
    paint();
  });
  // Quiet while the tab is in the background.
  document.addEventListener('visibilitychange', () => { if (document.hidden) { if (!audio.paused) { audio.pause(); audio.dataset.resume = '1'; } } else if (audio.dataset.resume) { delete audio.dataset.resume; if (want) play(); } });
  paint();
})();
// Try audible playback as soon as the homepage script loads, without waiting for the intro or PIN screen.
playWelcome();

// Back to the top on every visit, including when the page is restored from the browser's back/forward cache.
addEventListener('pageshow', (e) => { if (!location.hash) scrollTo(0, 0); if (e.persisted) onScroll(); });
if (!location.hash) requestAnimationFrame(() => scrollTo(0, 0));
