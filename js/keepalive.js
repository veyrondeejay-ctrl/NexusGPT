// Background resilience: one-tab lock, screen wake lock, and a worker heartbeat that
// detects when the browser throttles or freezes this tab.
import { Emitter } from './util.js';
import { log } from './log.js';

export class KeepAlive extends Emitter {
  constructor() {
    super();
    this.isLeader = null;
    this.wakeLock = null;
    this.wantWake = false;
    this.gaps = [];
    this.hidden = document.hidden;
  }

  async acquireTabLock() {
    if (navigator.locks?.request) {
      return new Promise((resolve) => {
        navigator.locks.request('nexus-engine', { ifAvailable: true }, (lock) => {
          this.isLeader = !!lock;
          resolve(this.isLeader);
          if (!lock) { log.warn('system', 'Nexus is already running in another tab — this tab is view-only'); return null; }
          log.info('system', 'This tab controls the Nexus engine');
          return new Promise(() => {}); // hold for the life of the tab
        });
      });
    }
    // Fallback: BroadcastChannel handshake.
    const ch = new BroadcastChannel('nexus-engine');
    return new Promise((resolve) => {
      let other = false;
      ch.onmessage = (e) => { if (e.data === 'ping') ch.postMessage('pong'); if (e.data === 'pong') other = true; };
      ch.postMessage('ping');
      setTimeout(() => { this.isLeader = !other; resolve(this.isLeader); }, 400);
    });
  }

  startHeartbeat() {
    const src = 'let t=Date.now();setInterval(()=>{const n=Date.now();postMessage(n-t);t=n;},2000);';
    let last = Date.now();
    try {
      const w = new Worker(URL.createObjectURL(new Blob([src], { type: 'text/javascript' })));
      w.onmessage = () => {
        const now = Date.now();
        const gap = now - last;
        last = now;
        if (gap > 8000) {
          this.gaps.push({ at: now, ms: gap, hidden: document.hidden });
          if (this.gaps.length > 50) this.gaps.shift();
          log.warn('system', `The browser paused Nexus for ${(gap / 1000).toFixed(0)}s${document.hidden ? ' (tab in background)' : ''}`);
        }
        this.emit('beat', now);
      };
    } catch (e) { log.warn('system', `Heartbeat worker unavailable: ${e.message}`); }
    this.watchVisibility();
  }

  watchVisibility() {
    if (this._watchingVisibility) return;
    this._watchingVisibility = true;
    document.addEventListener('visibilitychange', () => {
      this.hidden = document.hidden;
      log.debug('system', document.hidden ? 'Tab hidden' : 'Tab visible');
      if (!document.hidden && this.wantWake) this._requestWake();
      this.emit('visibility', document.hidden);
    });
  }

  get wakeSupported() { return 'wakeLock' in navigator; }

  async setKeepAwake(on) {
    this.wantWake = on;
    if (on) return this._requestWake();
    try { await this.wakeLock?.release(); } catch { /* */ }
    this.wakeLock = null;
    this.emit('wake', false);
    return false;
  }

  async _requestWake() {
    if (!this.wakeSupported || document.hidden) return false;
    if (this.wakeLock && !this.wakeLock.released) return true;
    if (this._wakeRequest) return this._wakeRequest;
    this._wakeRequest = (async () => {
      try {
        const lock = await navigator.wakeLock.request('screen');
        if (!this.wantWake) { await lock.release(); return false; }
        this.wakeLock = lock;
        lock.addEventListener('release', () => { if (this.wakeLock === lock) { this.wakeLock = null; this.emit('wake', false); } });
        log.info('system', 'Screen will stay awake while Nexus is open');
        this.emit('wake', true);
        return true;
      } catch (e) { log.warn('system', `Keep-awake refused: ${e.message}`); this.emit('wake', false); return false; }
      finally { this._wakeRequest = null; }
    })();
    return this._wakeRequest;
  }
}
