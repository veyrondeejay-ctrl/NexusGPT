// Keeps Nexus Deriv the way you left it — settings, page, demo/real, Turbo, and whether automation was running —
// saved against your Deriv login on the server, so a refresh, another browser or tomorrow all come back the same.
import { getPrefs, savePrefs } from './auth.js';
import { log } from './log.js';

const STAMP = 'nexus.settings.savedAt';
const DEVICE_ONLY = ['deviceLabel'];

export class Prefs {
  constructor({ settings, conn, engine }) {
    Object.assign(this, { settings, conn, engine });
    this.active = false; this.timer = null; this.persistent = null; this.lastSaved = 0; this.error = null; this.applying = false;
  }
  page() { return (location.hash || '#dashboard').slice(1).split('?')[0] || 'dashboard'; }
  snapshot() {
    const settings = { ...this.settings.get() };
    for (const k of DEVICE_ONLY) delete settings[k];
    return { v: 1, settings, accountType: this.conn.type, page: this.page(), running: !!this.engine.running };
  }
  // Call once signed in, before connecting. Returns the saved "left off" state (or null).
  async restore() {
    let r;
    try { r = await getPrefs(); } catch (e) { this.error = e.message; log.warn('prefs', `Saved preferences unavailable: ${e.message}`); return null; }
    this.active = true; this.persistent = r.persistent !== false;
    const localAt = Number(localStorage.getItem(STAMP) || 0);
    const p = r.prefs;
    if (p && r.savedAt >= localAt) {
      this.applying = true;
      try { if (p.settings) { const { rev, ...rest } = p.settings; this.settings.update(rest); } } finally { this.applying = false; } // keep this device's migration level
      if (p.accountType === 'real' || p.accountType === 'demo') localStorage.setItem('nexus.accountType', p.accountType);
      localStorage.setItem(STAMP, String(r.savedAt));
      log.info('prefs', `Restored your settings from ${new Date(r.savedAt).toLocaleString('en-GB', { hour12: false })}`);
    } else if (!p) this.schedule(0); // first time on this account: save what this browser has
    else this.schedule(0); // this browser has newer changes: push them up
    return p || null;
  }
  schedule(ms = 1500) {
    if (!this.active || this.applying) return;
    localStorage.setItem(STAMP, String(Date.now()));
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.save(), ms);
  }
  async save() {
    try { const r = await savePrefs(this.snapshot()); this.lastSaved = r.savedAt || Date.now(); this.persistent = r.persistent !== false; this.error = null; localStorage.setItem(STAMP, String(this.lastSaved)); }
    catch (e) { this.error = e.message; log.warn('prefs', `Couldn't save preferences: ${e.message}`); }
  }
}
