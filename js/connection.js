// Account connection: lists Options accounts, opens the OTP trading socket for the
// chosen demo/real account, and reconnects with a fresh OTP when it drops.
import { DerivSocket } from './ws.js';
import { Emitter, sleep } from './util.js';
import { log } from './log.js';
import * as auth from './auth.js';

export class AccountConnection extends Emitter {
  constructor() {
    super();
    this.state = 'signed_out'; // signed_out | loading | ready | connecting | connected | reconnecting | error
    this.accounts = [];
    this.kind = null;
    this.remember = false;
    this.type = localStorage.getItem('nexus.accountType') === 'real' ? 'real' : 'demo';
    this.account = null;
    this.socket = null;
    this.balance = null;
    this.currency = 'USD';
    this.retry = 0;
    this.error = null;
    this._want = false;
    this.generation = 0; // bumped on disconnect/reconnect so a stale open can't keep subscribing
  }

  setState(s, error = null) {
    this.state = s;
    this.error = error;
    this.emit('state', { state: s, error });
  }

  // Load accounts from the saved server session. Quietly signed out if none.
  async restore() {
    this.setState('loading');
    try {
      const r = await auth.getAccounts();
      this._setAccounts(r);
      return true;
    } catch (e) {
      if (e.status === 401) { this.setState('signed_out'); return false; }
      log.error('auth', `Could not load accounts: ${e.message}`);
      this.setState('error', e.message);
      return false;
    }
  }

  _setAccounts(r) {
    this.accounts = (r.accounts || []).filter((a) => a.status !== 'inactive');
    this.kind = r.kind || this.kind;
    this.remember = !!r.remember;
    log.info('auth', `${this.accounts.length} Options account(s) found`, { accounts: this.accounts.map((a) => ({ type: a.account_type, currency: a.currency })) });
    this.setState('ready');
  }

  async linkToken(token, remember) {
    this.setState('loading');
    try { this._setAccounts(await auth.linkToken(token, remember)); }
    catch (e) { this.setState('error', e.message); throw e; }
  }

  accountFor(type) { return this.accounts.find((a) => a.account_type === type) || null; }

  async connect(type = this.type) {
    const acc = this.accountFor(type);
    if (!acc) { this.setState('error', `No ${type} Options account on this Deriv login`); return false; }
    this.type = type;
    localStorage.setItem('nexus.accountType', type);
    this.account = acc;
    this.currency = acc.currency || 'USD';
    this.balance = acc.balance ?? null;
    this._want = true;
    this.retry = 0;
    return this._open();
  }

  // Still the connection we are waiting for? A disconnect or a newer open bumps the generation.
  _current(gen, sock) { return this._want && gen === this.generation && sock === this.socket; }

  async _open() {
    const gen = ++this.generation;
    this.setState(this.retry ? 'reconnecting' : 'connecting');
    try {
      const url = await auth.getOtpUrl(this.account.account_id);
      if (!this._want || gen !== this.generation) return false;
      const sock = new DerivSocket(this.type === 'real' ? 'Real' : 'Demo', url);
      sock.on('close', () => { if (this._current(gen, sock)) this._reconnect(); });
      await sock.open();
      if (!this._want || gen !== this.generation) { try { sock.close(); } catch { /* */ } return false; }
      if (this.socket && this.socket !== sock) { try { this.socket.close(); } catch { /* */ } }
      this.socket = sock;
      this.retry = 0;
      await this._afterOpen(sock, gen);
      if (!this._current(gen, sock)) { try { sock.close(); } catch { /* */ } return false; }
      this.setState('connected');
      this.emit('connected', { type: this.type, account: this.account, socket: sock });
      return true;
    } catch (e) {
      if (gen !== this.generation || !this._want) return false;
      log.error('ws', `Trading connection failed: ${e.message}`);
      if (e.status === 401) { this._want = false; this.setState('signed_out', 'Your Deriv sign-in expired. Sign in again.'); return false; }
      if (this._want) this._reconnect();
      else this.setState('error', e.message);
      return false;
    }
  }

  async _afterOpen(sock = this.socket, gen = this.generation) {
    if (!this._current(gen, sock) || !sock?.isOpen) return;
    try {
      await sock.subscribe({ balance: 1 }, (m) => {
        if (m.balance) { this.balance = Number(m.balance.balance); this.currency = m.balance.currency || this.currency; this.emit('balance', this.balance); }
      });
    } catch (e) { log.warn('ws', `Balance stream unavailable: ${e.message}`); }
    if (!this._current(gen, sock) || !sock?.isOpen) return;
    try {
      await sock.subscribe({ transaction: 1 }, (m) => { if (m.transaction) this.emit('transaction', m.transaction); });
    } catch (e) { log.warn('ws', `Transaction stream unavailable: ${e.message}`); }
  }

  async _reconnect() {
    if (this._reconnecting) return;
    this._reconnecting = true;
    const gen = ++this.generation; // the socket that dropped is no longer current
    this.emit('disconnected');
    const delay = Math.min(30000, 1000 * 2 ** this.retry) + Math.random() * 500;
    this.retry++;
    this.setState('reconnecting');
    log.warn('ws', `Trading connection lost — retrying in ${(delay / 1000).toFixed(1)}s (attempt ${this.retry})`);
    await sleep(delay);
    this._reconnecting = false;
    if (this._want && gen === this.generation) await this._open();
  }

  async switchTo(type) {
    this.disconnect();
    return this.connect(type);
  }

  disconnect() {
    this._want = false;
    this.generation++;
    const s = this.socket;
    this.socket = null;
    try { s?.close(); } catch { /* */ }
    if (this.accounts.length) this.setState('ready');
    this.emit('disconnected');
  }

  async signOut() {
    this.disconnect();
    try { await auth.logout(); } catch { /* */ }
    this.accounts = [];
    this.account = null;
    this.balance = null;
    this.setState('signed_out');
    log.info('auth', 'Signed out');
  }

  get connected() { return this.state === 'connected' && this.socket?.isOpen; }
}
