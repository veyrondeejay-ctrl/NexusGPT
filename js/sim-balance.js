// Simulator balances (simulation only). Each trader's simulated balance is kept in this browser — never on the Nexus
// server — so one person's simulated results are never seen by anyone else, and they survive a refresh. A small
// "Simulated balance" pill lets the visitor set a new starting balance for all three traders.
import { fx } from './fx.js';
const KEY = (p) => `nexus.sim.balance.${p}`;
const DEFAULT = 10000;
export function simBalance(p) { try { const v = Number(localStorage.getItem(KEY(p))); return Number.isFinite(v) && v > 0 ? v : DEFAULT; } catch { return DEFAULT; } }
export function saveSimBalance(p, v) { try { if (Number.isFinite(v)) localStorage.setItem(KEY(p), String(Math.round(v * 100) / 100)); } catch { /* */ } }
// Save the live balance every few seconds and when the page is left.
let frozen = false; // set once a new balance is chosen, so the page being left doesn't save the old one over it
export function keepSimBalance(p, read) {
  const save = () => { if (!frozen) saveSimBalance(p, read()); };
  setInterval(save, 3000); addEventListener('pagehide', save); document.addEventListener('visibilitychange', () => { if (document.hidden) save(); });
}

const CSS = `
.simbal{position:fixed;left:50%;transform:translateX(-50%);bottom:calc(14px + env(safe-area-inset-bottom));z-index:9000;font:500 12px Inter,system-ui,sans-serif;color:#f5f5f7}
.simbal button.main{display:flex;align-items:center;gap:8px;white-space:nowrap;height:34px;padding:0 12px;border-radius:999px;border:1px solid rgba(255,255,255,.16);background:rgba(24,24,28,.86);color:inherit;font:inherit;cursor:pointer;backdrop-filter:blur(12px)}
.simbal button.main b{font:600 12px 'JetBrains Mono',monospace}.simbal button.main i{width:7px;height:7px;border-radius:50%;background:#ffd78a;font-style:normal}
.simbal form{position:absolute;left:50%;transform:translateX(-50%);bottom:44px;width:260px;padding:14px;border-radius:16px;border:1px solid rgba(255,255,255,.14);background:rgba(20,20,24,.97);box-shadow:0 20px 50px -10px #000}
.simbal form p{margin:0 0 10px;color:#a1a1a6;line-height:1.45}.simbal form label{display:block;margin-bottom:6px;color:#a1a1a6}
.simbal input{width:100%;height:40px;box-sizing:border-box;border-radius:10px;border:1px solid rgba(255,255,255,.16);background:#0b0b0d;color:#fff;font:600 15px 'JetBrains Mono',monospace;padding:0 10px}
.simbal .row{display:flex;gap:8px;margin-top:10px}.simbal .row button{flex:1;height:36px;border-radius:999px;border:0;font:600 13px Inter,sans-serif;cursor:pointer}
.simbal .pill{display:flex;align-items:center;border-radius:999px;border:1px solid rgba(255,255,255,.16);background:rgba(24,24,28,.86);backdrop-filter:blur(12px)}
.simbal .pill>button{border:0!important;background:none!important;backdrop-filter:none}
.simbal .pill .hide{display:grid;place-items:center;width:28px;height:28px;margin-right:4px;padding:0;border-radius:50%;color:#a1a1a6;font:500 16px/1 Inter,sans-serif}
.simbal .pill .hide:hover{background:rgba(255,255,255,.08)!important;color:#fff}
.simbal button.mini{width:34px;padding:0;justify-content:center}
.simbal .go{background:#f5f5f7;color:#000}.simbal .x{background:rgba(255,255,255,.08);color:#f5f5f7}
@media (max-width:760px){.simbal{bottom:calc(106px + env(safe-area-inset-bottom))}}
`;
export function mountSimBalance(p, current) {
  if (document.querySelector('.simbal')) return;
  const st = document.createElement('style'); st.textContent = CSS; document.head.appendChild(st);
  const box = document.createElement('div'); box.className = 'simbal';
  const fmt = (v) => fx.fmt(v, { dp: Number(v) % 1 ? 2 : 0 });
  addEventListener('nexus:ccy', () => { if (!box.querySelector('form')) draw(false); });
  // The pill can be hidden (×) down to a small dot; the choice holds on all three traders in this browser.
  const HIDE = 'nexus.sim.balance.hidden';
  const hidden = () => { try { return localStorage.getItem(HIDE) === '1'; } catch { return false; } };
  const setHidden = (v) => { try { if (v) localStorage.setItem(HIDE, '1'); else localStorage.removeItem(HIDE); } catch { /* */ } };
  const draw = (open) => {
    if (hidden() && !open) {
      box.innerHTML = '<button type="button" class="main mini" title="Show the simulated balance" aria-label="Show the simulated balance"><i></i></button>';
      box.querySelector('button').onclick = () => { setHidden(false); draw(false); };
      return;
    }
    box.innerHTML = `<div class="pill"><button type="button" class="main" aria-expanded="${open}"><i></i>Simulated balance <b>${fmt(current())}</b></button><button type="button" class="hide" title="Hide" aria-label="Hide the simulated balance">×</button></div>${open ? `<form>
      <p>Simulation only. Sets a fresh starting balance on all three traders (Binary, CFDs and Crypto) in this browser.</p>
      <label for="simbal-v">New balance (USD)</label><input id="simbal-v" type="number" min="10" max="10000000" step="1" value="${Math.round(current())}" inputmode="decimal">
      <div class="row"><button class="x" type="button">Cancel</button><button class="go" type="submit">Set balance</button></div></form>` : ''}`;
    box.querySelector('button.main').onclick = () => draw(!open);
    box.querySelector('.hide').onclick = () => { setHidden(true); draw(false); };
    const f = box.querySelector('form'); if (!f) return;
    f.querySelector('.x').onclick = () => draw(false);
    f.querySelector('input').focus();
    f.onsubmit = (e) => { e.preventDefault(); const v = Number(f.querySelector('input').value); if (!(v >= 10)) return; frozen = true; for (const x of ['binary', 'cfds', 'crypto']) saveSimBalance(x, v); sessionStorage.setItem('nexus.sim.fresh', '1'); location.reload(); };
  };
  draw(false); setInterval(() => { if (!box.querySelector('form')) draw(false); }, 5000);
  (document.body || document.documentElement).appendChild(box);
}
