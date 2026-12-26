// Jev's built-in key: works with nothing configured, and a rejected key saved in the browser falls through to it.
import assert from 'node:assert/strict';
process.env.NEXUS_SESSION_SECRET = 'test-secret-that-is-long-enough';
process.env.NEXUS_ACCOUNT_GATE = 'off'; // these tests cover the platform APIs; tests/account.api.test.mjs covers the PIN gate
delete process.env.AI_GATEWAY_API_KEY; delete process.env.NEXUS_NO_BUILTIN_KEYS;
process.env.JEV_MODEL ||= 'typesafe/jev-latest';
const { createServer } = await import('../tools/devserver.mjs');
const { seal } = await import('../server/_lib/session.js');
const { BUILTIN } = await import('../server/_lib/builtin-keys.js');
// The production built-in key comes from the deployment's environment and is never committed. This
// suite injects a test key so the built-in routing path is still exercised without a credential in git.
BUILTIN.AI_GATEWAY_API_KEY = process.env.AI_GATEWAY_API_KEY || 'vck_test_builtin_key_000000000000';
delete BUILTIN.OPENROUTER_API_KEY; // these tests exercise the Gateway key path
const realFetch = globalThis.fetch; const auths = [];
globalThis.fetch = async (url, opts = {}) => {
  if (String(url).startsWith('http://localhost')) return realFetch(url, opts);
  const a = opts.headers?.Authorization; auths.push(a);
  if (a !== `Bearer ${BUILTIN.AI_GATEWAY_API_KEY}`) return new Response('{"error":"unauthorized"}', { status: 401 });
  return new Response(JSON.stringify({ answers: { pick: { choice: 'trade_1', probabilities: { trade_1: 0.7, trade_2: 0.3 } } } }), { status: 200 });
};
const srv = createServer().listen(0); const base = `http://localhost:${srv.address().port}`;
const q = { state: { trade_1: {}, trade_2: {} }, questions: { pick: { type: 'choice', instructions: 'x', criteria: { trade_1: null, trade_2: null } } }, tag: 'deriv' };
const post = (cookie) => realFetch(`${base}/api/ai/jev`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Nexus': '1', ...(cookie ? { Cookie: cookie } : {}) }, body: JSON.stringify(q) }).then(async (r) => ({ status: r.status, json: await r.json() }));
let n = 0; const t = async (name, f) => { await f(); n++; console.log('ok -', name); };
await t('built-in key present and server-side only', async () => {
  assert.match(BUILTIN.AI_GATEWAY_API_KEY, /^vck_/);
  const { resolveKeys, statusOf } = await import('../server/_lib/cryptokeys.js');
  const st = statusOf(resolveKeys({ headers: {} }));
  assert.equal(st.jevSource, 'builtin');
  assert.equal(st.jev, true);
  assert.ok(!JSON.stringify(st).includes(BUILTIN.AI_GATEWAY_API_KEY), 'the key must never reach the browser');
});
await t('Jev reports configured with nothing set up', async () => { const r = await (await realFetch(`${base}/api/ai/jev`)).json(); assert.equal(r.configured, true); });
await t('Jev answers using the built-in key', async () => { auths.length = 0; const r = await post(); assert.equal(r.status, 200); assert.equal(r.json.answers.pick.choice, 'trade_1'); assert.deepEqual(auths, [`Bearer ${BUILTIN.AI_GATEWAY_API_KEY}`]); });
await t('a successful but empty Jev response falls through to the alternate gateway route', async () => {
  const { _resetSticky } = await import('../server/ai/jev.js'); _resetSticky();
  const prev = globalThis.fetch, urls = [];
  globalThis.fetch = async (url, opts = {}) => {
    if (String(url).startsWith('http://localhost')) return realFetch(url, opts);
    urls.push(String(url));
    if (urls.length === 1) return new Response('{}', { status: 200 });
    return new Response(JSON.stringify({ answers: { pick: { choice: 'trade_2', probabilities: { trade_1: 0.2, trade_2: 0.8 } } } }), { status: 200 });
  };
  try {
    const r = await post();
    assert.equal(r.status, 200); assert.equal(r.json.answers.pick.choice, 'trade_2');
    assert.deepEqual(urls, ['https://ai-gateway.vercel.sh/v1/evaluate', 'https://ai-gateway.vercel.sh/typesafe/v1/systemone']);
  } finally { globalThis.fetch = prev; }
});
await t('a bad key saved in the browser is tried, rejected, then the built-in key answers', async () => {
  auths.length = 0; const r = await post(`nexus_x0=${seal({ jev: 'vck_old_bad_key_0000000000' })}`);
  assert.equal(r.status, 200); assert.deepEqual(auths, ['Bearer vck_old_bad_key_0000000000', `Bearer ${BUILTIN.AI_GATEWAY_API_KEY}`]);
});
await t('a TypeSafe console key goes straight to api.typesafe.ai (no gateway, no card)', async () => {
  const urls = []; const prev = globalThis.fetch;
  globalThis.fetch = async (url, opts = {}) => { if (String(url).startsWith('http://localhost')) return realFetch(url, opts); urls.push([String(url), JSON.parse(opts.body).model]); return new Response(JSON.stringify({ answers: { pick: { type: 'choice', choice: 'trade_2', probabilities: { trade_1: 0.2, trade_2: 0.8 }, confidence: 0.8 } } }), { status: 200 }); };
  const r = await post(`nexus_x0=${seal({ jev: 'ts_live_free_key_123456789' })}`); globalThis.fetch = prev;
  assert.equal(r.status, 200); assert.equal(r.json.answers.pick.choice, 'trade_2'); assert.deepEqual(urls, [['https://api.typesafe.ai/v1/systemone', undefined]]);
});
await t('Gateway refusing (403: needs a card) falls through to the next key', async () => {
  const urls = []; const prev = globalThis.fetch;
  globalThis.fetch = async (url, opts = {}) => { if (String(url).startsWith('http://localhost')) return realFetch(url, opts); urls.push(String(url));
    if (String(url).includes('vercel')) return new Response(JSON.stringify({ message: 'AI Gateway requires a valid credit card on file' }), { status: 403 });
    return new Response(JSON.stringify({ answers: { pick: { choice: 'trade_1', probabilities: { trade_1: 0.9, trade_2: 0.1 } } } }), { status: 200 }); };
  process.env.TYPESAFE_API_KEY = 'ts_server_key_abcdefghijklmnop';
  const r = await post(`nexus_x0=${seal({ jev: 'vck_site_key_needs_card_000000' })}`); globalThis.fetch = prev; delete process.env.TYPESAFE_API_KEY;
  assert.equal(r.status, 200); assert.equal(urls[0], 'https://ai-gateway.vercel.sh/v1/evaluate'); assert.equal(urls.at(-1), 'https://api.typesafe.ai/v1/systemone');
});
await t('an OpenRouter key (sk-or-) goes to OpenRouter Decisions with the Jev model; options-list shape tried if the first is refused', async () => {
  const calls = []; const prev = globalThis.fetch;
  globalThis.fetch = async (url, opts = {}) => { if (String(url).startsWith('http://localhost')) return realFetch(url, opts); const b = JSON.parse(opts.body); calls.push([String(url), b.model, Array.isArray(b.questions.pick.options)]);
    if (!b.questions.pick.options) return new Response(JSON.stringify({ error: { message: 'questions.pick.options required' } }), { status: 400 });
    return new Response(JSON.stringify({ decisions: { pick: { choice: 'trade_2', probabilities: { trade_1: 0.3, trade_2: 0.7 }, confidence: 0.7 } }, usage: { cost: 0.00001 } }), { status: 200 }); };
  const r = await post(`nexus_x0=${seal({ jev: 'sk-or-v1-abcdef0123456789abcdef' })}`); globalThis.fetch = prev;
  assert.equal(r.status, 200); assert.equal(r.json.answers.pick.choice, 'trade_2');
  assert.deepEqual(calls.map((c) => c.join(' ')), ['https://openrouter.ai/api/alpha/decisions typesafe/jev-latest false', 'https://openrouter.ai/api/alpha/decisions typesafe/jev-latest true']);
});
await t('when every route fails, the message shows OpenRouter\'s own reason (not the last fallback)', async () => {
  const prev = globalThis.fetch;
  globalThis.fetch = async (url, opts = {}) => { if (String(url).startsWith('http://localhost')) return realFetch(url, opts);
    if (String(url).includes('openrouter')) return new Response(JSON.stringify({ error: { message: 'Model typesafe/jev-1.13 requires a decisions-enabled key' } }), { status: 400 });
    return new Response(JSON.stringify({ message: 'AI Gateway requires a valid credit card on file' }), { status: 403 }); };
  const r = await post(`nexus_x0=${seal({ jev: 'sk-or-v1-abcdef0123456789abcdef' })}`); globalThis.fetch = prev;
  assert.equal(r.status, 502); assert.match(r.json.error, /^OpenRouter 400: Model typesafe\/jev-1.13 requires/); assert.match(r.json.error, /also tried: Vercel AI Gateway 403/);
});
await t('timeout on preferred route falls through to an alternate route', async () => {
  const { _resetSticky }=await import('../server/ai/jev.js'); _resetSticky();
  const prev=globalThis.fetch, urls=[];
  globalThis.fetch=async(url,opts={})=>{
    if(String(url).startsWith('http://localhost'))return realFetch(url,opts);
    urls.push(String(url));
    if(urls.length===1)throw new DOMException('timed out','TimeoutError');
    return Response.json({answers:{pick:{choice:'trade_2'}}});
  };
  try{const r=await post();assert.equal(r.status,200);assert.equal(r.json.answers.pick.choice,'trade_2');assert.equal(urls.length,2)}
  finally{globalThis.fetch=prev}
});
await t('all route timeouts return a timeout rather than an invented answer', async () => {
  const { _resetSticky }=await import('../server/ai/jev.js'); _resetSticky();
  const prev=globalThis.fetch;
  globalThis.fetch=async(url,opts={})=>{
    if(String(url).startsWith('http://localhost'))return realFetch(url,opts);
    throw new DOMException('timed out','TimeoutError');
  };
  try{const r=await post();assert.equal(r.status,504);assert.equal(r.json.answers,undefined);assert.match(r.json.error,/timed out/)}
  finally{globalThis.fetch=prev}
});
await t('gateway 503 uses the alternate route', async () => {
  const { _resetSticky }=await import('../server/ai/jev.js'); _resetSticky();
  const prev=globalThis.fetch;let calls=0;
  globalThis.fetch=async(url,opts={})=>{
    if(String(url).startsWith('http://localhost'))return realFetch(url,opts);
    return ++calls===1?new Response('service unavailable',{status:503}):Response.json({answers:{pick:{choice:'trade_1'}}});
  };
  try{const r=await post();assert.equal(r.status,200);assert.equal(calls,2)}
  finally{globalThis.fetch=prev}
});
srv.close(); console.log(`\n${n} Jev built-in key tests passed`);
