// Small shared helpers.
import { fx } from './fx.js';
export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

export function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

export function money(v, { sign = false, currency = '' } = {}) {
  if (v == null || Number.isNaN(Number(v))) return '—';
  return fx.fmt(v, { sign, from: currency || 'USD' }); // USD, or KES for display when chosen (see fx.js)
}

export const pct = (v, d = 1) => (v == null || Number.isNaN(Number(v)) ? '—' : `${(Number(v) * 100).toFixed(d)}%`);
export const num = (v, d = 0) => (v == null || Number.isNaN(Number(v)) ? '—' : Number(v).toFixed(d));

export function timeHMS(ts = Date.now()) {
  return new Date(ts).toLocaleTimeString('en-GB', { hour12: false });
}

export function uid(prefix = '') {
  const a = crypto.getRandomValues(new Uint8Array(6));
  return prefix + [...a].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export class Emitter {
  constructor() { this.h = new Map(); }
  on(ev, fn) { if (!this.h.has(ev)) this.h.set(ev, new Set()); this.h.get(ev).add(fn); return () => this.h.get(ev)?.delete(fn); }
  emit(ev, data) { for (const fn of this.h.get(ev) || []) { try { fn(data); } catch (e) { console.error(e); } } }
}

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export function download(filename, text, type = 'text/csv') {
  const blob = new Blob([text], { type });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
}

export function stamp(d = new Date()) {
  const p = (x) => String(x).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}_${p(d.getHours())}${p(d.getMinutes())}`;
}

export function deviceGuess() {
  const ua = navigator.userAgent;
  if (/Android/i.test(ua)) return 'Android phone';
  if (/iPhone|iPad/i.test(ua)) return 'iPhone';
  if (/Mac/i.test(ua)) return 'Mac';
  if (/Windows/i.test(ua)) return 'Windows PC';
  return 'Computer';
}

export function maskId(id) {
  if (!id) return '—';
  const s = String(id);
  return s.length <= 6 ? s : `${s.slice(0, 3)}•••${s.slice(-3)}`;
}
