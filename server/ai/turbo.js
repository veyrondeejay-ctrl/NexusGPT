// Turbo AI: asks a Groq-hosted model to review Nexus candidates. The model may only answer about the
// candidate ids it was given; anything else is discarded. Requires a signed-in Nexus session.
import { guard, readBody, getSession, sendError } from '../_lib/session.js';
import { CAP_COOKIE } from '../_lib/capital.js';
import { X_COOKIE } from '../_lib/cryptokeys.js';
import { traceLLM, tracingOn } from '../_lib/langsmith.js';

// Groq retires models from time to time (llama-3.3-70b-versatile was retired in Aug 2026). Nexus uses
// GROQ_MODEL if set, else the first of PREFERRED; if Groq says a model is gone, it asks Groq which models
// this key can use, switches to the best available one, and retries once — no redeploy needed.
export const PREFERRED = ['openai/gpt-oss-120b', 'openai/gpt-oss-20b', 'qwen/qwen3.8-27b'];
const ROUTINE_MODELS = ['openai/gpt-oss-20b', 'qwen/qwen3.8-27b'];
let activeByTier = { prime: null, routine: null };
const isPrimeBatch = (platform, candidates, context = {}) => platform === 'capital'
  ? Number(context.slots ?? 1) > 0 && candidates.length > 0 && candidates.every((c) => c.st === 'PRIME')
  : platform === 'deriv' && candidates.length > 0 && candidates.every((c) => c.st === 'READY');
const MODELS_FOR = (tier) => tier === 'prime' ? PREFERRED : ROUTINE_MODELS;
const DEFAULT_MODEL = (tier) => {
  const configured = String(process.env.GROQ_MODEL || '').trim();
  if (tier === 'routine' && configured === 'openai/gpt-oss-120b') return ROUTINE_MODELS[0];
  return configured || MODELS_FOR(tier)[0];
};
const MODEL = (tier = 'routine') => activeByTier[tier] || DEFAULT_MODEL(tier);
export const _resetModel = () => { activeByTier = { prime: null, routine: null }; exhausted?.clear?.(); modelsCache = null; };
// Groq's free tier has a daily token budget per model. When one model's budget is used up, the others still have theirs.
const DAILY = (r, j) => r.status === 429 && /per day|TPD|RPD/i.test(j.error?.message || '');
export function retryAfterSec(msg = '') {
  const m = /try again in\s*(?:(\d+)h)?\s*(?:(\d+)m)?\s*(?:([\d.]+)s)?/i.exec(msg);
  return m ? Math.ceil((+m[1] || 0) * 3600 + (+m[2] || 0) * 60 + (+m[3] || 0)) : null;
}
const exhausted = new Map(); // model → time its daily budget is expected back
const GONE = (r, j) => r.status === 404 || /model_not_found|model_decommissioned/.test(j.error?.code || '') || /does not exist|decommissioned|no longer supported/i.test(j.error?.message || '');

let modelsCache = null; // the models this key can use, refreshed hourly
async function availableModels() {
  if (modelsCache && Date.now() - modelsCache.at < 3600e3) return modelsCache.set;
  const r = await fetch('https://api.groq.com/openai/v1/models', { headers: { Authorization: `Bearer ${process.env.GROQ_API_KEY}` }, signal: AbortSignal.timeout(5000) });
  if (!r.ok) return null;
  const j = await r.json().catch(() => ({}));
  modelsCache = { at: Date.now(), set: new Set((j.data || []).filter((m) => m.active !== false).map((m) => m.id)) };
  return modelsCache.set;
}
async function pickAvailable(tried, tier = 'routine') {
  const r = await fetch('https://api.groq.com/openai/v1/models', { headers: { Authorization: `Bearer ${process.env.GROQ_API_KEY}` }, signal: AbortSignal.timeout(5000) });
  const j = await r.json().catch(() => ({}));
  const have = new Set((j.data || []).filter((m) => m.active !== false).map((m) => m.id));
  return MODELS_FOR(tier).find((m) => have.has(m) && !tried.has(m))
    || [...have].find((m) => !tried.has(m) && (tier === 'prime' || m !== 'openai/gpt-oss-120b') && /gpt-oss|qwen|llama/i.test(m) && !/guard|whisper|tts|embed/i.test(m)) || null;
}

function groqBody(model, messages, plain = false) {
  const reasoning = !plain && /gpt-oss|qwen3/i.test(model); // reasoning models: think properly (medium effort) but keep it out of the reply
  return JSON.stringify({
    model, temperature: 0.1, max_tokens: reasoning ? 1600 : 400, response_format: { type: 'json_object' }, messages,
    ...(reasoning ? (/gpt-oss/i.test(model) ? { reasoning_effort: 'medium', include_reasoning: false } : { reasoning_format: 'hidden' }) : {}),
  });
}
const callGroq = (model, messages, plain) => fetch('https://api.groq.com/openai/v1/chat/completions', {
  method: 'POST', signal: AbortSignal.timeout(7000),
  headers: { Authorization: `Bearer ${process.env.GROQ_API_KEY}`, 'Content-Type': 'application/json' },
  body: groqBody(model, messages, plain),
});
const SYSTEM = {
  deriv: `You pick Deriv synthetic-index trades for Nexus (random-number markets, no news). Each candidate: id, mkt, setup, type, sig (signal 0-100), n (shadow trades), win (shadow win rate %), be (break-even win rate %), pay (%), ev (%), prob = on probation (minimum stake). jev = Jev's vote % if present (a fast pattern model's opinion).
Pick the ONE candidate most likely to win: strong sig, win clearly above be on a large n. Prefer a type/market not in ctx.recent.
ctx.free = true (Turbo on free rein): candidates are every live signal, not only proven ones — you decide; in takeover normally pick one (null only if every candidate is clearly bad). Otherwise every candidate already passed Nexus's proof checks: still reply null if none is clearly good.
ctx.lessons = what closed trades taught (all Nexus traders): mode normal/careful/defensive, recent vs needed win rate, setups to avoid or favour. careful/defensive: take only a clearly higher-win-probability candidate (else null, even in takeover); never take a setup in avoid; lean to favour.
Reply ONLY JSON: {"take":"<id>"|null,"conf":0-100,"why":"<max 12 words>"}`,
  crypto: `You make short-term calls for Nexus Crypto on ONE Bybit USDT perpetual (coin in ctx). Candidates are the two sides: "buy" (go long) and "sell" (go short). ctx: trend = Nexus's 5m trend (up/down/none) and why; eff = trend efficiency 0-1; atr_pct = typical 5m move %; fee_rt_pct = round-trip fee %; ret_5m_pct / ret_1h_pct = recent returns; book = spread_bps, microprice_vs_mid_bps, top_of_book_imbalance (-1..1), aggressor_buy_share_5s / _30s (0-1), trades_last_5s, return_5s_bps, return_30s_bps; funding_pct; pos = current position (long/short/none).
Take the side likely to move more than fee_rt_pct over the next few minutes, or null. ctx.free = false: only the side of Nexus's trend (null when trend is none). ctx.free = true: you trade on your own — any side with clear order-flow and momentum evidence.
ctx.lessons (if present): careful/defensive → only very clear calls; never a coin+side listed under avoid.
Reply ONLY JSON: {"take":"buy"|"sell"|null,"conf":0-100,"why":"<max 12 words>"}`,
  capital: `You run Nexus Capital's CFD book on Capital.com (forex, indices, commodities, crypto). cands = new-trade candidates: id, mkt, mode (SWING/DAY), dir, st (PRIME = every Nexus gate passed; ZONE = good location, momentum not yet confirmed), sc (score 0-100), rr (reward:risk after spread), spr (spread as % of risk), reg (regime), ext (ATRs from the entry zone). ctx.pos = open positions: id, mkt, dir, mode, r (profit now, in R), mfe (best R reached), age (minutes). ctx.slots = free position slots.
take: the ONE candidate to open now, or null if none is good or slots is 0. Prefer PRIME, high sc, rr >= 1.5, low spr, not a market already in ctx.pos.
ctx.lessons (if present) = what closed trades taught: in careful/defensive mode open only a clearly strong PRIME setup (rr >= 2) or nothing, and never a market in avoid.
close: ids of positions to close NOW only if the trade idea is clearly broken (e.g. r <= -0.85 with momentum strongly against it, or mfe >= 1.8 given back to r < 0.3). Otherwise leave them — stops, targets and trailing are already managed.
Reply ONLY JSON: {"take":"<id>"|null,"conf":0-100,"why":"<max 12 words>","close":[{"id":"<id>","why":"<max 10 words>"}]}`,
};

export default async function handler(req, res) {
  if (req.method === 'GET') return res.status(200).json({ ok: true, configured: !!process.env.GROQ_API_KEY, model: MODEL('routine'), tracing: tracingOn(), project: tracingOn() ? (process.env.LANGSMITH_PROJECT || 'nexus') : null });
  if (!guard(req, res, 'POST')) return;
  try {
    let signed = false;
    for (const c of [undefined, CAP_COOKIE, X_COOKIE, 'nexus_a']) { try { if (getSession(req, c)) { signed = true; break; } } catch { /* */ } } // any Nexus sign-in (Binary, CFDs, Crypto or the PIN)
    if (!signed) return res.status(401).json({ error: 'Sign in to a Nexus platform first' });
    if (!process.env.GROQ_API_KEY) return res.status(503).json({ error: 'Turbo AI is not configured: add GROQ_API_KEY in Netlify', code: 'NoKey' });
    const { platform, candidates, context } = readBody(req);
    if (!SYSTEM[platform]) return res.status(400).json({ error: 'Unknown platform' });
    const posIds = new Set((Array.isArray(context?.pos) ? context.pos : []).map((p) => String(p.id)));
    if (!Array.isArray(candidates) || candidates.length > 25 || (!candidates.length && !(platform === 'capital' && posIds.size))) return res.status(400).json({ error: 'Provide 1–25 candidates' });
    const ids = new Set(candidates.map((c) => String(c.id)));
    const t0 = Date.now();
    const tier = isPrimeBatch(platform, candidates, context) ? 'prime' : 'routine';
    const selectedModel = MODEL(tier);
    const messages = [{ role: 'system', content: SYSTEM[platform] }, { role: 'user', content: JSON.stringify({ context, candidates }) }];
    const meta = { platform, tier, model: selectedModel, ls_provider: 'groq', ls_model_name: selectedModel, candidates: candidates.length };
    let r = await callGroq(selectedModel, messages);
    let j = await r.json().catch(() => ({}));
    const tried = new Set([selectedModel]);
    for (let i = 0; i < 3 && !r.ok && GONE(r, j); i++) {
      const next = await pickAvailable(tried, tier).catch(() => null);
      if (!next) break;
      console.warn(`[nexus] Groq model ${meta.model} unavailable — switching to ${next}`);
      tried.add(next); activeByTier[tier] = next; meta.model = meta.ls_model_name = next;
      r = await callGroq(next, messages); j = await r.json().catch(() => ({}));
    }
    // Daily free budget used up on this model → use another Groq model (separate budget) until it resets.
    for (let i = 0; i < 3 && DAILY(r, j); i++) {
      exhausted.set(meta.model, Date.now() + (retryAfterSec(j.error?.message) || 600) * 1000);
      const have = await availableModels().catch(() => null);
      const next = MODELS_FOR(tier).find((m) => !tried.has(m) && !((exhausted.get(m) || 0) > Date.now()) && (!have || have.has(m)));
      if (!next) break;
      console.warn(`[nexus] Groq daily limit on ${meta.model} — using ${next} until it resets`);
      tried.add(next); activeByTier[tier] = next; meta.model = meta.ls_model_name = next;
      r = await callGroq(next, messages); j = await r.json().catch(() => ({}));
    }
    // If Groq rejects the reasoning settings for this model, ask again without them.
    if (r.status === 400 && /reasoning/i.test(j.error?.message || '')) {
      r = await callGroq(meta.model, messages, true);
      j = await r.json().catch(() => ({}));
    }
    if (!r.ok) {
      await traceLLM({ name: `Turbo AI · ${platform}`, messages, error: j.error?.message || `Groq error ${r.status}`, start: t0, end: Date.now(), metadata: meta, tags: [platform, 'error'] });
      if (r.status === 429) {
        const wait = retryAfterSec(j.error?.message) || 30;
        const daily = /per day|TPD|RPD/i.test(j.error?.message || '');
        const human = wait >= 3600 ? `${Math.floor(wait / 3600)}h ${Math.round((wait % 3600) / 60)}m` : wait >= 60 ? `${Math.floor(wait / 60)}m ${wait % 60}s` : `${wait}s`;
        return res.status(429).json({ error: daily ? `Groq's free daily limit is used up — back in ${human} (or upgrade at console.groq.com)` : `Groq is rate-limited — back in ${human}`, code: daily ? 'GroqDailyLimit' : 'GroqRateLimit', retryAfterSec: wait });
      }
      return res.status(502).json({ error: String(j.error?.message || `Groq error ${r.status}`).slice(0, 200) });
    }
    let out = {};
    try { out = JSON.parse(j.choices?.[0]?.message?.content || '{}'); } catch { return res.status(502).json({ error: 'AI returned invalid JSON' }); }
    const closes = (Array.isArray(out.close) ? out.close : []).map((c) => (typeof c === 'object' ? c : { id: c })).filter((c) => posIds.has(String(c?.id))).map((c) => ({ id: String(c.id), reason: String(c.why || c.reason || '').slice(0, 120) }));
    if (!Array.isArray(out.decisions) && 'take' in out) { // compact answer (Deriv): expand to per-candidate decisions
      const take = out.take == null ? null : String(out.take);
      out.decisions = candidates.map((c) => ({ id: String(c.id), action: String(c.id) === take ? 'TAKE' : 'SKIP', confidence: String(c.id) === take ? out.conf : 0, reason: String(c.id) === take ? out.why : '' }));
      out.summary = out.summary || (take ? `Groq: ${out.why || 'best candidate'}` : `Groq skipped${out.why ? ` — ${out.why}` : ''}`);
    }
    let takes = 0;
    const decisions = (Array.isArray(out.decisions) ? out.decisions : [])
      .filter((d) => ids.has(String(d.id)))
      .map((d) => ({ id: String(d.id), action: d.action === 'TAKE' ? 'TAKE' : 'SKIP', confidence: Math.max(0, Math.min(100, Number(d.confidence) || 0)), reason: String(d.reason || '').slice(0, 160) }))
      .map((d) => (d.action === 'TAKE' && ++takes > 1 ? { ...d, action: 'SKIP', reason: `(extra pick dropped) ${d.reason}` } : d));
    const takesList = decisions.filter((d) => d.action === 'TAKE').map((d) => d.id);
    const traceId = await traceLLM({ name: `Turbo AI · ${platform}`, messages, output: { ...j, nexus: { decisions, takes: takesList } }, start: t0, end: Date.now(), metadata: { ...meta, takes: takesList.length }, tags: [platform, takesList.length ? 'take' : 'skip'] });
    res.status(200).json({ ok: true, traceId, model: meta.model, latencyMs: Date.now() - t0, decisions, closes, summary: String(out.summary || '').slice(0, 240), usage: j.usage || null });
  } catch (err) {
    const timedOut = err.name === 'TimeoutError' || err.name === 'AbortError';
    sendError(res, timedOut ? Object.assign(new Error('Turbo AI timed out'), { status: 504, code: 'TurboTimeout' }) : err);
  }
}
