// Account-scoped trade ledger and a short server lease for one automated controller.
// Broker positions remain authoritative. A failed lease check always blocks automatic orders.
const SIM = new URLSearchParams(location.search).has('sim');
const owner = (() => { try { let id = sessionStorage.getItem('nexus.controller'); if (!id) sessionStorage.setItem('nexus.controller', id = crypto.randomUUID()); return id; } catch { return crypto.randomUUID(); } })();
const call = async (path, method, body) => {
  const r = await fetch(`/api/sync/${path}`, { method, credentials: 'same-origin', headers: { 'Content-Type': 'application/json', 'X-Nexus': '1' }, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(25000), cache: 'no-store' });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(data.error || 'Trade sync unavailable'), { status: r.status, code: data.code });
  return data;
};
export const shared = {
  scope: null, controller: false, expiresAt: 0, lastError: '', timer: null, onLost: null, netFails: 0,
  async bind(platform, account, environment) {
    // A view-only browser tab must not acquire the shared lease and evict the elected engine tab.
    if (SIM || !account || window.nexus?.keep?.isLeader === false) return;
    const next = { platform, account: String(account), environment };
    if (JSON.stringify(next) === JSON.stringify(this.scope)) return;
    this.release(); this.scope = next;
    await this.renew();
    showSyncStatus();
    this.timer = setInterval(() => this.renew().catch(() => {}), 6000);
  },
  async renew() {
    if (!this.scope || SIM) return false;
    try {
      const r = await call('lease', 'POST', { ...this.scope, owner });
      this.netFails = 0;
      const was = this.controller;
      this.controller = r.controller; this.expiresAt = r.expiresAt || 0; this.lastError = '';
      if (was && !this.controller) this.onLost?.();
      showSyncStatus();
      return this.controller;
    } catch (e) {
      const was = this.controller;
      // A network blip ("Failed to fetch") is not another device taking the lease. Ride out a
      // couple of failed renewals before declaring sync lost — otherwise one dropped request
      // would stop automatic trading for the rest of the session.
      this.netFails = (this.netFails || 0) + 1;
      if (this.netFails >= 2) {
        this.controller = false; this.expiresAt = 0; this.lastError = e.message;
        if (was) this.onLost?.();
      }
      showSyncStatus();
      return false;
    }
  },
  async assert() {
    if (SIM) return true;
    if (!this.scope) throw new Error('Automation is active on another device. This device is view only.');
    await this.renew();
    if (this.controller) return true;
    // Transient network failure: the last known lease is still valid, so trading may continue.
    if (this.netFails > 0 && this.netFails < 2) return true;
    throw new Error(this.lastError || 'Automation is active on another device. This device is view only.');
  },
  async trades() { return this.scope ? (await call(`trades?${new URLSearchParams(this.scope)}`, 'GET')).trades : []; },
  async publish(trade) {
    if (SIM || !this.scope) return;
    if (this.scope.platform === 'binary' ? String(trade.account_id) !== this.scope.account || trade.account_type !== this.scope.environment : String(trade.accountId) !== this.scope.account || trade.env !== this.scope.environment) return;
    return call('trades', 'POST', { ...this.scope, trade });
  },
  release() {
    clearInterval(this.timer); this.timer = null;
    if (this.scope && this.controller) call('lease', 'POST', { ...this.scope, owner, release: true }).catch(() => {});
    this.controller = false; this.expiresAt = 0; this.netFails = 0;
  },
};
addEventListener('pagehide', () => shared.release());

function showSyncStatus() {
  if (SIM || !shared.scope || !document.body) return;
  let bar = document.getElementById('nexus-sync-state');
  const needsPin = /Unlock Nexus again/.test(shared.lastError);
  if (shared.controller && !shared.lastError) { bar?.remove(); return; }
  if (!bar) {
    bar = document.createElement('aside'); bar.id = 'nexus-sync-state';
    bar.style.cssText = 'position:fixed;z-index:99980;left:50%;bottom:18px;transform:translateX(-50%);max-width:min(95vw,560px);padding:12px 16px;border:1px solid #8b754b;border-radius:12px;background:#1c1c22;color:#fafafa;box-shadow:0 12px 40px #0009;font:14px/1.4 system-ui;display:flex;align-items:center;gap:12px';
    document.body.appendChild(bar);
  }
  bar.textContent = needsPin ? 'Enter your Nexus PIN again to enable shared trades.' : shared.lastError ? `Trade sync unavailable: ${shared.lastError}. Automatic orders are paused.` : 'Another device controls automatic trading. You can still view and close positions here.';
  if (needsPin) {
    const button = document.createElement('button'); button.textContent = 'Unlock sync';
    button.style.cssText = 'flex:none;border:0;border-radius:8px;padding:9px;background:#eee;color:#111;cursor:pointer';
    button.onclick = async () => {
      const { askPin } = await import('./pin-dialog.js');
      const pin = await askPin('Enter your Nexus PIN to enable shared trades on this device.');
      if (!pin) return;
      const r = await fetch('/api/account/unlock', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json', 'X-Nexus': '1' }, body: JSON.stringify({ pin }) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) { alert(j.error || 'Could not unlock'); return; }
      location.reload();
    };
    bar.appendChild(button);
  }
}
