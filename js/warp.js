// Page transitions between the home page and the three traders — each trader has its own:
//   Binary  · racing stripes sweep across, F1 start lights count down, stripes sweep away
//   CFDs    · a porthole iris closes from where you clicked, a gold altimeter dial spins, the porthole opens
//   Crypto  · a grid of blocks dissolves in, three blocks chain up, the blocks dissolve away
// Going back (the Nexus logo / "All platforms" in a trader) plays the same trader's transition in reverse.
// The next page shows the preloader straight away (a tiny script in its <head> hides the page until this runs).
const KEY = 'nexus.warp';
const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
const THEME = { deriv: 'bin', capital: 'cfd', crypto: 'cry' };
const NAME = { bin: 'Binary Trader', cfd: 'CFDs Trader', cry: 'Crypto Trader' };
const here = (/\/(deriv|capital|crypto)\//.exec(location.pathname) || [])[1] || null;

const CSS = `
#warp{position:fixed;inset:0;z-index:2147483646;pointer-events:all;overflow:hidden;font-family:Inter,system-ui,sans-serif;color:#f5f5f7;--c:#30d5c8}
#warp.bin{--c:#30d5c8;--bg:#06090b}#warp.cfd{--c:#e3b567;--bg:#07080c}#warp.cry{--c:#a78bfa;--bg:#07060c}
#warp .lbl{position:absolute;left:50%;top:calc(50% + 84px);transform:translateX(-50%);white-space:nowrap;font:600 12px/1 Inter,sans-serif;letter-spacing:.34em;text-transform:uppercase;color:rgba(255,255,255,.72);opacity:0;transition:opacity .35s}
#warp .lbl b{color:var(--c);font-weight:700}
#warp.hold .lbl{opacity:1}
/* ---------- Binary: racing stripes + start lights */
#warp.bin .st{position:absolute;left:0;width:100%;background:var(--bg);transform:translateX(-101%);box-shadow:inset -3px 0 0 var(--c)}
#warp.bin .st:nth-child(odd){background:#0b1013}
#warp.bin.out .st,#warp.bin.hold .st{animation:wbIn .5s cubic-bezier(.7,0,.2,1) forwards}
#warp.bin.in .st{transform:none;animation:wbOut .55s cubic-bezier(.7,0,.2,1) forwards}
#warp.bin.back.out .st,#warp.bin.back.hold .st{transform:translateX(101%);box-shadow:inset 3px 0 0 var(--c);animation-name:wbInR}
#warp.bin.back.in .st{animation-name:wbOutL}
@keyframes wbIn{to{transform:none}}@keyframes wbInR{from{transform:translateX(101%)}to{transform:none}}
@keyframes wbOut{to{transform:translateX(101%)}}@keyframes wbOutL{to{transform:translateX(-101%)}}
#warp.bin .lights{position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);display:flex;gap:14px;opacity:0;transition:opacity .25s}
#warp.bin.hold .lights{opacity:1}
#warp.bin .lights i{width:34px;height:74px;border-radius:8px;background:#0f1215;border:1px solid #23282e;display:grid;gap:8px;padding:8px 0;justify-items:center;align-content:center}
#warp.bin .lights i::before,#warp.bin .lights i::after{content:'';width:22px;height:22px;border-radius:50%;background:#1b1f24;transition:background .15s,box-shadow .15s}
#warp.bin .lights i.r::before,#warp.bin .lights i.r::after{background:#ff2d2d;box-shadow:0 0 16px #ff2d2d}
#warp.bin .lights.go i::before,#warp.bin .lights.go i::after{background:var(--c);box-shadow:0 0 18px var(--c)}
/* ---------- CFDs: porthole iris + altimeter dial */
#warp.cfd .iris{position:absolute;inset:0;background:radial-gradient(circle at var(--x) var(--y),#10131c 0,var(--bg) 70%);clip-path:circle(0 at var(--x) var(--y))}
#warp.cfd .iris::after{content:'';position:absolute;inset:0;background:radial-gradient(circle at var(--x) var(--y),transparent calc(var(--r) - 6px),rgba(227,181,103,.55) calc(var(--r) - 2px),transparent var(--r))}
#warp.cfd.out .iris,#warp.cfd.hold .iris{animation:wcIn .62s cubic-bezier(.65,0,.25,1) forwards}
#warp.cfd.in .iris{clip-path:circle(150% at 50% 50%);animation:wcOut .7s cubic-bezier(.65,0,.25,1) forwards}
@keyframes wcIn{from{clip-path:circle(0 at var(--x) var(--y))}to{clip-path:circle(150% at var(--x) var(--y))}}
@keyframes wcOut{from{clip-path:circle(150% at 50% 50%)}to{clip-path:circle(0 at 50% 50%)}}
#warp.cfd .dial{position:absolute;left:50%;top:50%;width:120px;height:120px;margin:-60px 0 0 -60px;border-radius:50%;border:2px solid rgba(227,181,103,.55);box-shadow:0 0 30px rgba(227,181,103,.18),inset 0 0 24px rgba(0,0,0,.6);opacity:0;transition:opacity .3s}
#warp.cfd.hold .dial{opacity:1}
#warp.cfd .dial::before{content:'';position:absolute;inset:8px;border-radius:50%;background:repeating-conic-gradient(from 0deg,rgba(227,181,103,.8) 0 1.2deg,transparent 1.2deg 15deg);-webkit-mask:radial-gradient(circle,transparent 44px,#000 45px);mask:radial-gradient(circle,transparent 44px,#000 45px)}
#warp.cfd .dial::after{content:'';position:absolute;left:50%;top:14px;width:2px;height:46px;margin-left:-1px;background:linear-gradient(#e3b567,transparent);transform-origin:50% 46px;animation:wcNeedle 1.1s cubic-bezier(.5,0,.3,1) infinite}
@keyframes wcNeedle{0%{transform:rotate(-120deg)}60%{transform:rotate(200deg)}100%{transform:rotate(240deg)}}
/* ---------- Crypto: block grid + chaining blocks */
#warp.cry .grid{position:absolute;inset:0;display:grid;grid-template-columns:repeat(var(--cols),1fr);grid-auto-rows:1fr}
#warp.cry .grid i{background:var(--bg);transform:scale(0);border-radius:6px;box-shadow:inset 0 0 0 1px rgba(167,139,250,.14)}
#warp.cry.out .grid i,#warp.cry.hold .grid i{animation:wkIn .34s cubic-bezier(.5,0,.3,1) forwards;animation-delay:var(--d)}
#warp.cry.in .grid i{transform:scale(1.02);border-radius:0;animation:wkOut .34s cubic-bezier(.6,0,.4,1) forwards;animation-delay:var(--d)}
@keyframes wkIn{to{transform:scale(1.02);border-radius:0}}@keyframes wkOut{to{transform:scale(0);border-radius:10px}}
#warp.cry .chain{position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);display:flex;gap:10px;align-items:center;opacity:0;transition:opacity .25s}
#warp.cry.hold .chain{opacity:1}
#warp.cry .chain i{width:30px;height:30px;border-radius:8px;border:2px solid var(--c);background:rgba(167,139,250,.12);animation:wkPulse 1.05s ease-in-out infinite}
#warp.cry .chain i:nth-child(2){animation-delay:.18s}#warp.cry .chain i:nth-child(3){animation-delay:.36s}
#warp.cry .chain b{width:16px;height:2px;background:rgba(167,139,250,.5)}
@keyframes wkPulse{0%,100%{transform:translateY(0);background:rgba(167,139,250,.12)}40%{transform:translateY(-8px);background:rgba(167,139,250,.55);box-shadow:0 0 18px rgba(167,139,250,.6)}}
/* arriving: start fully covered */
#warp.full.bin .st{transform:none!important;animation:none!important}#warp.full.cfd .iris{clip-path:circle(150% at 50% 50%)!important;animation:none!important}#warp.full.cry .grid i{transform:scale(1.02)!important;border-radius:0!important;animation:none!important}
/* reduced motion: a plain fade */
#warp.fade{background:#050507;animation:wfIn .25s forwards}#warp.fade.in{animation:wfOut .3s forwards}
@keyframes wfIn{from{opacity:0}to{opacity:1}}@keyframes wfOut{to{opacity:0}}
@media (max-width:760px){#warp .lbl{letter-spacing:.24em;font-size:11px}#warp.bin .lights{gap:9px}#warp.bin .lights i{width:26px;height:58px}#warp.bin .lights i::before,#warp.bin .lights i::after{width:17px;height:17px}}
`;

function mount(theme, back, x = 50, y = 50) {
  if (!document.getElementById('warp-css')) { const st = document.createElement('style'); st.id = 'warp-css'; st.textContent = CSS; document.head.appendChild(st); }
  document.getElementById('warp')?.remove();
  const w = document.createElement('div');
  w.id = 'warp'; w.className = reduce ? 'fade' : `${theme}${back ? ' back' : ''}`;
  w.setAttribute('aria-hidden', 'true');
  const lbl = back ? '<div class="lbl">Back to <b>Nexus</b></div>' : `<div class="lbl">Nexus <b>${NAME[theme]}</b></div>`;
  if (reduce) w.innerHTML = lbl;
  else if (theme === 'bin') { const n = 7; w.innerHTML = `${Array.from({ length: n }, (_, i) => `<div class="st" style="top:${(i * 100) / n}%;height:${100 / n + 0.5}%;animation-delay:${(back ? n - 1 - i : i) * 45}ms"></div>`).join('')}<div class="lights">${'<i></i>'.repeat(5)}</div>${lbl}`; }
  else if (theme === 'cfd') { w.style.setProperty('--x', `${x}%`); w.style.setProperty('--y', `${y}%`); w.style.setProperty('--r', '150vmax'); w.innerHTML = `<div class="iris"></div><div class="dial"></div>${lbl}`; }
  else {
    const cols = innerWidth < 760 ? 6 : 12, rows = Math.ceil((cols * innerHeight) / innerWidth) + 1;
    w.style.setProperty('--cols', cols);
    let tiles = ''; for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) { const d = back ? (cols - 1 - c) + (rows - 1 - r) : c + r; tiles += `<i style="--d:${d * 22}ms"></i>`; }
    w.innerHTML = `<div class="grid">${tiles}</div><div class="chain"><i></i><b></b><i></i><b></b><i></i></div>${lbl}`;
  }
  document.documentElement.appendChild(w);
  return w;
}

// Start lights (Binary): red one by one, then green.
function lights(w) {
  const box = w.querySelector('.lights'); if (!box) return;
  const ls = [...box.children]; ls.forEach((l, i) => setTimeout(() => l.classList.add('r'), 120 + i * 130));
  setTimeout(() => { box.classList.add('go'); ls.forEach((l) => l.classList.remove('r')); }, 120 + 5 * 130 + 120);
}

// ---- leaving: play the cover, remember the transition, then go
let leaving = false;
function go(href, theme, back, e) {
  if (leaving) return; leaving = true;
  const x = e ? Math.round((e.clientX / innerWidth) * 100) : 50, y = e ? Math.round((e.clientY / innerHeight) * 100) : 50;
  try { sessionStorage.setItem(KEY, JSON.stringify({ t: theme, back, x, y, at: Date.now() })); } catch { /* */ }
  const w = mount(theme, back, x, y);
  w.classList.add('out');
  setTimeout(() => { if (!(theme === 'cry' && !back)) w.classList.add('hold'); if (theme === 'bin') lights(w); }, reduce ? 150 : 520); // Crypto has its own preloader: no chain here
  setTimeout(() => { location.href = href; }, reduce ? 220 : 700);
  setTimeout(() => { leaving = false; }, 4000); // e.g. the page refused to leave
}
const rootPath = () => (here ? new URL('../', location.href).pathname : new URL('./', document.baseURI).pathname);
document.addEventListener('click', (e) => {
  if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
  const a = e.target.closest?.('a[href]'); if (!a || (a.target && a.target !== '_self')) return;
  let url; try { url = new URL(a.getAttribute('href'), document.baseURI); } catch { return; }
  if (url.origin !== location.origin) return;
  const to = (/\/(deriv|capital|crypto)\/?$/.exec(url.pathname) || [])[1];
  if (!here && to) { e.preventDefault(); go(url.href, THEME[to], false, e); return; } // home → trader
  if (here && (url.pathname === rootPath() || url.pathname === `${rootPath()}index.html`) && !url.hash) { e.preventDefault(); go(url.href, THEME[here], true, e); } // trader → home
});
addEventListener('pageshow', (e) => { if (e.persisted) { document.getElementById('warp')?.remove(); leaving = false; } }); // back/forward cache

// ---- arriving: the preloader is shown at once (see the <head> snippet), the page is revealed once it has loaded
(() => {
  let st = null; try { st = JSON.parse(sessionStorage.getItem(KEY) || 'null'); } catch { /* */ }
  const html = document.documentElement;
  if (!st || Date.now() - st.at > 10000 || (st.back ? !!here : !here)) { html.classList.remove('warp-in'); return; }
  if (st.t === 'cry' && !st.back) { try { sessionStorage.removeItem(KEY); } catch { /* */ } html.classList.remove('warp-in'); return; } // Crypto shows its own animated preloader — only one
  const w = mount(st.t, st.back, st.x, st.y);
  w.classList.add('full', 'hold');
  if (st.t === 'bin' && !st.back) lights(w);
  const t0 = performance.now(), MIN = reduce ? 150 : st.t === 'bin' && !st.back ? 1050 : 700;
  const done = () => {
    const wait = Math.max(0, MIN - (performance.now() - t0));
    setTimeout(() => {
      try { sessionStorage.removeItem(KEY); } catch { /* */ }
      html.classList.remove('warp-in');
      w.classList.remove('out', 'hold', 'full'); w.classList.add('in');
      setTimeout(() => w.remove(), reduce ? 320 : st.t === 'cry' ? 900 : 760);
    }, wait);
  };
  if (document.readyState === 'complete') done(); else addEventListener('load', done, { once: true });
  setTimeout(() => { if (document.getElementById('warp') === w && !w.classList.contains('in')) done(); }, 4500); // never hang
})();
