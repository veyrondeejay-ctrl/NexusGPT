// Server-side calls to the Deriv REST API with automatic OAuth refresh.
export const APP_ID = '34ev3fQ2Pzu1MnaQtHvuf'; // Deriv-App-ID for API-token (PAT) links
export const OAUTH_APP_ID = '347DaO3F6bSt59XyHp7JP'; // OAuth client_id for "Sign in with Deriv"
export const API = 'https://api.derivws.com';
export const TOKEN_URL = 'https://auth.deriv.com/oauth2/token';
export const DERIV_TIMEOUT_MS = 20_000;
const RETRY_DELAY_MS = 250;
const timeoutError = () => Object.assign(new Error(`Deriv did not respond within ${DERIV_TIMEOUT_MS / 1000}s. Try again in a moment.`), { status: 504, code: 'DerivTimeout' });

// Bound each outbound call. Retry one timed-out GET only; never replay a POST that might
// create an OTP or otherwise have side effects. The delay is async and does not block Node.
export async function timedFetch(url, opts = {}, timeoutMs = DERIV_TIMEOUT_MS) {
  const method = String(opts.method || 'GET').toUpperCase();
  const attempts = method === 'GET' ? 2 : 1;
  for (let attempt = 0; attempt < attempts; attempt++) {
    const timeout = AbortSignal.timeout(timeoutMs);
    const signal = opts.signal ? AbortSignal.any([opts.signal, timeout]) : timeout;
    try { return await fetch(url, { ...opts, signal }); }
    catch (e) {
      const timedOut = e.name === 'TimeoutError' || e.name === 'AbortError';
      if (timedOut && attempt + 1 < attempts && !opts.signal?.aborted) {
        await new Promise((resolve) => setTimeout(resolve, RETRY_DELAY_MS));
        continue;
      }
      if (timedOut) throw timeoutError();
      throw Object.assign(new Error(`Could not reach Deriv: ${e.message}`), { status: 502, code: 'DerivUnreachable' });
    }
  }
  throw timeoutError();
}

export async function refreshOAuth(session) {
  if (session.kind !== 'oauth' || !session.rt) return null;
  const body = new URLSearchParams({ grant_type: 'refresh_token', refresh_token: session.rt, client_id: OAUTH_APP_ID });
  let r;
  try { r = await timedFetch(TOKEN_URL, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body }); } catch { return null; }
  const j = await r.json().catch(() => ({}));
  if (!r.ok || !j.access_token) return null;
  return { ...session, at: j.access_token, rt: j.refresh_token || session.rt, exp: j.expires_in ? Date.now() + j.expires_in * 1000 : null };
}

function headersFor(session, hasBody) {
  const h = { Authorization: `Bearer ${session.at}` };
  if (session.kind === 'pat') h['Deriv-App-ID'] = session.appId || APP_ID;
  if (hasBody) h['Content-Type'] = 'application/json';
  return h;
}

// Returns { status, json, session } — session is the (possibly refreshed) session to persist, or null if unchanged.
export async function callDeriv(session, method, path, body) {
  let s = session;
  let refreshed = null;
  if (s.kind === 'oauth' && s.exp && s.exp - Date.now() < 60_000) {
    const n = await refreshOAuth(s);
    if (n) { s = n; refreshed = n; }
  }
  const doFetch = () => timedFetch(API + path, { method, headers: headersFor(s, !!body), body: body ? JSON.stringify(body) : undefined });
  let r = await doFetch();
  if (r.status === 401 && s.kind === 'oauth') {
    const n = await refreshOAuth(s);
    if (n) { s = n; refreshed = n; r = await doFetch(); }
  }
  const json = await r.json().catch(() => ({}));
  return { status: r.status, json, session: refreshed };
}

export function derivErrorMessage(json, status) {
  const e = json?.errors?.[0];
  if (e?.message) return e.message;
  if (status === 401) return 'Deriv rejected this token. Make sure it is a new-style token created at home.deriv.com/dashboard/profile/api-tokens (Read + Trade), copied in full with no spaces.';
  if (status === 403) return 'This token is missing the "trade" permission.';
  return `Deriv returned status ${status}`;
}

// Short, masked label for a Deriv login (for the admin's list of captured accounts), e.g. "VRTC…521 · CR…812".
export function derivLabel(accounts) {
  const ids = (accounts || []).map((a) => String(a.account_id || '')).filter(Boolean);
  const m = (s) => (s.length > 7 ? `${s.slice(0, 4)}…${s.slice(-3)}` : s);
  return ids.slice(0, 2).map(m).join(' · ') || 'Deriv account';
}
