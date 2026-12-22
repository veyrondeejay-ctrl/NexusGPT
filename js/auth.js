// Browser side of sign-in. Tokens never touch page scripts: the server keeps them
// in an encrypted HttpOnly cookie. This module only starts flows and calls /api.
import { APP_ID, OAUTH_APP_ID, OAUTH_AUTHORIZE, OAUTH_SCOPE, REDIRECT_PATH, API_BASE } from './config.js';
import { log } from './log.js';
import { askPin } from './pin-dialog.js';

const b64url = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

export const redirectUri = () => `${location.origin}${REDIRECT_PATH}`;

async function api(path, { method = 'GET', body } = {}) {
  if (window.__nexusApi) return window.__nexusApi(path, { method, body }); // simulator
  let r;
  try {
    r = await fetch(API_BASE + path, {
      method, credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json', 'X-Nexus': '1' },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(['/auth/token', '/auth/pat', '/deriv/accounts'].includes(path.split('?')[0]) ? 45000 : 20000),
    });
  } catch (e) {
    if (e.name === 'TimeoutError' || e.name === 'AbortError') throw Object.assign(new Error('The Nexus server took too long to answer (Deriv may be slow). Press "Try again".'), { status: 504, code: 'Timeout' });
    throw Object.assign(new Error('Could not reach the Nexus server. Check your internet connection and press "Try again".'), { status: 0, code: 'Offline' });
  }
  let j = {};
  try { j = await r.json(); } catch { /* */ }
  if (!r.ok) throw Object.assign(new Error(j.error || `Request failed (${r.status})`), { status: r.status, code: j.code });
  return j;
}

export async function startOAuth(remember) {
  // The Sites callback uses a PIN-bound session so trade sync and Deriv account access share one identity.
  const ready = await fetch('/api/sync/ready', { credentials: 'same-origin', cache: 'no-store' });
  if (!ready.ok) {
    const pin = await askPin('Enter your Nexus PIN once to enable Deriv sign-in and shared trades on this device.');
    if (!pin) return;
    await api('/account/unlock', { method: 'POST', body: { pin } });
  }
  const verifier = b64url(crypto.getRandomValues(new Uint8Array(32)));
  const challenge = b64url(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)));
  const state = b64url(crypto.getRandomValues(new Uint8Array(16)));
  sessionStorage.setItem('nexus.pkce', JSON.stringify({ verifier, state, remember: !!remember, t: Date.now() }));
  const q = new URLSearchParams({ response_type: 'code', client_id: OAUTH_APP_ID, redirect_uri: redirectUri(), scope: OAUTH_SCOPE, state, code_challenge: challenge, code_challenge_method: 'S256' });
  log.info('auth', 'Redirecting to Deriv sign-in', { redirect_uri: redirectUri() });
  location.assign(`${OAUTH_AUTHORIZE}?${q}`);
}

// Returns true if a callback was handled (success), throws on failure, false if none.
export async function handleCallback() {
  const p = new URLSearchParams(location.search);
  if (!p.has('code') && !p.has('error')) return false;
  const clean = () => history.replaceState(null, '', location.pathname);
  if (p.has('error')) {
    clean();
    throw new Error(p.get('error_description') || p.get('error'));
  }
  let saved = {};
  try { saved = JSON.parse(sessionStorage.getItem('nexus.pkce') || '{}'); } catch { /* */ }
  if (!saved.verifier || saved.state !== p.get('state')) throw new Error('Sign-in check failed (state mismatch). Please sign in again.');
  await api('/auth/token', { method: 'POST', body: { code: p.get('code'), code_verifier: saved.verifier, redirect_uri: redirectUri(), remember: saved.remember } });
  sessionStorage.removeItem('nexus.pkce');
  clean();
  log.ok('auth', 'Signed in with Deriv', { remember: saved.remember });
  return true;
}

export async function linkToken(token, remember) {
  const r = await api('/auth/pat', { method: 'POST', body: { token, remember } });
  log.ok('auth', 'Linked with API token', { remember });
  return r;
}

export const getAccounts = () => api('/deriv/accounts');
export const getOtpUrl = (accountId) => api('/deriv/otp', { method: 'POST', body: { accountId } }).then((r) => r.url);
export const logout = () => api('/auth/logout', { method: 'POST' });
export const health = () => api('/health');
// Per-account preferences saved on the server (settings + where you left off).
export const getPrefs = () => api('/prefs');
export const savePrefs = (prefs) => api('/prefs', { method: 'POST', body: { prefs } });
// Shadow proof backup (live shadow records), saved against your Deriv login.
export const getProof = () => api('/proof');
export const saveProof = (proof) => api('/proof', { method: 'POST', body: { proof } });
// Shared tick archive (public market data), per market.
export const getTicks = (sym) => api(`/ticks?sym=${encodeURIComponent(sym)}`);
export const saveTicks = (batch) => api('/ticks', { method: 'POST', body: batch });
