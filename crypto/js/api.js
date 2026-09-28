// Crypto panel client: all Bybit calls go through Nexus's server (keys never reach the page).
async function post(url, body) {
  const r = await fetch(url, { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json', 'X-Nexus': '1' }, body: JSON.stringify(body), signal: AbortSignal.timeout(15000) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(j.error || j.retMsg || `HTTP ${r.status}`), { status: r.status, code: j.code || j.retCode });
  return j;
}
export const bybit = (method, path, params = {}) => (window.__cryptoApi ? window.__cryptoApi(method, path, params) : post('/api/crypto/proxy', { method, path, params }));
export const jev = (state, questions, tag) => (window.__jevApi ? window.__jevApi(state, questions, tag) : post('/api/ai/jev', { state, questions, tag }));
export const status = async () => (window.__cryptoStatus ? window.__cryptoStatus() : (await fetch('/api/crypto/proxy?status=1', { cache: 'no-store' })).json());
// Link / unlink keys on this site (stored encrypted in an HttpOnly cookie in this browser only).
export const link = (body) => (window.__cryptoLink ? window.__cryptoLink(body) : post('/api/crypto/link', body));
