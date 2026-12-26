// Jev (TypeSafe) via the Vercel AI Gateway: fast multiple-choice answers with probabilities.
import { guard, readBody, sendError } from '../_lib/session.js';
import { traceLLM } from '../_lib/langsmith.js';
import { resolveKeys } from '../_lib/cryptokeys.js';

// AI Gateway's evaluation API (recommended for new code); the TypeSafe-compatible path is the fallback.
const URLS = ['https://ai-gateway.vercel.sh/v1/evaluate', 'https://ai-gateway.vercel.sh/typesafe/v1/systemone'];
// A TypeSafe console key (console.typesafe.ai — free starter credit, no gateway needed) goes straight to TypeSafe;
// a Vercel AI Gateway key (vck_…) goes through the Gateway.
const TYPESAFE = 'https://api.typesafe.ai/v1/systemone';
// OpenRouter (sk-or-…): pay-per-token, can be topped up with USDC — Jev costs about $0.04 per million input tokens.
const OPENROUTER = 'https://openrouter.ai/api/alpha/decisions';
const OR_SYSTEMONE = 'https://openrouter.ai/api/v1/systemone'; // mentioned by third-party guides; last resort only
const JEV_MODEL = process.env.JEV_MODEL || 'typesafe/jev-latest';
const routeFor = (via) => (via === 'gateway' ? URLS.map((u) => ({ url: u, model: 'typesafe-ai/jev' }))
  : via === 'openrouter' ? [{ url: OPENROUTER, model: JEV_MODEL }, { url: OPENROUTER, model: JEV_MODEL, optionsStyle: true }, { url: OR_SYSTEMONE, model: JEV_MODEL }]
  : [{ url: TYPESAFE, model: null }]);
const HOST = (u) => (u === TYPESAFE ? 'TypeSafe' : u.includes('openrouter') ? 'OpenRouter' : 'Vercel AI Gateway');
// OpenRouter's Decisions API may take choice options as a list; keep the descriptions in the instructions.
const optionsStyle = (qs) => Object.fromEntries(Object.entries(qs).map(([k, q]) => [k, q?.type === 'choice' && q.criteria && !Array.isArray(q.criteria)
  ? { type: 'choice', instructions: `${q.instructions || ''} Options: ${Object.entries(q.criteria).map(([o, d]) => `${o} = ${d}`).join('; ')}`, options: Object.keys(q.criteria) } : q]));
// Choice criteria must be described in words; Nexus sometimes sends option names only.
const tidy = (questions) => Object.fromEntries(Object.entries(questions).map(([k, q]) => [k, q?.type === 'choice' && q.criteria && !Array.isArray(q.criteria)
  ? { ...q, criteria: Object.fromEntries(Object.entries(q.criteria).map(([o, d]) => [o, typeof d === 'string' && d ? d : o === 'none' ? 'none of the options is good enough' : `option ${o}`])) } : q]));
const hasUsableAnswer = (questions, response) => Object.entries(questions).some(([qid, q]) => {
  const a = (response?.answers || response?.decisions || response)?.[qid] || {};
  const choice = a.choice ?? a.value ?? a.answer ?? a.winner ?? a.selected;
  const opts = Object.keys(q.criteria || {});
  let probs = a.probabilities || a.probs || a.scores || a.distribution || a.options || {};
  if (Array.isArray(probs)) probs = Object.fromEntries(opts.map((o, i) => [o, Number(probs[i]) || 0]));
  const total = opts.reduce((sum, option) => sum + (Number(probs[option]) || 0), 0);
  return opts.includes(choice) || total > 0;
});
// Speed-ups that keep your key order: remember which route answered for each key (so the next call goes
// straight there instead of re-trying refused paths), and skip a key that was refused (401/402/403) for
// 10 minutes. Warm function instances keep this between calls.
const bestRoute = new Map(); // key → { url, alt }
const deadKey = new Map();   // key → time it may be retried
export const _resetSticky = () => { bestRoute.clear(); deadKey.clear(); };
const plan = (jevKeys) => jevKeys.filter(([key], i, all) => !((deadKey.get(key) || 0) > Date.now()) || i === all.length - 1).flatMap(([key, via]) => {
  const rs = routeFor(via).map((r) => ({ key, ...r, alt: !!r.optionsStyle }));
  const b = bestRoute.get(key); const i = b ? rs.findIndex((x) => x.url === b.url && x.alt === b.alt) : -1;
  return i > 0 ? [rs[i], ...rs.slice(0, i), ...rs.slice(i + 1)] : rs;
});
export default async function handler(req, res) {
  const { jevKey, jevKeys } = resolveKeys(req);
  if (req.method === 'GET') { const { jevSource } = resolveKeys(req); return res.status(200).json({ ok: true, configured: !!jevKey, source: jevSource }); }
  if (!guard(req, res, 'POST')) return;
  try {
    if (!jevKey) return res.status(503).json({ error: 'Jev is not linked — add your AI Gateway key in Nexus Crypto Trader → Keys or Nexus Binary Trader → Automation → Turbo AI', code: 'NoKey' });
    const { state, questions, tag } = readBody(req);
    if (!state || typeof questions !== 'object' || !Object.keys(questions).length || Object.keys(questions).length > 6) return res.status(400).json({ error: 'Bad question' });
    const t0 = Date.now();
    let r, urlUsed = URLS[0], j = {}, answered = false;
    const review = String(tag || '').endsWith('-review');
    const deadline = t0 + (review ? 3000 : 8000);
    const payload = { state, questions: tidy(questions) };
    const tried = []; // every refusal, so the message shows the real reason (e.g. OpenRouter's) rather than the last fallback
    const note = (body, status, url) => { tried.push({ host: HOST(url), status, msg: String(body.message || body.error?.message || body.error || '').replace(/\s+/g, ' ').slice(0, 140) }); };
    let lastKey = null;
    for (const { key, url, model, alt } of plan(jevKeys)) { // a rejected/refused key (e.g. Gateway without a card) falls through to the next
      if (lastKey && key === lastKey.key && lastKey.dead) continue;
      urlUsed = url;
      const body = { ...(model ? { model } : {}), state: payload.state, questions: alt ? optionsStyle(payload.questions) : payload.questions };
      const remaining = deadline - Date.now();
      if (remaining <= 0) break;
      try {
      r = await fetch(url, { method: 'POST', signal: AbortSignal.timeout(Math.min(remaining, review ? 1400 : 3500)), headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json', ...(url.includes('openrouter') ? { 'HTTP-Referer': 'https://nexusbyprompt.netlify.app', 'X-Title': 'Nexus' } : {}) }, body: JSON.stringify(body) });
      j = await r.json().catch(() => ({}));
      } catch (e) {
        const timeout = ['TimeoutError', 'AbortError'].includes(e.name);
        note({ message: timeout ? 'Route timed out' : 'Route connection or response failed' }, timeout ? 504 : 502, url);
        if (bestRoute.get(key)?.url === url) bestRoute.delete(key);
        lastKey = { key, dead: false };
        r = null;
        continue;
      }
      if (r.ok) {
        if (hasUsableAnswer(questions, j)) { bestRoute.set(key, { url, alt }); deadKey.delete(key); answered = true; break; }
        if (bestRoute.get(key)?.url === url) bestRoute.delete(key);
        note({ message: 'Jev returned no usable answer' }, 502, url);
        lastKey = { key, dead: false };
        continue; // a 200 with an empty/malformed body is still a failed route; try the next one
      }
      if (bestRoute.get(key)?.url === url) bestRoute.delete(key);
      note(j, r.status, url);
      lastKey = { key, dead: false };
      if (r.status === 404 || r.status === 405) continue; // endpoint not available → try the other path
      if (url.includes('openrouter') && (r.status === 400 || r.status === 422 || r.status >= 500)) continue; // try the next OpenRouter path / shape
      if (r.status >= 500 || r.status === 429) continue; // try the alternate route for transient errors
      if (r.status === 401 || r.status === 402 || r.status === 403) { lastKey.dead = true; deadKey.set(key, Date.now() + 600e3); continue; } // skip this key's other routes
      break;
    }
    const ms = Date.now() - t0;
    if (!answered) {
      const lastStatus = tried.at(-1)?.status || 502;
      const first = tried.find((x) => x.host === 'OpenRouter') || tried[0] || { host: HOST(urlUsed), status: lastStatus, msg: '' };
      const others = [...new Set(tried.filter((x) => x.host !== first.host).map((x) => `${x.host} ${x.status}`))];
      const why = lastStatus === 429 ? 'Jev is rate-limited — slowing down'
        : first.status === 402 ? `${first.host}: no credit left on this key`
        : first.status === 401 ? `${first.host} rejected the Jev key (401)${first.msg ? `: ${first.msg}` : ''}`
        : `${first.host} ${first.status}${first.msg ? `: ${first.msg}` : ''}`;
      console.warn(`[nexus] Jev failed: ${tried.map((x) => `${x.host} ${x.status} ${x.msg}`).join(' | ')}`);
      return res.status(lastStatus === 429 ? 429 : first.status === 401 || first.status === 403 ? 401 : tried.length && tried.every(x => x.status === 504) ? 504 : 502).json({ error: `${why}${others.length ? ` (also tried: ${others.join(', ')})` : ''}`, code: first.status === 401 ? 'JevKeyRejected' : first.status === 403 ? 'JevForbidden' : undefined, tried });
    }
    const answers = {}; let usable = 0;
    for (const [qid, q] of Object.entries(questions)) {
      const a = (j.answers || j.decisions || j)[qid] || {};
      if (a.choice == null) a.choice = a.value ?? a.answer ?? a.winner ?? a.selected;
      const opts = Object.keys(q.criteria || {});
      let probs = a.probabilities || a.probs || a.scores || a.distribution || a.options || {};
      if (Array.isArray(probs)) probs = Object.fromEntries(opts.map((o, i) => [o, Number(probs[i]) || 0]));
      const tot = opts.reduce((x, o) => x + (Number(probs[o]) || 0), 0);
      if (!opts.includes(a.choice) && !(tot > 0)) continue; // never invent a decision for an unanswered question
      const norm = Object.fromEntries(opts.map((o) => [o, tot ? (Number(probs[o]) || 0) / tot : o === a.choice ? 1 : 0]));
      const choice = opts.includes(a.choice) ? a.choice : opts.reduce((b, o) => (norm[o] > norm[b] ? o : b), opts[0]);
      if (opts.includes(a.choice) || tot > 0) usable++;
      answers[qid] = { choice, probs: norm };
    }
    if (!usable) { console.warn(`[nexus] Jev gave no usable answer: ${JSON.stringify(j).slice(0, 300)}`); return res.status(502).json({ error: 'Jev gave no usable answer', code: 'JevEmpty' }); } // not a "no" — the caller falls back
    const TR = { coin: ['Jev · coin choice', 'crypto'], deriv: ['Jev · Deriv trade pick', 'deriv'], capital: ['Jev · Capital book review', 'capital'], 'deriv-review': ['Jev · Deriv trade review', 'deriv'], 'capital-review': ['Jev · Capital trade review', 'capital'] }[tag];
    res.status(200).json({ ok: true, answers, ms, model: j.model || 'typesafe-ai/jev' });
    if (TR) await traceLLM({ name: TR[0], messages: [{ role: 'user', content: JSON.stringify({ state, questions }) }], output: { answers }, start: t0, end: Date.now(), metadata: { model: 'typesafe-ai/jev', ls_provider: 'typesafe' }, tags: [TR[1], 'jev'] }).catch(() => {});
  } catch (err) {
    const timedOut = err.name === 'TimeoutError' || err.name === 'AbortError';
    sendError(res, timedOut ? Object.assign(new Error('Jev timed out'), { status: 504, code: 'JevTimeout' }) : err);
  }
}
