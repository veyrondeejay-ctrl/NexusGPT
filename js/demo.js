// Demo profile (PIN 1234), trader pages only: sign in to the simulated broker for the visitor and start trading,
// so the page is live straight away. Runs once per page per visit — after that the visitor is in control.
const page = (/\/(deriv|capital|crypto)\//.exec(location.pathname) || [])[1];
const KEY = `nexus.demo.started.${page}`;
const once = (() => { try { if (sessionStorage.getItem(KEY)) return false; sessionStorage.setItem(KEY, '1'); return true; } catch { return true; } })();

const wait = (test, ms = 15000) => new Promise((res) => { const t0 = Date.now(); const tick = () => { const v = test(); if (v) return res(v); if (Date.now() - t0 > ms) return res(null); setTimeout(tick, 150); }; tick(); });
const visible = (sel) => { const el = document.querySelector(sel); return el && el.offsetParent !== null ? el : null; };
const type = (el, v) => { el.value = v; el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); };

async function binary() {
  // Link the simulated Deriv account (any token works in the simulator), then switch Turbo AI on and start.
  const show = await wait(() => visible('[data-do="show-pat"]') || (window.nexus?.conn?.connected && 'linked'));
  if (show && show !== 'linked') {
    show.click();
    const pat = await wait(() => visible('#pat')); if (!pat) return;
    type(pat, 'demo-simulated-token-1234');
    document.querySelector('[data-do="link-pat"]')?.click();
  }
  if (!(await wait(() => window.nexus?.conn?.connected))) return;
  if (!once) return;
  await new Promise((r) => setTimeout(r, 1500));
  try { window.nexus.settings.update({ turbo: true, maxConcurrent: 3 }); window.nexus.startBot(); } catch { /* the visitor can press Start */ }
}

async function cfds() {
  const form = await wait(() => document.querySelector('#lf'), 8000); // not shown when this browser is already signed in
  if (form) {
    for (const [n, v] of [['identifier', 'demo@nexus.sim'], ['apiKey', 'demo-simulated-key'], ['password', 'demo']]) { const i = form.querySelector(`[name="${n}"]`); if (i) type(i, v); }
    form.querySelector('[type="submit"]')?.click();
  }
  if (!once) return;
  const auto = await wait(() => !document.querySelector('#lf') && document.querySelector('[data-auto="auto"]'));
  await new Promise((r) => setTimeout(r, 2500));
  auto?.click();
}

async function crypto() {
  if (!once) return;
  const auto = await wait(() => document.querySelector('[data-auto="auto"]'));
  await new Promise((r) => setTimeout(r, 2500));
  auto?.click();
}

({ deriv: binary, capital: cfds, crypto })[page]?.().catch(() => {});
