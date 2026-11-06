// Account-scoped trade ledger and a short server lease for one automated controller.
// Broker positions remain authoritative. A failed lease check always blocks automatic orders.
const SIM = new URLSearchParams(location.search).has('sim');
const owner = (() => { try { let id = sessionStorage.getItem('nexus.controller'); if (!id) sessionStorage.setItem('nexus.controller', id = crypto.randomUUID()); return id; } catch { return crypto.randomUUID(); } })();
const call = async (path, method, body) => {
  const r = await fetch(`/api/sync/${path}`, { method, credentials: 'same-origin', headers: { 'Content-Type': 'application/json', 'X-Nexus': '1' }, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(10000), cache: 'no-store' });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(data.error || 'Trade sync unavailable'), { status: r.status, code: data.code });
  return data;
};
export const shared = {
  scope: null, controller: false, expiresAt: 0, lastError: '', timer: null, onLost: null, onControl: null, control: null, statusSnapshot: null, limitsSnapshot: null,
  async bind(platform, account, environment) {
    if (SIM || !account) return;
    const next = { platform, account: String(account), environment };
    if (JSON.stringify(next) === JSON.stringify(this.scope)) return;
    this.release(); this.scope = next;
    this.timer = setInterval(() => this.renew().catch(() => {}), 6000);
    await this.renew();
    if (this.limitsSnapshot && platform === 'binary' && !this.control?.limits) {
      try { await this.setLimits(this.limitsSnapshot()); }
      catch (e) { this.lastError = e.message; showSyncStatus(); }
    }
    showSyncStatus();
  },
  async renew() {
    if (!this.scope || SIM) return false;
    try {
      const control = await call(`control?${new URLSearchParams(this.scope)}`, 'GET');
      const r = await call('lease', 'POST', { ...this.scope, owner });
      const was = this.controller;
      this.controller = r.controller; this.expiresAt = r.expiresAt || 0; this.lastError = r.reason ? `Trading closed for today (${r.reason.replaceAll('_', ' ')})` : '';
      this.control = control;
      if (was && !this.controller) this.onLost?.();
      this.onControl?.(control, this.controller);
      if (this.controller && this.statusSnapshot) this.publishStatus(this.statusSnapshot()).catch(() => {});
      showSyncStatus();
      return this.controller && control.desiredRunning !== false && !control.day?.stoppedForDay;
    } catch (e) {
      const was = this.controller;
      this.controller = false; this.expiresAt = 0; this.lastError = e.message;
      if (was) this.onLost?.();
      showSyncStatus();
      return false;
    }
  },
  async assert() {
    if (SIM) return true;
    if (!this.scope || !(await this.renew())) throw new Error(this.lastError || (this.control?.desiredRunning === false ? 'Trading was stopped from another device.' : 'Automation is active on another device. This device is view only.'));
    return true;
  },
  async setDesired(desiredRunning) {
    if (SIM || !this.scope) return;
    this.control = await call('control', 'POST', { ...this.scope, desiredRunning: !!desiredRunning });
    this.onControl?.(this.control, this.controller);
    showSyncStatus();
    return this.control;
  },
  async setLimits(limits) {
    if (SIM || !this.scope || this.scope.platform !== 'binary') return;
    this.control = await call('control', 'POST', { ...this.scope, limits });
    showSyncStatus();
    return this.control;
  },
  async publishStatus(status) {
    if (SIM || !this.scope || !this.controller) return;
    return call('control', 'POST', { ...this.scope, owner, status });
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
    this.controller = false; this.expiresAt = 0;
  },
};
addEventListener('pagehide', () => shared.release());

function showSyncStatus() {
  if (SIM || !shared.scope || !document.body) return;
  showControlPanel();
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
      const pin = prompt('Enter your Nexus PIN to enable shared trades on this device');
      if (!pin) return;
      const r = await fetch('/api/account/unlock', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json', 'X-Nexus': '1' }, body: JSON.stringify({ pin }) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) { alert(j.error || 'Could not unlock'); return; }
      location.reload();
    };
    bar.appendChild(button);
  }
}

function showControlPanel() {
  let panel = document.getElementById('nexus-control-state');
  if (!panel) {
    panel = document.createElement('aside'); panel.id = 'nexus-control-state';
    panel.style.cssText = 'position:fixed;z-index:99960;top:74px;right:12px;width:min(310px,calc(100vw - 24px));padding:10px 12px;border:1px solid #6d695d;border-radius:12px;background:#1c1c22;color:#fafafa;box-shadow:0 12px 30px #0008;font:13px/1.4 system-ui';
    document.body.appendChild(panel);
  }
  const c = shared.control || {}, s = c.status || {};
  const live = shared.scope.environment === 'real' || shared.scope.environment === 'live';
  const state = !c.controllerOnline ? (c.desiredRunning ? 'Start requested · waiting for engine' : 'No active engine')
    : s.running ? 'Trading active' : c.desiredRunning ? 'Starting' : 'Watching markets';
  const day = c.day;
  const age = c.heartbeatAt ? Math.round((Date.now() - c.heartbeatAt) / 1000) : null;
  const pl = Number(s.sessionPL ?? s.dayPL);
  panel.replaceChildren();
  const title = document.createElement('strong'); title.textContent = `${shared.scope.platform === 'binary' ? 'Deriv' : shared.scope.platform === 'capital' ? 'Capital.com' : 'Crypto'} · ${live ? 'LIVE' : 'DEMO'}`;
  const line = document.createElement('div'); line.textContent = `${day?.stoppedForDay ? 'Closed for today' : state}${Number.isFinite(s.open) ? ` · ${s.open} open` : ''}${day ? ` · today ${day.pl >= 0 ? '+' : ''}${day.pl.toFixed(2)} / +${day.target} · ${day.placed}/${day.maxTrades} trades` : Number.isFinite(pl) ? ` · P/L ${pl >= 0 ? '+' : ''}${pl.toFixed(2)}` : ''}${age != null && age < 120 ? ` · updated ${age}s ago` : ''}`;
  line.style.cssText = 'margin:4px 0 8px;color:#d8d6ce';
  const actions = document.createElement('div'); actions.style.cssText = 'display:flex;gap:8px';
  for (const [label, desired] of [['Start', true], ['Stop', false]]) {
    const button = document.createElement('button'); button.type = 'button'; button.textContent = label;
    button.style.cssText = `flex:1;border:0;border-radius:7px;padding:7px 10px;color:#fff;background:${desired ? '#286f54' : '#753b3b'};cursor:pointer`;
    button.disabled = c.desiredRunning === desired || (desired && day?.stoppedForDay);
    button.onclick = async () => {
      if (desired && live && !confirm(`Start automatic LIVE trades on this ${shared.scope.platform} account?`)) return;
      button.disabled = true;
      try { await shared.setDesired(desired); await shared.renew(); }
      catch (e) { alert(`Nexus control failed: ${e.message}`); button.disabled = false; }
    };
    actions.appendChild(button);
  }
  panel.append(title, line, actions);
}
