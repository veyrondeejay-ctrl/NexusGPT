import {ask} from './nexus-ui.js';
// Account-scoped trade ledger and a short server lease for one automated controller.
// Broker positions remain authoritative. A failed lease check always blocks automatic orders.
const SIM = new URLSearchParams(location.search).has('sim');
const owner = (() => {
  try {
    // Keep the device identity across reloads. The tab lock/election still ensures only one tab
    // may bind; reusing this ID lets that elected tab reclaim its own unexpired VPS lease.
    const key = '__nexus_controller_owner';
    let id = localStorage.getItem(key) || sessionStorage.getItem('nexus.controller');
    if (!id) id = crypto.randomUUID();
    localStorage.setItem(key, id);
    sessionStorage.setItem('nexus.controller', id);
    return id;
  } catch { return crypto.randomUUID(); }
})();
const call = async (path, method, body) => {
  const r = await fetch(`/api/sync/${path}`, { method, credentials: 'same-origin', headers: { 'Content-Type': 'application/json', 'X-Nexus': '1' }, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(method==='GET'?15000:5000), cache: 'no-store' });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(data.error || 'Trade sync unavailable'), { status: r.status, code: data.code });
  return data;
};
export const shared = {
  scope: null, controller: false, expiresAt: 0, lastError: '', timer: null, onLost: null, netFails: 0, renewFlight: null, leaseConflict: false, dismissedMessage: null,
  async bind(platform, account, environment) {
    // A view-only browser tab must not acquire the shared lease and evict the elected engine tab.
    if (SIM || !account) return;
    if(window.nexus?.keep?.isLeader===false){
      this.release();this.scope=null;
      this.viewScope={platform,account:String(account),environment};
      return;
    }
    this.viewScope=null;
    const next = { platform, account: String(account), environment };
    if (JSON.stringify(next) === JSON.stringify(this.scope)) return;
    this.release(); this.scope = next;
    await this.renew();
    showSyncStatus();
    this.timer = setInterval(() => this.renew().catch(() => {}), 6000);
  },
  async renew() {
    if (!this.scope || SIM) return false;
    if (this.renewFlight) return this.renewFlight;
    this.renewFlight = this._renewOnce();
    try { return await this.renewFlight; }
    finally { this.renewFlight = null; }
  },
  async _renewOnce() {
    try {
      const r = await call('lease', 'POST', { ...this.scope, owner });
      this.netFails = 0;
      const was = this.controller;
      this.controller = r.controller; this.expiresAt = r.expiresAt || 0; this.lastError = '';
      this.leaseConflict = !r.controller;
      if (r.controller) this.dismissedMessage = null;
      if (was && this.leaseConflict) this.onLost?.();
      showSyncStatus();
      return this.controller;
    } catch (e) {
      // A timeout is not an authoritative competing-owner response. Keep the current lease
      // until its server-issued expiry; never label a transport failure as another_device.
      this.netFails = (this.netFails || 0) + 1;
      this.lastError = ['TimeoutError', 'AbortError'].includes(e.name) ? 'Sync request timed out' : e.message;
      if (this.expiresAt <= Date.now()) this.controller = false;
      showSyncStatus();
      return false;
    }
  },
  async assert() {
    if (SIM) return true;
    if (!this.scope) throw new Error('Automation is active on another device. This device is view only.');
    await this.renew();
    if (this.controller && this.expiresAt > Date.now()) return true;
    if (this.leaseConflict) throw new Error('Automation is active on another device. This device is view only.');
    throw new Error(this.lastError || 'Trade sync unavailable — the controller lease could not be renewed.');
  },
  async trades() {
    const scope=this.scope||this.viewScope;
    if(!scope)return [];
    // Dashboard polling and export refreshes share one in-flight request per account.
    if(this.tradeFlight?.scope===scope)return this.tradeFlight.promise;
    const flight={scope,promise:call(`trades?${new URLSearchParams(scope)}`, 'GET').then(r=>r.trades)};
    this.tradeFlight=flight;
    try{const rows=await flight.promise;if(scope===(this.scope||this.viewScope)&&Array.isArray(rows))this.lastTradeSync={scope,at:Date.now(),count:rows.length};return rows}finally{if(this.tradeFlight===flight)this.tradeFlight=null}
  },
  async publish(trade) {
    if (SIM || !this.scope) return;
    if (this.scope.platform === 'binary' ? String(trade.account_id) !== this.scope.account || trade.account_type !== this.scope.environment : String(trade.accountId) !== this.scope.account || trade.env !== this.scope.environment) return;
    return call('trades', 'POST', { ...this.scope, trade });
  },
  release() {
    clearInterval(this.timer); this.timer = null;
    if (this.scope && this.controller) call('lease', 'POST', { ...this.scope, owner, release: true }).catch(() => {});
    this.controller = false; this.expiresAt = 0; this.netFails = 0; this.leaseConflict = false;
  },
};
addEventListener('pagehide', () => shared.release());

function showSyncStatus() {
  if (SIM || !shared.scope || !document.body) return;
  let bar = document.getElementById('nexus-sync-state');
  const needsPin = /Unlock Nexus again/.test(shared.lastError);
  if (shared.controller && !shared.lastError) { bar?.remove(); return; }
  const leaseStillValid = shared.controller && shared.expiresAt > Date.now();
  const message = needsPin ? 'Enter your Nexus PIN again to enable shared trades.' : leaseStillValid && shared.lastError ? `Sync heartbeat delayed (${shared.lastError}); the current lease remains valid while sync retries.` : shared.lastError ? `Trade sync unavailable: ${shared.lastError}. Automatic orders are paused.` : 'Another device controls automatic trading. You can still view and close positions here.';
  if (shared.dismissedMessage === message) { bar?.remove(); return; }
  if (!bar) {
    bar = document.createElement('aside'); bar.id = 'nexus-sync-state';
    bar.style.cssText = 'position:fixed;z-index:99980;left:50%;bottom:18px;transform:translateX(-50%);max-width:min(95vw,560px);padding:12px 16px;border:1px solid #8b754b;border-radius:12px;background:#1c1c22;color:#fafafa;box-shadow:0 12px 40px #0009;font:14px/1.4 system-ui;display:flex;align-items:center;gap:12px';
    document.body.appendChild(bar);
  }
  bar.textContent = message;
  if (needsPin) {
    const button = document.createElement('button'); button.textContent = 'Unlock sync';
    button.style.cssText = 'flex:none;border:0;border-radius:8px;padding:9px;background:#eee;color:#111;cursor:pointer';
    button.onclick = async () => {
      const { askPin } = await import('./pin-dialog.js');
      const pin = await askPin('Enter your Nexus PIN to enable shared trades on this device.');
      if (!pin) return;
      const r = await fetch('/api/account/unlock', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json', 'X-Nexus': '1' }, body: JSON.stringify({ pin }) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) { await ask(j.error || 'Could not unlock','notice'); return; }
      location.reload();
    };
    bar.appendChild(button);
  }
  const close = document.createElement('button'); close.type = 'button'; close.textContent = '×';
  close.setAttribute('aria-label', 'Dismiss sync notification');
  close.style.cssText = 'flex:none;border:0;background:transparent;color:#ddd;font-size:22px;line-height:1;padding:0 2px;cursor:pointer';
  close.onclick = () => { shared.dismissedMessage = message; bar.remove(); };
  bar.appendChild(close);
}
