// Deriv OAuth lives on the Sites origin. The Netlify token handler checks its own Host
// header, so it cannot exchange an authorization code redirected back to this Site.
const DERIV_AUTH = 'https://auth.deriv.com/oauth2/token';
const DERIV_API = 'https://api.derivws.com';
const DERIV_APP = '347DaO3F6bSt59XyHp7JP'; // OAuth client_id
const DERIV_COOKIE = 'nexus_deriv_oauth';
const enc64 = bytes => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const dec64 = s => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - s.length % 4) % 4)), x => x.charCodeAt(0));
async function authKey(secret) {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`nexus-deriv-oauth|${secret}`));
  return crypto.subtle.importKey('raw', bytes, 'AES-GCM', false, ['encrypt', 'decrypt']);
}
async function sealOAuth(session, secret) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const raw = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await authKey(secret), new TextEncoder().encode(JSON.stringify(session)));
  return enc64(new Uint8Array([...iv, ...new Uint8Array(raw)]));
}
async function readOAuth(request, secret) {
  const raw = cookie(request, DERIV_COOKIE); if (!raw || !secret) return null;
  try {
    const b = dec64(raw), plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: b.slice(0, 12) }, await authKey(secret), b.slice(12));
    return JSON.parse(new TextDecoder().decode(plain));
  } catch { return null; }
}
function sessionCookie(value, remember = false) { return `${DERIV_COOKIE}=${value}; Path=/; HttpOnly; Secure; SameSite=Lax${!value ? '; Max-Age=0' : remember ? '; Max-Age=2592000' : ''}`; }
function withAuthCookie(response, value, remember) {
  const headers = new Headers(response.headers); headers.append('Set-Cookie', sessionCookie(value, remember));
  return new Response(response.body, { status: response.status, headers });
}
async function derivCall(session, secret, path, method = 'GET') {
  let s = session, changed = false;
  if (s.exp && s.exp < Date.now() + 60000 && s.rt) {
    const r = await fetch(DERIV_AUTH, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ grant_type: 'refresh_token', refresh_token: s.rt, client_id: DERIV_APP }), signal: AbortSignal.timeout(10000) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || !j.access_token) return { status: 401, json: { error: 'Deriv sign-in expired. Sign in again.' }, session: s, changed: false };
    s = { ...s, at: j.access_token, rt: j.refresh_token || s.rt, exp: Date.now() + (Number(j.expires_in) || 3600) * 1000 }; changed = true;
  }
  const r = await fetch(`${DERIV_API}${path}`, { method, headers: { Authorization: `Bearer ${s.at}` }, signal: AbortSignal.timeout(10000) });
  return { status: r.status, json: await r.json().catch(() => ({})), session: s, changed };
}
async function oauthResponse(request, env, url) {
  const path = url.pathname;
  if (!['/api/auth/token', '/api/auth/logout', '/api/deriv/accounts', '/api/deriv/otp', '/api/prefs', '/api/proof'].includes(path)) return null;
  const existing = await readOAuth(request, env.NEXUS_SYNC_SECRET);
  if (!existing && path !== '/api/auth/token') return null; // PAT sessions keep using the original backend
  if (!env.NEXUS_SYNC_SECRET || !env.DB) return secureJson({ error: 'Deriv sign-in is temporarily unavailable' }, 503);
  if (request.method !== 'GET' && (request.headers.get('X-Nexus') !== '1' || request.headers.get('origin') && request.headers.get('origin') !== url.origin)) return secureJson({ error: 'Invalid request' }, 403);
  let scope;
  try { scope = await syncIdentity(request, env); } catch { return secureJson({ error: 'Account check unavailable' }, 503); }
  if (!scope) return secureJson({ error: 'Unlock Nexus with your PIN again before signing in to Deriv', code: 'SyncLoginRequired' }, 401);
  try {
    if (path === '/api/auth/token') {
      if (request.method !== 'POST') return secureJson({ error: 'Method not allowed' }, 405);
      const { code, code_verifier, redirect_uri, remember } = await request.json();
      if (redirect_uri !== `${url.origin}/` || !/^[A-Za-z0-9._~-]{43,128}$/.test(code_verifier || '') || typeof code !== 'string' || code.length > 300) return secureJson({ error: 'Invalid sign-in callback' }, 400);
      const res = await fetch(DERIV_AUTH, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ grant_type: 'authorization_code', client_id: DERIV_APP, code, redirect_uri, code_verifier }), signal: AbortSignal.timeout(10000) });
      const j = await res.json().catch(() => ({}));
      if (!res.ok || !j.access_token) return secureJson({ error: j.error_description || j.error || 'Deriv rejected the sign-in code', code: j.error || 'TokenExchange' }, 400);
      const session = { at: j.access_token, rt: j.refresh_token || null, exp: Date.now() + (Number(j.expires_in) || 3600) * 1000, remember: !!remember };
      const accounts = await derivCall(session, env.NEXUS_SYNC_SECRET, '/trading/v1/options/accounts');
      if (accounts.status !== 200) return secureJson({ error: 'Deriv signed in, but the Options accounts could not be loaded' }, 502);
      const ids = (accounts.json.data || []).map(a => String(a.account_id || '')).filter(Boolean).sort();
      const anchor = ids.find(id => /^VR/i.test(id)) || ids[0];
      if (!anchor) return secureJson({ error: 'No Deriv Options account on this login' }, 403);
      const current = await env.DB.prepare('SELECT anchor FROM deriv_binding WHERE scope=?').bind(scope).first();
      const pinStatus = await fetch(`${UPSTREAM}/api/account/status`, { headers: { Cookie: upstreamCookies(request) } }).then(r => r.json());
      if (current && current.anchor !== anchor && !pinStatus.admin) return secureJson({ error: 'This Nexus PIN is already linked to a different Deriv account' }, 403);
      if (!pinStatus.admin) {
        const prior = await apiResponse(request, new URL('/api/deriv/accounts', url.origin));
        if (prior.ok) {
          const oldIds = ((await prior.json()).accounts || []).map(a => String(a.account_id || '')).filter(Boolean).sort();
          const oldAnchor = oldIds.find(id => /^VR/i.test(id)) || oldIds[0];
          if (oldAnchor && oldAnchor !== anchor) return secureJson({ error: 'This Nexus PIN is already linked to a different Deriv account' }, 403);
        }
      }
      if (!current) {
        await env.DB.prepare('INSERT OR IGNORE INTO deriv_binding (scope,anchor) VALUES (?,?)').bind(scope, anchor).run();
        const bound = await env.DB.prepare('SELECT anchor FROM deriv_binding WHERE scope=?').bind(scope).first();
        if (bound?.anchor !== anchor && !pinStatus.admin) return secureJson({ error: 'This Nexus PIN is already linked to a different Deriv account' }, 403);
      }
      return withAuthCookie(secureJson({ ok: true, kind: 'oauth', remember: !!remember }), await sealOAuth(session, env.NEXUS_SYNC_SECRET), !!remember);
    }
    if (path === '/api/auth/logout') {
      if (request.method !== 'POST') return secureJson({ error: 'Method not allowed' }, 405);
      return withAuthCookie(secureJson({ ok: true }), '', false);
    }
    if (!existing) return null;
    if (path === '/api/prefs' || path === '/api/proof') {
      const kind = path.slice(5), limit = kind === 'proof' ? 3 * 1024 * 1024 : 25000;
      if (request.method === 'GET') {
        const row = await env.DB.prepare('SELECT payload,updated_at FROM deriv_state WHERE scope=? AND kind=?').bind(scope, kind).first();
        return secureJson({ ok: true, persistent: true, [kind]: row ? JSON.parse(row.payload) : null, savedAt: row?.updated_at || 0 });
      }
      if (request.method !== 'POST') return secureJson({ error: 'Method not allowed' }, 405);
      const body = await request.text(); if (body.length > limit) return secureJson({ error: 'Record too large' }, 413);
      const value = JSON.parse(body)[kind]; if (!value || typeof value !== 'object') return secureJson({ error: 'Invalid record' }, 400);
      const savedAt = Date.now();
      await env.DB.prepare('INSERT INTO deriv_state(scope,kind,payload,updated_at) VALUES(?,?,?,?) ON CONFLICT(scope,kind) DO UPDATE SET payload=excluded.payload,updated_at=excluded.updated_at').bind(scope, kind, JSON.stringify(value), savedAt).run();
      return secureJson({ ok: true, savedAt, persistent: true });
    }
    if (path === '/api/deriv/accounts' && request.method === 'GET') {
      const r = await derivCall(existing, env.NEXUS_SYNC_SECRET, '/trading/v1/options/accounts');
      const response = secureJson(r.status === 200 ? { ok: true, kind: 'oauth', remember: !!existing.remember, accounts: r.json.data || [] } : { error: r.json?.errors?.[0]?.message || r.json.error || 'Deriv login expired' }, r.status);
      return r.changed ? withAuthCookie(response, await sealOAuth(r.session, env.NEXUS_SYNC_SECRET), existing.remember) : response;
    }
    if (path === '/api/deriv/otp' && request.method === 'POST') {
      const { accountId } = await request.json();
      if (!/^[A-Za-z0-9_-]{2,40}$/.test(accountId || '')) return secureJson({ error: 'Invalid account' }, 400);
      const accounts = await derivCall(existing, env.NEXUS_SYNC_SECRET, '/trading/v1/options/accounts');
      if (accounts.status !== 200 || !(accounts.json.data || []).some(a => a.account_id === accountId)) return secureJson({ error: 'Deriv account unavailable' }, 403);
      const r = await derivCall(accounts.session, env.NEXUS_SYNC_SECRET, `/trading/v1/options/accounts/${encodeURIComponent(accountId)}/otp`, 'POST');
      const ws = r.json.data?.url;
      const response = secureJson(r.status === 200 && typeof ws === 'string' && ws.startsWith('wss://api.derivws.com/') ? { ok: true, url: ws } : { error: r.json?.errors?.[0]?.message || 'Could not connect to Deriv account' }, r.status === 200 && !ws ? 502 : r.status);
      return accounts.changed ? withAuthCookie(response, await sealOAuth(accounts.session, env.NEXUS_SYNC_SECRET), existing.remember) : response;
    }
  } catch (e) { console.error('[nexus-oauth] request failed', e); return secureJson({ error: e.name === 'TimeoutError' ? 'Deriv timed out' : 'Deriv sign-in unavailable' }, e.name === 'TimeoutError' ? 504 : 502); }
  return secureJson({ error: 'Method not allowed' }, 405);
}
