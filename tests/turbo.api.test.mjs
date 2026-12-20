import assert from 'node:assert/strict';
process.env.NEXUS_SESSION_SECRET = 'test-secret-that-is-long-enough';
process.env.NEXUS_ACCOUNT_GATE = 'off'; // these tests cover the platform APIs; tests/account.api.test.mjs covers the PIN gate
const { createServer } = await import('../tools/devserver.mjs');
const { seal } = await import('../server/_lib/session.js');
const realFetch = globalThis.fetch; let lastBody = null; const ls = []; const bodies = [];
let retired = []; let dailyOut = []; let compact = false; let groqModels = ['openai/gpt-oss-120b', 'openai/gpt-oss-20b', 'whisper-large-v3']; let rejectReasoning = false; let capAns = null;
globalThis.fetch = async (url, opts = {}) => {
  if (String(url).startsWith('http://localhost')) return realFetch(url, opts);
  if (String(url).startsWith('https://api.smith.langchain.com')) { ls.push({ url: String(url), method: opts.method, headers: opts.headers, body: JSON.parse(opts.body) }); return new Response('{}', { status: 202 }); }
  if (String(url) === 'https://api.groq.com/openai/v1/models') return new Response(JSON.stringify({ data: groqModels.map((id) => ({ id, active: true })) }), { status: 200 });
  assert.equal(String(url), 'https://api.groq.com/openai/v1/chat/completions');
  lastBody = JSON.parse(opts.body); bodies.push(lastBody);
  if (retired.includes(lastBody.model)) return new Response(JSON.stringify({ error: { message: `The model \`${lastBody.model}\` does not exist or you do not have access to it.`, code: 'model_not_found' } }), { status: 404 });
  if (dailyOut.includes(lastBody.model)) return new Response(JSON.stringify({ error: { message: `Rate limit reached for model \`${lastBody.model}\` in organization \`org_x\` service tier \`on_demand\` on tokens per day (TPD): Limit 200000, Used 199000, Requested 1825. Please try again in 4m23.52s.` } }), { status: 429 });
  if (rejectReasoning && (lastBody.reasoning_effort || lastBody.reasoning_format)) return new Response(JSON.stringify({ error: { message: 'property reasoning_effort is unsupported' } }), { status: 400 });
  if (capAns) return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(capAns) } }], usage: { total_tokens: 500 } }), { status: 200 });
  if (compact) return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ take: 'B', conf: 72, why: 'best win rate above break-even' }) } }], usage: { total_tokens: 610 } }), { status: 200 });
  const content = JSON.stringify({ summary: 'ok', decisions: [{ id: 'A', action: 'TAKE', confidence: 80, reason: 'strong' }, { id: 'B', action: 'TAKE', confidence: 70, reason: 'also' }, { id: 'INVENTED', action: 'TAKE', confidence: 99, reason: 'hallucinated' }] });
  return new Response(JSON.stringify({ choices: [{ message: { content } }], usage: { total_tokens: 100 } }), { status: 200 });
};
const srv = createServer().listen(0); const base = `http://localhost:${srv.address().port}`;
const post = (body, cookie) => realFetch(`${base}/api/ai/turbo`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Nexus': '1', ...(cookie ? { Cookie: cookie } : {}) }, body: JSON.stringify(body) }).then(async (r) => ({ status: r.status, json: await r.json() }));
let n = 0; const t = async (name, fn) => { await fn(); n++; console.log('ok -', name); };
const cookie = `nexus_s0=${seal({ kind: 'pat', at: 'x' })}`;
const body = { platform: 'deriv', candidates: [{ id: 'A' }, { id: 'B' }], context: {} };
await t('refuses without a signed-in Nexus session', async () => { process.env.GROQ_API_KEY = 'k'; assert.equal((await post(body)).status, 401); });
await t('clear message when no Groq key is configured', async () => { delete process.env.GROQ_API_KEY; const r = await post(body, cookie); assert.equal(r.status, 503); assert.match(r.json.error, /GROQ_API_KEY/); });
await t('invented ids discarded, only one TAKE kept, JSON mode used', async () => {
  process.env.GROQ_API_KEY = 'k'; const r = await post(body, cookie);
  assert.equal(r.status, 200); assert.equal(r.json.decisions.length, 2);
  assert.deepEqual(r.json.decisions.map((d) => d.action), ['TAKE', 'SKIP']);
  assert.equal(lastBody.response_format.type, 'json_object'); assert.equal(lastBody.model, 'openai/gpt-oss-20b'); assert.equal(lastBody.reasoning_effort, 'medium');
});
await t('GET reports configuration', async () => { const r = await (await realFetch(`${base}/api/ai/turbo`)).json(); assert.equal(r.configured, true); });
await t('LangSmith: each AI call traced to the configured project', async () => {
  process.env.LANGSMITH_API_KEY = 'lsv2_test'; process.env.LANGSMITH_PROJECT = 'my-first-agent'; process.env.LANGSMITH_ENDPOINT = 'https://api.smith.langchain.com';
  ls.length = 0; const r = await post(body, cookie);
  assert.equal(r.status, 200); assert.ok(r.json.traceId);
  assert.equal(ls.length, 2);
  assert.equal(ls[0].method, 'POST'); assert.equal(ls[0].url, 'https://api.smith.langchain.com/runs');
  assert.equal(ls[0].headers['x-api-key'], 'lsv2_test'); assert.equal(ls[0].body.session_name, 'my-first-agent'); assert.equal(ls[0].body.run_type, 'llm');
  assert.equal(ls[1].method, 'PATCH'); assert.equal(ls[1].url, `https://api.smith.langchain.com/runs/${r.json.traceId}`); assert.ok(ls[1].body.outputs.nexus.takes.length === 1);
});
await t('LangSmith down never breaks Turbo AI', async () => {
  const saved = globalThis.fetch; globalThis.fetch = async (u, o) => (String(u).includes('smith') ? Promise.reject(new Error('down')) : saved(u, o));
  const r = await post(body, cookie); globalThis.fetch = saved; assert.equal(r.status, 200);
});
await t('retired Groq model → asks Groq which models exist, switches and retries (no redeploy)', async () => {
  const { _resetModel } = await import('../server/ai/turbo.js'); _resetModel();
  process.env.GROQ_MODEL = 'llama-3.3-70b-versatile'; retired = ['llama-3.3-70b-versatile', 'openai/gpt-oss-120b']; bodies.length = 0;
  const r = await post(body, cookie); assert.equal(r.status, 200); assert.equal(r.json.model, 'openai/gpt-oss-20b');
  assert.deepEqual(bodies.map((b) => b.model), ['llama-3.3-70b-versatile', 'openai/gpt-oss-20b']);
  bodies.length = 0; await post(body, cookie); assert.deepEqual(bodies.map((b) => b.model), ['openai/gpt-oss-20b'], 'remembers the working model');
  delete process.env.GROQ_MODEL; retired = []; _resetModel();
});
await t('routine Deriv calls use 20b while all-PRIME Capital opportunities may use 120b', async () => {
  const { _resetModel } = await import('../server/ai/turbo.js'); _resetModel(); delete process.env.GROQ_MODEL;
  bodies.length = 0; let r = await post(body, cookie); assert.equal(r.status, 200); assert.equal(bodies[0].model, 'openai/gpt-oss-20b');
  capAns = { take: 'S1', conf: 80, why: 'best prime setup' };
  r = await post({ platform: 'capital', candidates: [{ id: 'S1', st: 'PRIME' }], context: { slots: 1 } }, cookie);
  assert.equal(r.status, 200); assert.equal(bodies.at(-1).model, 'openai/gpt-oss-120b');
  capAns = null; _resetModel();
});
await t('if Groq rejects the reasoning options, asks again without them', async () => {
  rejectReasoning = true; bodies.length = 0; const r = await post(body, cookie); rejectReasoning = false;
  assert.equal(r.status, 200); assert.equal(bodies.length, 2); assert.equal(bodies[1].reasoning_effort, undefined);
});
await t('Groq daily limit on one model → switches to another Groq model with its own budget', async () => {
  const { _resetModel } = await import('../server/ai/turbo.js'); _resetModel(); dailyOut = ['openai/gpt-oss-120b']; bodies.length = 0;
  const r = await post(body, cookie); assert.equal(r.status, 200); assert.deepEqual(bodies.map((b) => b.model), ['openai/gpt-oss-20b']);
});
await t('all Groq models out for the day → clear 429 with when it comes back', async () => {
  const { _resetModel } = await import('../server/ai/turbo.js'); _resetModel(); dailyOut = ['openai/gpt-oss-120b', 'openai/gpt-oss-20b', 'qwen/qwen3.8-27b', 'llama-3.3-70b-versatile'];
  const r = await post(body, cookie); assert.equal(r.status, 429); assert.equal(r.json.code, 'GroqDailyLimit'); assert.equal(r.json.retryAfterSec, 264); assert.match(r.json.error, /back in 4m 24s/);
  dailyOut = []; _resetModel();
});
await t('compact Deriv answer (take/conf/why) → one TAKE, others SKIP; small max_tokens', async () => {
  compact = true; const r = await post(body, cookie); compact = false;
  assert.equal(r.status, 200); assert.deepEqual(r.json.decisions.map((d) => d.action), ['SKIP', 'TAKE']); assert.equal(r.json.decisions[1].confidence, 72);
  assert.ok(lastBody.max_tokens <= 1600); assert.match(lastBody.messages[0].content, /"take"/);
});
await t('Capital: AI opens one shot and closes only real open positions', async () => {
  capAns = { take: 'S1', conf: 70, why: 'prime, 2R', close: [{ id: 'D1', why: 'idea broken' }, { id: 'GHOST', why: 'invented' }] };
  const r = await post({ platform: 'capital', candidates: [{ id: 'S1' }, { id: 'S2' }], context: { pos: [{ id: 'D1' }, { id: 'D2' }], slots: 2 } }, cookie);
  assert.equal(r.status, 200); assert.deepEqual(r.json.decisions.map((d) => d.action), ['TAKE', 'SKIP']);
  assert.deepEqual(r.json.closes, [{ id: 'D1', reason: 'idea broken' }]); assert.match(lastBody.messages[0].content, /close/);
});
await t('Capital: a close-only round (all slots used) is allowed', async () => {
  capAns = { take: null, conf: 0, why: 'no slots', close: ['D2'] };
  const r = await post({ platform: 'capital', candidates: [], context: { pos: [{ id: 'D2' }], slots: 0 } }, cookie); capAns = null;
  assert.equal(r.status, 200); assert.deepEqual(r.json.closes, [{ id: 'D2', reason: '' }]);
  assert.equal((await post({ platform: 'capital', candidates: [], context: {} }, cookie)).status, 400);
});
srv.close(); console.log(`\n${n} Turbo AI API tests passed`);
