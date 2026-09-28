// Nexus Sites gateway. The browser and its PIN cookies use this Site's origin.
// The existing Netlify API remains the authority for PIN records and account vaults.
const UPSTREAM = 'https://nexustraderbyprompt.netlify.app';
const cached = new Map();
const allowedCookie = /^nexus_(?:a|s|c|x)\d$/;
const SYNC_COOKIE = 'nexus_sync';
const encoder = new TextEncoder();
const secureJson = (body, status = 200) => Response.json(body, { status, headers: { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' } });
const hex = (bytes) => Array.from(new Uint8Array(bytes), b => b.toString(16).padStart(2, '0')).join('');
async function mac(secret, data) {
  const key = await crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return hex(await crypto.subtle.sign('HMAC', key, encoder.encode(data)));
}
function cookie(request, name) { return (request.headers.get('cookie') || '').split(';').map(x => x.trim()).find(x => x.startsWith(name + '='))?.slice(name.length + 1) || ''; }
function upstreamCookies(request) { return (request.headers.get('cookie') || '').split(';').map(x => x.trim()).filter(x => allowedCookie.test(x.split('=')[0])).join('; '); }
async function syncIdentity(request, env) {
  if (!env.NEXUS_SYNC_SECRET || !env.DB) return null;
  const raw = cookie(request, SYNC_COOKIE), [scope, expires, signature] = raw.split('.');
  if (!/^[a-f0-9]{64}$/.test(scope || '') || !/^\d{13}$/.test(expires || '') || Date.now() > Number(expires)) return null;
  const expected = await mac(env.NEXUS_SYNC_SECRET, `${scope}.${expires}`);
  if (signature !== expected) return null;
  const jar = upstreamCookies(request);
  if (!jar) return null;
  const r = await fetch(`${UPSTREAM}/api/account/status`, { headers: { Cookie: jar }, signal: AbortSignal.timeout(8000) });
  const state = await r.json().catch(() => ({}));
  return r.ok && state.unlocked && !state.demo ? scope : null;
}
async function syncResponse(request, env, url) {
  if (!env.DB) return secureJson({ error: 'Shared trades are not available' }, 503);
  if (request.method !== 'GET' && request.headers.get('X-Nexus') !== '1') return secureJson({ error: 'Invalid request' }, 403);
  if (request.method !== 'GET' && request.headers.get('origin') && request.headers.get('origin') !== url.origin) return secureJson({ error: 'Origin mismatch' }, 403);
  let scope;
  try { scope = await syncIdentity(request, env); } catch { return secureJson({ error: 'Account check unavailable' }, 503); }
  if (!scope) return secureJson({ error: 'Unlock Nexus again to enable trade sync on this device', code: 'SyncLoginRequired' }, 401);
  if (url.pathname === '/api/sync/ready' && request.method === 'GET') return secureJson({ ok: true });
  let input = {};
  if (request.method === 'GET') input = Object.fromEntries(url.searchParams);
  else { if (Number(request.headers.get('content-length') || 0) > 18000) return secureJson({ error: 'Request too large' }, 413); try { input = JSON.parse(await request.text()); } catch { return secureJson({ error: 'Invalid JSON' }, 400); } }
  const { platform, account, environment } = input;
  if (!['binary', 'capital', 'crypto'].includes(platform) || !/^[a-zA-Z0-9._:-]{2,100}$/.test(account || '') || !['demo', 'real', 'live'].includes(environment)) return secureJson({ error: 'Invalid account scope' }, 400);
  const args = [scope, platform, account, environment], db = env.DB, now = Date.now();
  try {
    if (url.pathname === '/api/sync/trades' && request.method === 'GET') {
      const rows = await db.prepare('SELECT payload FROM shared_trades WHERE scope=? AND platform=? AND account=? AND environment=? ORDER BY updated_at DESC LIMIT 1000').bind(...args).all();
      return secureJson({ trades: rows.results.map(x => JSON.parse(x.payload)) });
    }
    if (url.pathname === '/api/sync/trades' && request.method === 'POST') {
      const trade = input.trade;
      if (!trade || !/^[\w-]{2,100}$/.test(String(trade.id || '')) || JSON.stringify(trade).length > 12000 || !['open', 'closed', 'pending'].includes(trade.status)) return secureJson({ error: 'Invalid trade' }, 400);
      await db.prepare('INSERT INTO shared_trades (scope,platform,account,environment,id,status,payload,updated_at) VALUES (?,?,?,?,?,?,?,?) ON CONFLICT(scope,platform,account,environment,id) DO UPDATE SET status=excluded.status,payload=excluded.payload,updated_at=excluded.updated_at WHERE shared_trades.status!=\'closed\' OR excluded.status=\'closed\'').bind(...args, String(trade.id), trade.status, JSON.stringify(trade), now).run();
      return secureJson({ ok: true });
    }
    if (url.pathname === '/api/sync/lease' && request.method === 'POST') {
      const owner = String(input.owner || ''); if (!/^[a-f0-9-]{36}$/.test(owner)) return secureJson({ error: 'Invalid device' }, 400);
      if (input.release) {
        await db.prepare('DELETE FROM controllers WHERE scope=? AND platform=? AND account=? AND environment=? AND owner=?').bind(...args, owner).run();
        return secureJson({ controller: false });
      }
      const until = now + 18000;
      const result = await db.prepare('INSERT INTO controllers (scope,platform,account,environment,owner,expires_at) VALUES (?,?,?,?,?,?) ON CONFLICT(scope,platform,account,environment) DO UPDATE SET owner=excluded.owner,expires_at=excluded.expires_at WHERE controllers.expires_at < ? OR controllers.owner=excluded.owner').bind(...args, owner, until, now).run();
      return secureJson({ controller: !!result.meta.changes, expiresAt: result.meta.changes ? until : null });
    }
  } catch (e) { console.error('[nexus-sync] storage failed', e); return secureJson({ error: 'Shared trade service unavailable' }, 503); }
  return secureJson({ error: 'Method not allowed' }, 405);
}

async function unlockResponse(request, env, url) {
  if (!env.NEXUS_SYNC_SECRET) return apiResponse(request, url);
  const body = await request.clone().json().catch(() => ({}));
  const upstream = await apiResponse(request, url);
  if (!upstream.ok || !/^\d{4,8}$/.test(String(body.pin || ''))) return upstream;
  const result = await upstream.clone().json().catch(() => ({}));
  if (!result.ok || result.demo) return upstream;
  const scope = await mac(env.NEXUS_SYNC_SECRET, `nexus-sync-pin|${body.pin}`);
  const expires = String(Date.now() + 3 * 864e5);
  const signature = await mac(env.NEXUS_SYNC_SECRET, `${scope}.${expires}`);
  const headers = new Headers(upstream.headers);
  headers.append('Set-Cookie', `${SYNC_COOKIE}=${scope}.${expires}.${signature}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=259200`);
  return new Response(upstream.body, { status: upstream.status, headers });
}

function asset(pathname) {
  if (pathname === '/') return '/index.html';
  if (pathname.endsWith('/')) return pathname + 'index.html';
  return pathname;
}

function publicResponse(request, pathname) {
  const key = asset(pathname);
  const entry = ASSETS[key];
  if (!entry) return new Response('Not found', { status: 404 });
  let bytes = cached.get(key);
  if (!bytes) {
    const bin = atob(entry[1]);
    bytes = Uint8Array.from(bin, c => c.charCodeAt(0));
    cached.set(key, bytes);
  }
  return new Response(request.method === 'HEAD' ? null : bytes, {
    headers: {
      'Content-Type': entry[0],
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'same-origin',
      'X-Frame-Options': 'DENY',
      'Cache-Control': /\.(?:html|js)$/.test(key) ? 'no-cache' : 'public, max-age=3600',
    },
  });
}

async function apiResponse(request, url) {
  const headers = new Headers();
  for (const name of ['accept', 'content-type', 'x-nexus', 'if-none-match']) {
    const value = request.headers.get(name);
    if (value) headers.set(name, value);
  }
  const jar = upstreamCookies(request);
  if (jar) headers.set('cookie', jar);
  const target = new URL(url.pathname + url.search, UPSTREAM);
  try {
    const upstream = await fetch(target, { method: request.method, headers, body: ['GET', 'HEAD'].includes(request.method) ? undefined : request.body, redirect: 'manual' });
    const out = new Headers(upstream.headers);
    for (const name of ['access-control-allow-origin', 'content-encoding', 'content-length', 'transfer-encoding']) out.delete(name);
    out.set('Cache-Control', 'no-store');
    out.set('X-Content-Type-Options', 'nosniff');
    // The Nexus cookies are host-only and are deliberately set on this Sites origin.
    return new Response(upstream.body, { status: upstream.status, headers: out });
  } catch (e) {
    console.error('[nexus-sites] API upstream unreachable', e);
    return Response.json({ error: 'Nexus API is temporarily unavailable', code: 'ApiUnavailable' }, { status: 502, headers: { 'Cache-Control': 'no-store' } });
  }
}

// Gemini is hosted by this Site; its secret is a runtime binding, never a public asset.
async function geminiResponse(request, env) {
  const json = (data, status = 200) => Response.json(data, { status, headers: { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' } });
  if (request.method === 'GET') return json({ ok: true, configured: !!env.GEMINI_API_KEY, model: 'gemini-2.5-flash' });
  if (request.method !== 'POST') return json({ error: 'Method not allowed' }, 405);
  if (request.headers.get('X-Nexus') !== '1' || !request.headers.get('content-type')?.startsWith('application/json')) return json({ error: 'Invalid request' }, 400);
  if (!env.GEMINI_API_KEY) return json({ error: 'Gemini is not configured', code: 'NoKey' }, 503);
  const origin = request.headers.get('origin');
  if (origin && origin !== new URL(request.url).origin) return json({ error: 'Origin mismatch' }, 403);
  const cookies = (request.headers.get('cookie') || '').split(';').map(x => x.trim()).filter(x => allowedCookie.test(x.split('=')[0])).join('; ');
  if (!cookies) return json({ error: 'Sign in to Nexus first' }, 401);
  try {
    const auth = await fetch(`${UPSTREAM}/api/account/status`, { headers: { Cookie: cookies }, signal: AbortSignal.timeout(6000) });
    if (!auth.ok || !(await auth.json()).unlocked) return json({ error: 'Sign in to Nexus first' }, 401);
    if (Number(request.headers.get('content-length') || 0) > 30000) return json({ error: 'Request too large' }, 413);
    const raw = await request.text(); if (raw.length > 30000) return json({ error: 'Request too large' }, 413);
    const { platform, candidates, context } = JSON.parse(raw);
    if (!['deriv', 'capital', 'crypto'].includes(platform) || !Array.isArray(candidates) || candidates.length > 25 || (!candidates.length && !(platform === 'capital' && context?.pos?.length))) return json({ error: 'Invalid candidates' }, 400);
    const ids = new Set(candidates.map(x => String(x.id)));
    const positions = new Set((Array.isArray(context?.pos) ? context.pos : []).map(x => String(x.id)));
    const system = {
      deriv: 'Deriv synthetic prices are random. Pick at most one candidate only if its measured win rate beats break-even with adequate samples and positive expected value. Prefer good payout and signal. In careful/defensive lessons, demand stronger evidence. A null pick is always allowed. Never invent candidates.',
      capital: 'Review Capital.com CFD candidates and open positions. Pick at most one PRIME setup with strong score, reward:risk after spread, low spread cost, and an available slot. A null pick is allowed. Close positions only when their thesis is broken or large gains are given back. Respect lessons and existing risk rules.',
      crypto: 'Choose buy, sell or null for one Bybit perpetual. Use trend, order flow, volatility, fees and lessons. Choose null when the move does not clearly exceed costs. If free is false, follow the Nexus trend. Do not assume a guaranteed edge.',
    }[platform];
    const prompt = `${system}\nReturn only JSON {"take": string|null, "conf": number 0-100, "why": string, "close": [{"id": string, "why": string}]}. Candidate ids and position ids must be copied exactly from this data: ${JSON.stringify({ candidates, context }).slice(0, 26000)}`;
    const start = Date.now(), model = 'gemini-2.5-flash';
    const upstream = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
      method: 'POST', signal: AbortSignal.timeout(18000),
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': env.GEMINI_API_KEY },
      body: JSON.stringify({ contents: [{ role: 'user', parts: [{ text: prompt }] }], generationConfig: { temperature: 0.1, responseMimeType: 'application/json', maxOutputTokens: 1200, thinkingConfig: { thinkingBudget: 256 } } }),
    });
    const result = await upstream.json().catch(() => ({}));
    if (!upstream.ok) return json({ error: upstream.status === 429 ? 'Gemini rate limit reached' : 'Gemini service unavailable', code: upstream.status === 429 ? 'RateLimit' : 'ProviderError', retryAfterSec: upstream.status === 429 ? 60 : undefined }, upstream.status === 429 ? 429 : 502);
    const text = (result.candidates?.[0]?.content?.parts || []).map(x => x.text || '').join('');
    let out; try { out = JSON.parse(text); } catch { return json({ error: 'Gemini returned invalid JSON' }, 502); }
    const take = out.take == null ? null : String(out.take), conf = Math.max(0, Math.min(100, Number(out.conf) || 0));
    const decisions = candidates.map(c => ({ id: String(c.id), action: String(c.id) === take ? 'TAKE' : 'SKIP', confidence: String(c.id) === take ? conf : 0, reason: String(c.id) === take ? String(out.why || '').slice(0, 160) : '' }));
    const closes = (Array.isArray(out.close) ? out.close : []).filter(c => positions.has(String(c.id))).map(c => ({ id: String(c.id), reason: String(c.why || '').slice(0, 120) }));
    return json({ ok: true, model, latencyMs: Date.now() - start, decisions, closes, summary: take && ids.has(take) ? `Gemini: ${String(out.why || 'selected a candidate').slice(0, 160)}` : 'Gemini skipped all', usage: { total_tokens: result.usageMetadata?.totalTokenCount || 0 } });
  } catch (err) { return json({ error: err?.name === 'TimeoutError' ? 'Gemini timed out' : 'Gemini request failed' }, err?.name === 'TimeoutError' ? 504 : 502); }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname.startsWith('/api/sync/')) return syncResponse(request, env || {}, url);
    if (url.pathname === '/api/account/unlock' && request.method === 'POST') return unlockResponse(request, env || {}, url);
    const oauth = await oauthResponse(request, env || {}, url);
    if (oauth) return oauth;
    if (url.pathname === '/api/ai/gemini') return geminiResponse(request, env || {});
    if (url.pathname.startsWith('/api/')) return apiResponse(request, url);
    if (request.method !== 'GET' && request.method !== 'HEAD') return new Response('Method not allowed', { status: 405 });
    return publicResponse(request, url.pathname);
  },
};
