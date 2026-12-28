const isAITimeout = (e) => e?.name === 'TimeoutError' || e?.name === 'AbortError' || e?.status === 504 || e?.code === 'TurboTimeout' || /timed out/i.test(e?.message || '');
const skipAI = (candidates, brain, error, started = Date.now()) => ({
  ok: false, brain, error, latencyMs: Date.now() - started,
  summary: `${brain} unavailable (${error}); no trade this round`,
  decisions: candidates.map(c => ({ id: c.id, action: 'SKIP', confidence: 0, reason: `${brain} unavailable` })),
});

// Shared Turbo AI client for Nexus Binary (Deriv), CFDs (Capital.com) and Crypto (Bybit).
// Two brains can drive Turbo: Groq (reasoning model, ~1-3 s) and Jev (TypeSafe multiple-choice via the Vercel AI
// Gateway, sub-second). configured = at least one is available.
export async function turboStatus() {
  if (window.__turboApi) return { configured: true, groq: true, jev: true, gemini: true, model: 'simulated' };
  const get = async u => {
    try {
      const r=await fetch(u,{cache:'no-store',credentials:'same-origin',signal:AbortSignal.timeout(8000)});
      if(r.ok===false)return {probeError:r.status};
      const data=await r.json();
      return typeof data?.configured==='boolean'?data:{probeError:'invalid response'};
    }catch(e){return {probeError:e?.name==='TimeoutError'||e?.name==='AbortError'?'timeout':'connection failed'}}
  };
  const [g, j, m] = await Promise.all([get('/api/ai/turbo'), get('/api/ai/jev'), get('/api/ai/gemini')]);
  return { ...g, probeError:[g,j,m].find(x=>x.probeError)?.probeError, providerStatus:Object.fromEntries([['groq',g],['jev',j],['gemini',m]].map(([key,value])=>[key,value.probeError??(value.configured?'configured':'not configured')])), groq: !!g.configured, jev: !!j.configured, gemini: !!m.configured, jevSource: j.source || null, configured: !!(g.configured || j.configured || m.configured) };
}
// 'both' (default) = Jev and Groq together when both keys are there; otherwise whichever one is available.
export function pickEngine(pref, cfg = {}) {
  const has = { jev: !!cfg.jev, groq: !!cfg.groq, gemini: !!cfg.gemini };
  // Earlier saved settings used "both" as the default before Gemini existed.
  // Upgrade that default to all three when each is connected; "duo" stays explicit.
  if ((pref === 'both' || pref === 'auto' || !pref) && has.jev && has.groq && has.gemini) return 'trio';
  if (pref === 'trio' && has.jev && has.groq && has.gemini) return 'trio';
  if (pref === 'duo' && has.jev && has.groq) return 'both';
  if (pref === 'gemini' && has.gemini) return 'gemini';
  if (pref === 'split' && has.jev && has.groq) return 'split';
  if ((pref === 'both' || pref === 'auto' || !pref) && has.jev && has.groq) return 'both';
  if (pref === 'groq' && has.groq) return 'groq';
  if (pref === 'jev' && has.jev) return 'jev';
  return has.jev ? 'jev' : has.groq ? 'groq' : has.gemini ? 'gemini' : null;
}

async function askGemini(platform, candidates, context) {
  if (window.__turboApi) return window.__turboApi(platform, candidates, context);
  const r = await fetch('/api/ai/gemini', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json', 'X-Nexus': '1' }, body: JSON.stringify({ platform, candidates, context }), signal: AbortSignal.timeout(8000) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(j.error || `Gemini failed (${r.status})`), { code: j.code, status: r.status, retryAfterSec: j.retryAfterSec });
  return j;
}

// Groq's free tier allows ~200k tokens a day per model, and the server moves to the next Groq model when one runs dry,
// so Nexus counts on about three models' worth (540k). The pacer spreads calls so that lasts a trading session:
// it remembers what each call cost (last 24 h, this browser) and spaces calls to fit — at most one every 15 s.
export const groqPace = {
  budget: 540000, key: 'nexus.groq.usage', fast: false, // fast = Turbo on free rein: ask every round, no spacing
  log() { try { return JSON.parse(localStorage.getItem(this.key) || '[]').filter((x) => Date.now() - x.t < 864e5); } catch { return []; } },
  record(tok) { const l = this.log(); l.push({ t: Date.now(), tok: Math.round(tok || 700) }); try { localStorage.setItem(this.key, JSON.stringify(l.slice(-3000))); } catch { /* */ } },
  used() { return this.log().reduce((a, x) => a + x.tok, 0); },
  avg() { const l = this.log().slice(-20); return l.length ? l.reduce((a, x) => a + x.tok, 0) / l.length : 700; },
  gapS() { return Math.round(Math.min(180, Math.max(15, (3 * 3600 * this.avg()) / this.budget))); }, // fit ~3 h of busy trading into the budget, at most 1 call per 15 s
  last() { const l = this.log(); return l.length ? l[l.length - 1].t : 0; },
  waitS() {
    if (this.used() + this.avg() > this.budget) { const first = this.log()[0]; return first ? Math.ceil((first.t + 864e5 - Date.now()) / 1000) : 0; }
    return Math.max(0, Math.ceil((this.last() + this.gapS() * 1000 - Date.now()) / 1000));
  },
  ready() { return this.fast || this.waitS() === 0; },
  // Reviews and Crypto calls are not spaced out — only the daily budget can stop Groq (then Jev decides alone).
  hasBudget() { return this.used() + this.avg() <= this.budget; },
};

async function askGroq(platform, candidates, context) {
  // Deriv: send Groq a compact shortlist (6 best, short field names) — about a third of the tokens.
  const p1 = (x) => (x == null || !isFinite(x) ? null : Math.round(x * 1000) / 10);
  const cands = platform === 'deriv' ? candidates.slice(0, 6).map((c) => ({ id: c.id, mkt: c.market, setup: c.setup, type: c.family, sig: c.signal, n: c.shadowN, win: p1(c.shadowWin), be: p1(c.breakeven), pay: c.paysPct, ev: c.evPct, ...(c.state === 'PROBATION' ? { prob: true } : {}), ...(c.jevVotePct != null ? { jev: c.jevVotePct } : {}) })) : candidates;
  const ctx = platform === 'deriv' ? { mode: context.mode, ...(context.free ? { free: true } : {}), recent: context.recentPicks, ...(context.jevPick ? { jevPick: context.jevPick } : {}), ...(context.lessons ? { lessons: context.lessons } : {}) } : context;
  if (window.__turboApi) { const r = await window.__turboApi(platform, platform === 'deriv' ? candidates.slice(0, 6) : candidates, context); groqPace.record(r.usage?.total_tokens); return r; }
  const r = await fetch('/api/ai/turbo', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json', 'X-Nexus': '1' }, body: JSON.stringify({ platform, candidates: cands, context: ctx }), signal: AbortSignal.timeout(8000) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(j.error || `Turbo AI failed (${r.status})`), { code: j.code, status: r.status, retryAfterSec: j.retryAfterSec });
  groqPace.record(j.usage?.total_tokens);
  return j;
}

// Jev + Groq hand in hand: Jev (sub-second) reads the whole shortlist and votes; its top 3 go to Groq with
// Jev's vote attached; Groq (reasoning) makes the final call. If either is down, the other decides alone.
export async function askBoth(candidates, context = {}, onStage = () => {}) {
  const t0 = Date.now();
  let jev = null, jevErr = null;
  try { jev = await askJevDeriv(candidates, { ...context, mode: 'takeover' }, onStage); } catch (e) { jevErr = e; }
  if (jev?.ok === false) { jevErr = Object.assign(new Error(jev.error || jev.summary || 'Jev unavailable'), { status: jev.status }); jev = null; }
  if (!jev) {
    onStage('groq');
    try {
      const g = await askGroq('deriv', candidates, context);
      return { ...g, brain: 'groq', jevError: jevErr?.message || 'error', jevStatus: jevErr?.status, summary: `Groq alone (Jev unavailable: ${jevErr?.message || 'error'}) — ${g.summary || ''}` };
    } catch (e) {
      return { ok: true, brain: 'groq', groqError: e.message, summary: `AI unavailable (${e.message}); no trade this round`, decisions: candidates.map(c => ({ id: c.id, action: 'SKIP', confidence: 0, reason: 'Groq unavailable' })) };
    }
  }
  const vote = new Map(jev.decisions.map((d) => [d.id, d.confidence]));
  const jevPick = jev.decisions.find((d) => d.action === 'TAKE')?.id;
  const jevTop = jevPick ? vote.get(jevPick) : 0;
  // Save Groq's daily budget: when Jev is clearly sure, or Groq is resting between paced calls, Jev decides alone.
  if (jevTop >= 75 || !groqPace.ready()) { // Groq has the final say unless Jev is very sure
    const why = jevTop >= 75 ? `Jev ${jevTop}% sure — Groq not needed` : `Groq resting (pacing its daily budget, next call in ${groqPace.waitS()} s)`;
    return { ...jev, brain: 'jev', groqSkipped: true, summary: `${jev.summary} · ${why}` };
  }
  const shortlist = [...candidates].filter((c) => vote.has(c.id)).sort((a, b) => vote.get(b.id) - vote.get(a.id)).slice(0, 3).map((c) => ({ ...c, jevVotePct: vote.get(c.id) }));
  let g;
  onStage('groq');
  try { g = await askGroq('deriv', shortlist, { ...context, jevPick, jevLatencyMs: jev.latencyMs }); }
  catch (e) {
    if (isAITimeout(e)) return { ...skipAI(candidates, 'Turbo AI', e.message, t0), brain: 'groq', groqError: e.message, groqStatus: e.status };
    return { ...jev, brain: 'jev', groqError: e.message, groqStatus: e.status, groqRetryAfterSec: e.retryAfterSec, summary: `${jev.summary} — Groq unavailable (${e.message}), Jev decided alone`, decisions: jev.decisions.map((d) => ({ ...d, action: context.mode === 'takeover' || d.confidence >= 50 ? d.action : 'SKIP' })) };
  }
  const take = g.decisions.find((d) => d.action === 'TAKE');
  const label = (id) => { const c = candidates.find((x) => x.id === id); return c ? `${c.setup} on ${c.market}` : id; };
  const agree = take && take.id === jevPick;
  const summary = take ? `Jev shortlisted ${shortlist.length} (${jev.latencyMs} ms) · Groq took ${label(take.id)}${agree ? ' — both agree' : ` — Jev preferred ${label(jevPick)}`}` : `Jev shortlisted ${shortlist.length} · Groq skipped all${g.summary ? ` — ${g.summary}` : ''}`;
  const decisions = candidates.map((c) => {
    const gd = g.decisions.find((d) => d.id === c.id);
    return gd ? { ...gd, reason: `${gd.reason}${vote.has(c.id) ? ` · Jev ${vote.get(c.id)}%` : ''}` } : { id: c.id, action: 'SKIP', confidence: vote.get(c.id) ?? 0, reason: vote.has(c.id) ? `Jev ${vote.get(c.id)}% — not shortlisted` : '' };
  });
  return { ok: true, brain: 'both', agree: !!agree, model: `jev + ${g.model}`, latencyMs: Date.now() - t0, summary, decisions };
}

// Jev picks one Deriv trade (or, in co-pilot mode, may pick "none") from Nexus's shortlist.
export async function askJevDeriv(candidates, context = {}, onStage = () => {}) {
  onStage('jev');
  // Lean prompt: Nexus has already ranked the candidates, so Jev sees the best 6 with rounded numbers —
  // fewer input tokens (cheaper, faster) without dropping anything it decides on.
  const top = candidates.slice(0, 6);
  const r1 = (x) => (x == null || !isFinite(x) ? undefined : Math.round(x * 10) / 10);
  const recent = (context.recentPicks || []).map((x) => x.split('@')[0]);
  const opt = (i) => `trade_${i + 1}`;
  const state = { context: { mode: context.mode, open_trades: context.open, session_pl: context.sessionPL, recently_used_trade_types: recent, ...(context.lessons ? { lessons_from_closed_trades: context.lessons } : {}) } };
  // Win rates go as percentages with one decimal (63.6 vs 61.2) — as fractions rounded to one decimal they'd all read 0.6.
  const pct = (x) => (x == null || !isFinite(x) ? undefined : Math.round(x * 1000) / 10);
  top.forEach((c, i) => { state[opt(i)] = { market: c.market, setup: c.setup, trade_type: c.family, signal_strength: r1(c.signal), shadow_trades: c.shadowN, shadow_win_rate_pct: pct(c.shadowWin), breakeven_win_rate_pct: pct(c.breakeven), edge_pts: c.shadowWin != null ? pct(c.shadowWin - c.breakeven) : undefined, expected_value_pct: r1(c.evPct), ...(c.state === 'PROBATION' ? { on_probation: true } : {}), ...(recent.includes(c.family) ? { used_recently: true } : {}) }; });
  // Same shortlist as a moment ago (nothing moved) → reuse Jev's answer instead of paying for it again.
  const sig = JSON.stringify([context.mode, !!context.free, recent, context.lessons?.mode, top.map((c) => [c.id, r1(c.signal), c.shadowN, pct(c.shadowWin)])]);
  if (jevMemo.sig === sig && Date.now() - jevMemo.at < 20000) return { ...jevMemo.out, latencyMs: 0, cached: true, summary: `${jevMemo.out.summary} (unchanged — reused)` };
  const criteria = Object.fromEntries(top.map((c, i) => [opt(i), null]));
  if (!context.free) criteria.none = null; // may skip — except in Turbo on free rein, where the AI always picks one (as before)
  const q = { pick: { type: 'choice', instructions: `Pick the ONE Deriv trade most likely to win right now. Favour a large edge_pts (shadow_win_rate_pct above breakeven_win_rate_pct) on many shadow_trades, then strong signal_strength. Prefer a trade_type that was not used recently.${context.lessons && context.lessons.mode !== 'normal' ? ' Recent trades have been losing: pick only the trade with the clearly highest win chance, and never one listed under avoid.' : ''}${context.lessons?.favour?.length ? ' Setups listed under favour have been winning.' : ''} ${context.free ? 'Always pick one.' : 'Answer none if none of them is clearly good.'}`, criteria } };
  const t0 = Date.now();
  const call = window.__jevApi ? window.__jevApi(state, q, 'deriv') : (async () => {
    const r = await fetch('/api/ai/jev', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json', 'X-Nexus': '1' }, body: JSON.stringify({ state, questions: q, tag: 'deriv' }), signal: AbortSignal.timeout(10000) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw Object.assign(new Error(j.error || `Jev failed (${r.status})`), { status: r.status, retryAfterSec: j.retryAfterSec || Number(r.headers?.get?.('retry-after')), code: j.code });
    return j;
  })();
  let a;
  try { a = await call; }
  catch (e) {
    const error = e?.message || 'Jev failed';
    return { ...skipAI(top, 'Jev', error, t0), model: 'jev', brain: 'jev', jevError: error, jevStatus:e.status, retryAfterSec:e.retryAfterSec };
  }
  if (!a || typeof a !== 'object' || !a.answers?.pick) {
    const error = 'Jev returned no usable answer';
    return { ...skipAI(top, 'Jev', error, t0), model: 'jev', brain: 'jev', jevError: error };
  }
  const out = jevResult(a, top, opt, t0);
  Object.assign(jevMemo, { sig, at: Date.now(), out });
  return out;
}
const jevMemo = { sig: null, at: 0, out: null };
function jevResult(a, top, opt, t0) {
  const choice = a.answers?.pick?.choice; const prob = a.answers?.pick?.probs?.[choice] ?? 0;
  const idx = top.findIndex((c, i) => opt(i) === choice); const chosen = idx >= 0 ? top[idx] : null;
  return {
    ok: true, model: 'jev', latencyMs: a.ms ?? Date.now() - t0,
    summary: chosen ? `Jev picked ${chosen.setup} on ${chosen.market} (${Math.round(prob * 100)}% of its vote)` : 'Jev: nothing worth taking this round',
    decisions: top.map((c, i) => ({ id: c.id, action: c === chosen ? 'TAKE' : 'SKIP', confidence: Math.round((a.answers?.pick?.probs?.[opt(i)] ?? 0) * 100), reason: c === chosen ? 'Jev\'s pick' : '' })),
  };
}

export async function askTurbo(platform, candidates, context, engine = 'groq', onStage = () => {}) {
  if (platform === 'deriv' && engine === 'trio') {
    const start = Date.now();
    const compact = candidates.slice(0, 6).map(c => ({ id: c.id, mkt: c.market, setup: c.setup, type: c.family, sig: c.signal, n: c.shadowN, win: c.shadowWin == null ? null : +(c.shadowWin * 100).toFixed(1), be: +(c.breakeven * 100).toFixed(1), pay: c.paysPct, ev: c.evPct }));
    onStage('jev');
    const results = await Promise.allSettled([
      askJevDeriv(candidates, context),
      groqPace.hasBudget() ? askGroq('deriv', candidates, context) : Promise.reject(new Error('Groq budget resting')),
      askGemini('deriv', compact, context),
    ]);
    const timeout = results.find(r => r.status === 'rejected' && isAITimeout(r.reason));
    if (timeout) return { ...skipAI(candidates, 'Turbo AI', timeout.reason?.message || 'request timed out', start), brain: 'trio' };
    const available = results.filter(r => r.status === 'fulfilled' && r.value?.ok !== false).map(r => r.value);
    const votes = new Map();
    for (const r of available) for (const d of r.decisions || []) if (d.action === 'TAKE') {
      const v = votes.get(d.id) || { count: 0, confidence: 0 }; v.count++; v.confidence += d.confidence || 0; votes.set(d.id, v);
    }
    const agreed = [...votes].filter(([, v]) => v.count >= 2).sort((a, b) => b[1].count - a[1].count || b[1].confidence - a[1].confidence)[0];
    return { ok: true, brain: 'trio', availableBrains: ['jev', 'groq', 'gemini'].filter((_, i) => results[i].status === 'fulfilled'), model: available.map(r => r.model).join(' + '), latencyMs: Date.now() - start,
      summary: agreed ? `${agreed[1].count}/${available.length} AIs agreed on a trade` : `${available.length}/3 AIs answered; no two agreed`,
      decisions: candidates.map(c => ({ id: c.id, action: agreed?.[0] === c.id ? 'TAKE' : 'SKIP', confidence: agreed?.[0] === c.id ? Math.round(agreed[1].confidence / agreed[1].count) : 0, reason: agreed?.[0] === c.id ? 'At least two independent AI votes' : '' })) };
  }
  if (engine === 'gemini') {
    onStage('gemini');
    try { return { ...(await askGemini(platform, platform === 'deriv' ? candidates.slice(0, 6).map(c => ({ id: c.id, mkt: c.market, setup: c.setup, type: c.family, sig: c.signal, n: c.shadowN, win: c.shadowWin == null ? null : +(c.shadowWin * 100).toFixed(1), be: +(c.breakeven * 100).toFixed(1), pay: c.paysPct, ev: c.evPct })) : candidates, context)), brain: 'gemini' }; }
    catch (e) { return { ok: false, brain: 'gemini', status:e.status, retryAfterSec:e.retryAfterSec, error: e.message, summary: `Gemini unavailable (${e.message}); no trade this round`, decisions: candidates.map(c => ({ id: c.id, action: 'SKIP', confidence: 0, reason: 'Gemini unavailable' })) }; }
  }
  if (platform === 'deriv' && engine === 'both') return askBoth(candidates, context, onStage);
  if (platform === 'deriv' && engine === 'jev') return askJevDeriv(candidates, context, onStage);
  onStage('groq');
  if (platform === 'deriv') {
    try { return await askGroq(platform, candidates, context); }
    catch (e) { return { ok: false, brain: 'groq', status:e.status, retryAfterSec:e.retryAfterSec, error: e.message, summary: `Groq unavailable (${e.message}); no trade this round`, decisions: candidates.map(c => ({ id: c.id, action: 'SKIP', confidence: 0, reason: 'Groq unavailable' })) }; }
  }
  if (window.__turboApi) return window.__turboApi(platform, candidates, context);
  const r = await fetch('/api/ai/turbo', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json', 'X-Nexus': '1' }, body: JSON.stringify({ platform, candidates, context }), signal: AbortSignal.timeout(8000) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(j.error || `Turbo AI failed (${r.status})`), { code: j.code });
  return j;
}
// Simulator stand-in (only with ?sim): picks the strongest candidate with a simple rule, so the pipeline can be tested.
export function installTurboSim() {
  // Jev stand-in: strongest signal, avoiding recently used trade types.
  window.__jevApi = window.__jevApi || (async (state, q) => {
    await new Promise((r) => setTimeout(r, 250));
    const answers = {};
    if (q.verdict) { const x = state.setup || {}; const sc = x.signal_strength ?? x.score ?? 60; const ok = sc >= 50; answers.verdict = { choice: ok ? 'take' : 'skip', probs: ok ? { take: 0.72, skip: 0.28 } : { take: 0.2, skip: 0.8 } }; }
    if (q.pick) {
      const opts = Object.keys(q.pick.criteria).filter((o) => o !== 'none');
      const best = opts.sort((a, b) => (state[a].used_recently ? 1 : 0) - (state[b].used_recently ? 1 : 0) || (state[b].signal_strength ?? state[b].score) - (state[a].signal_strength ?? state[a].score))[0];
      answers.pick = { choice: best, probs: Object.fromEntries(opts.map((o) => [o, o === best ? 0.55 : 0.45 / Math.max(1, opts.length - 1)])) };
    }
    for (const k of Object.keys(q).filter((x) => x.startsWith('pos_'))) { const p = state[`position_${k.slice(4)}`] || {}; const bad = p.profit_in_R < -0.6 || (p.best_R_reached >= 1.5 && p.profit_in_R < 0.3); answers[k] = { choice: bad ? 'close' : 'hold', probs: bad ? { close: 0.8, hold: 0.2 } : { close: 0.1, hold: 0.9 } }; }
    return { answers, ms: 250 };
  });
  window.__turboApi = async (platform, candidates, context = {}) => {
    await new Promise((r) => setTimeout(r, 400));
    if (platform === 'deriv' && context.mode === 'takeover') { // takeover: take the strongest signal whose trade type wasn't used recently
      const recent = (context.recentPicks || []).map((x) => x.split('@')[0]);
      const pick = [...candidates].sort((a, b) => (recent.includes(a.family) ? 1 : 0) - (recent.includes(b.family) ? 1 : 0) || b.signal - a.signal)[0];
      return { ok: true, model: 'sim-turbo', latencyMs: 400, summary: `Simulated takeover: ${pick.family} on ${pick.market}`, decisions: candidates.map((c) => ({ id: c.id, action: c === pick ? 'TAKE' : 'SKIP', confidence: c === pick ? 65 : 30, reason: c === pick ? 'Strong signal, fresh trade type (sim)' : 'Not this round (sim)' })) };
    }
    if (platform === 'capital') {
      const pick = candidates.length && (context.slots ?? 1) > 0 ? [...candidates].sort((a, b) => (b.sc ?? 0) - (a.sc ?? 0))[0] : null;
      const closes = (context.pos || []).filter((p) => p.r < -0.6 || (p.mfe >= 1.5 && p.r < 0.3)).map((p) => ({ id: String(p.id), reason: 'Idea broken (sim)' }));
      return { ok: true, model: 'sim-groq', latencyMs: 400, summary: pick ? `Simulated: open ${pick.mkt}` : 'Simulated: nothing to open', closes, usage: { total_tokens: 600 }, decisions: candidates.map((c) => ({ id: c.id, action: c === pick ? 'TAKE' : 'SKIP', confidence: c === pick ? 68 : 20, reason: c === pick ? 'Best score (sim)' : '' })) };
    }
    const score = (c) => (platform === 'deriv' ? (c.shadowWin ?? 0) - (c.breakeven ?? 1) : (c.score ?? 0) / 100 + (c.rr ?? 0) / 10);
    const best = [...candidates].sort((a, b) => score(b) - score(a))[0];
    return { ok: true, model: 'sim-turbo', latencyMs: 400, summary: 'Simulated Turbo AI', decisions: candidates.map((c) => ({ id: c.id, action: c === best && score(c) > (platform === 'deriv' ? 0 : 0.9) ? 'TAKE' : 'SKIP', confidence: c === best ? 70 : 30, reason: c === best ? 'Strongest evidence in this batch (sim)' : 'Weaker than best candidate (sim)' })) };
  };
}

// ---------------------------------------------------------------- Nexus Crypto
// Groq makes a slower, considered call on the coin Nexus is trading: buy, sell or neither. ctx = trend, order book,
// recent returns, fees, position, free (true = the AI trades on its own, not only with Nexus's trend), lessons.
// Returns { side: 'buy'|'sell'|null, conf 0-1, why, ms, model }.
export async function askCryptoGroq(ctx) {
  const t0 = Date.now();
  const g = await askGroq('crypto', [{ id: 'buy' }, { id: 'sell' }], ctx);
  const t = g.decisions?.find((d) => d.action === 'TAKE');
  return { side: t ? t.id : null, conf: t ? Math.max(0, Math.min(1, (t.confidence || 0) / 100)) : 0, why: (t?.reason || g.summary || '').slice(0, 140), ms: g.latencyMs ?? Date.now() - t0, model: g.model };
}
export async function askCryptoGemini(ctx) {
  const g = await askGemini('crypto', [{ id: 'buy' }, { id: 'sell' }], ctx);
  const t = g.decisions?.find(d => d.action === 'TAKE');
  return { side: t ? t.id : null, conf: t ? Math.max(0, Math.min(1, (t.confidence || 0) / 100)) : 0, why: (t?.reason || g.summary || '').slice(0, 140), ms: g.latencyMs, model: g.model };
}

// ---------------------------------------------------------------- Nexus Capital
// The AI runs the book: picks the ONE shot to open (or none) and says which open positions to close.
// cands: [{ id, market, mode, dir, state, score, rr, spreadRiskPct, regime, extATR }]
// pos:   [{ id, market, dir, mode, r, mfe, age }]  (id = dealId)
// Returns { brain, model, latencyMs, summary, take: {id, confidence, reason}|null, closes: [{id, reason}] }.
const capC = (c) => ({ id: c.id, mkt: c.market, mode: c.mode, dir: c.dir, st: c.state === 'PRIME' ? 'PRIME' : 'ZONE', sc: c.score, rr: c.rr, spr: c.spreadRiskPct, reg: c.regime, ext: c.extATR });
const capP = (p) => ({ id: p.id, mkt: p.market, dir: p.dir, mode: p.mode, r: p.r, mfe: p.mfe, age: p.age });

async function capGroq(cands, pos, slots, lessons = null) {
  const t0 = Date.now();
  const g = await askGroq('capital', cands.slice(0, 6).map(capC), { pos: pos.map(capP), slots, ...(lessons ? { lessons } : {}) });
  const t = g.decisions?.find((d) => d.action === 'TAKE');
  return { brain: 'groq', model: g.model, latencyMs: g.latencyMs ?? Date.now() - t0, summary: g.summary || '', take: t ? { id: t.id, confidence: t.confidence, reason: t.reason } : null, closes: g.closes || [] };
}

async function capJev(cands, pos, slots, lessons = null) {
  const top = slots > 0 ? cands.slice(0, 6) : [];
  const P = pos.slice(0, top.length ? 5 : 6); // Jev takes up to 6 questions per call
  const opt = (i) => `trade_${i + 1}`;
  const state = { book: { free_slots: slots, open_positions: pos.length }, ...(lessons ? { lessons_from_closed_trades: lessons } : {}) };
  top.forEach((c, i) => { state[opt(i)] = { market: c.market, mode: c.mode, direction: c.dir, setup_state: c.state === 'PRIME' ? 'all gates passed' : 'entry zone, momentum pending', score: c.score, reward_to_risk: c.rr, spread_pct_of_risk: c.spreadRiskPct, regime: c.regime, atr_from_zone: c.extATR }; });
  P.forEach((p, i) => { state[`position_${i + 1}`] = { market: p.market, direction: p.dir, mode: p.mode, profit_in_R: p.r, best_R_reached: p.mfe, minutes_open: p.age }; });
  const questions = {};
  if (top.length) {
    const criteria = Object.fromEntries(top.map((c, i) => [opt(i), null])); criteria.none = null;
    questions.pick = { type: 'choice', instructions: `Pick the ONE CFD trade to open now: prefer all gates passed, high score, reward_to_risk of 1.5 or more and a low spread cost. Answer none if all look poor.${lessons && lessons.mode !== 'normal' ? ' Recent trades have been losing: answer none unless one is clearly strong, and never a market listed under avoid.' : ''}`, criteria };
  }
  P.forEach((p, i) => { questions[`pos_${i + 1}`] = { type: 'choice', instructions: `Should position_${i + 1} be closed now? Close only if the trade idea is broken (well below entry and moving against it, or a large profit mostly given back). Otherwise hold — stops and trailing are managed.`, criteria: { hold: 'keep the position open', close: 'close it now' } }; });
  if (!Object.keys(questions).length) return { brain: 'jev', model: 'jev', latencyMs: 0, summary: 'Nothing to review', take: null, closes: [] };
  const t0 = Date.now();
  const a = window.__jevApi ? await window.__jevApi(state, questions, 'capital') : await (async () => {
    const r = await fetch('/api/ai/jev', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json', 'X-Nexus': '1' }, body: JSON.stringify({ state, questions, tag: 'capital' }), signal: AbortSignal.timeout(10000) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw Object.assign(new Error(j.error || `Jev failed (${r.status})`), { status: r.status, retryAfterSec: j.retryAfterSec || Number(r.headers?.get?.('retry-after')), code: j.code });
    return j;
  })();
  const pk = a.answers?.pick; const idx = top.findIndex((c, i) => opt(i) === pk?.choice);
  const take = idx >= 0 ? { id: top[idx].id, confidence: Math.round((pk.probs?.[pk.choice] ?? 0) * 100), reason: 'Jev\'s pick' } : null;
  // Closing is a real decision: Jev must lean clearly towards "close" (≥ 65 % of its vote).
  const closes = P.map((p, i) => ({ p, q: a.answers?.[`pos_${i + 1}`] })).filter(({ q }) => q?.choice === 'close' && (q.probs?.close ?? 1) >= 0.65).map(({ p, q }) => ({ id: p.id, reason: `Jev ${Math.round((q.probs?.close ?? 1) * 100)}% for closing` }));
  const c = take && top[idx];
  return { brain: 'jev', model: 'jev', latencyMs: a.ms ?? Date.now() - t0, summary: `${c ? `Jev picked ${c.market} ${c.mode} ${c.dir} (${take.confidence}%)` : top.length ? 'Jev: nothing worth opening' : slots > 0 ? 'No new shots — reviewed open positions' : 'All slots in use'}${closes.length ? ` · close ${closes.length}` : ''}`, take, closes, probs: pk?.probs, top };
}

// Capital's combined brain needs independent agreement. Candidate and position IDs are still checked
// against Nexus's current shortlist/book before this result can reach the execution path.
export function capitalConsensus(votes, candidates, positions) {
  const allowed = new Set(candidates.map(c => String(c.id)));
  const open = new Set(positions.map(p => String(p.id)));
  const tally = new Map(), closeVotes = new Map();
  for (const v of votes) {
    const id = v?.take?.id == null ? null : String(v.take.id);
    if (id && allowed.has(id)) {
      const list = tally.get(id) || []; list.push(v); tally.set(id, list);
    }
    const seenClose = new Set();
    for (const c of v?.closes || []) if (open.has(String(c.id)) && !seenClose.has(String(c.id))) {
      seenClose.add(String(c.id));
      const list = closeVotes.get(String(c.id)) || []; list.push({ by: v.brain, reason: c.reason }); closeVotes.set(String(c.id), list);
    }
  }
  const picked = [...tally].find(([, approvals]) => approvals.length >= 2);
  const take = picked ? { id: picked[0], confidence: Math.round(picked[1].reduce((n, v) => n + (Number(v.take.confidence) || 0), 0) / picked[1].length), reason: `${picked[1].length} AI votes: ${picked[1].map(v => v.brain).join(', ')}` } : null;
  const closes = [...closeVotes].filter(([, approvals]) => approvals.length >= 2).map(([id, approvals]) => ({ id, reason: `${approvals.length} AI votes to close: ${approvals.map(v => v.by).join(', ')}` }));
  return { take, closes };
}

export async function askCapital(engine, cands, pos, { slots = 1, onStage = () => {}, lessons = null } = {}) {
  if (engine === 'trio') {
    const start = Date.now(); onStage('jev');
    let jev = null, jevError = null;
    try { jev = await capJev(cands, pos, slots, lessons); } catch (e) { jevError = e; }
    const ranked = jev?.top?.length ? [...jev.top].sort((a, b) => (jev.probs?.[`trade_${jev.top.indexOf(b) + 1}`] || 0) - (jev.probs?.[`trade_${jev.top.indexOf(a) + 1}`] || 0)) : cands;
    const shortlist = [...(jev?.take ? cands.filter(c => c.id === jev.take.id) : []), ...ranked].filter((c, i, all) => all.findIndex(x => x.id === c.id) === i).slice(0, 3);
    onStage('trio');
    const [groq, gemini] = await Promise.allSettled([
      groqPace.ready() ? capGroq(shortlist, pos, slots, lessons) : Promise.reject(new Error('Groq resting')),
      askGemini('capital', shortlist.map(capC), { pos: pos.map(capP), slots, ...(lessons ? { lessons } : {}) }).then(g => { const t = g.decisions?.find(d => d.action === 'TAKE'); return { brain: 'gemini', model: g.model, take: t ? { id: t.id, confidence: t.confidence, reason: t.reason } : null, closes: g.closes || [] }; }),
    ]);
    const votes = [jev, groq.status === 'fulfilled' ? groq.value : null, gemini.status === 'fulfilled' ? gemini.value : null].filter(Boolean);
    const result = capitalConsensus(votes, shortlist, pos);
    const unavailable = [jevError && 'Jev', groq.status === 'rejected' && 'Groq', gemini.status === 'rejected' && 'Gemini'].filter(Boolean);
    return { brain: 'jev+groq+gemini', model: votes.map(v => v.model).filter(Boolean).join(' + '), latencyMs: Date.now() - start, ...result,
      votes: votes.map(v => ({ by: v.brain, take: v.take, closes: v.closes })),
      summary: `${votes.length}/3 AIs answered${unavailable.length ? ` (${unavailable.join(', ')} unavailable)` : ''} · ${result.take ? `${result.take.reason} chose ${result.take.id}` : 'no two votes for an entry'}${result.closes.length ? ` · ${result.closes.length} agreed close(s)` : ''}` };
  }
  if (engine === 'gemini') {
    onStage('gemini');
    try {
      const g = await askGemini('capital', cands.slice(0, 6).map(capC), { pos: pos.map(capP), slots, ...(lessons ? { lessons } : {}) });
      const t = g.decisions?.find(d => d.action === 'TAKE');
      return { brain: 'gemini', model: g.model, latencyMs: g.latencyMs, summary: g.summary, take: t ? { id: t.id, confidence: t.confidence, reason: t.reason } : null, closes: g.closes || [] };
    } catch (e) { return { brain: 'gemini', status:e.status, retryAfterSec:e.retryAfterSec, error: e.message, summary: `Gemini unavailable (${e.message}); no action`, take: null, closes: [] }; }
  }
  if (engine === 'groq') { onStage('groq'); try { return await capGroq(cands, pos, slots, lessons); } catch (e) { return { brain: 'groq', status:e.status, retryAfterSec:e.retryAfterSec, error: e.message, summary: `Groq unavailable (${e.message}); no action`, take: null, closes: [] }; } }
  onStage('jev');
  if (engine === 'jev') return capJev(cands, pos, slots, lessons);
  // both: Jev reads everything first; Groq has the final say on the top 3 when it isn't resting and Jev isn't sure.
  let j, jerr;
  try { j = await capJev(cands, pos, slots, lessons); } catch (e) { jerr = e; }
  if (!j) { onStage('groq'); const g = await capGroq(cands, pos, slots, lessons); return { ...g, summary: `Groq alone (Jev unavailable: ${jerr?.message}) — ${g.summary}` }; }
  if ((j.take?.confidence ?? 0) >= 75 || !groqPace.ready() || (!j.top?.length && !j.closes.length)) return { ...j, votes: [j], summary: `${j.summary}${groqPace.ready() ? '' : ' · Groq resting'}` };
  const order = (j.top || []).map((c, i) => ({ c, v: Math.round((j.probs?.[`trade_${i + 1}`] ?? 0) * 100) })).sort((a, b) => b.v - a.v).slice(0, 3).map((x) => x.c);
  onStage('groq');
  try {
    const g = await capGroq(order, pos, slots, lessons);
    const agree = g.take && g.take.id === j.take?.id;
    return { ...g, brain: 'jev+groq', model: `jev + ${g.model}`, agree, votes: [j, g], summary: `Jev shortlisted ${order.length} · Groq ${g.take ? `took it${agree ? ' — both agree' : ''}` : 'skipped'}${g.closes.length ? ` · close ${g.closes.length}` : ''}` };
  } catch (e) { return { ...j, votes: [j], summary: `${j.summary} — Groq unavailable (${e.message}), Jev decided alone` }; }
}

// ---------------------------------------------------------------- AI reviewer (both platforms)
// Nexus found a trade and is about to place it: one quick yes/no from the AI first. Nexus is chasing entries and
// bursts, so the review must be fast — Jev (sub-second) answers first; Groq weighs in whenever Jev isn't clearly sure
// (30–75 %) — every time, with no spacing between reviews — or when Groq is the only AI switched on.
// engine: 'both' | 'split' | 'jev' | 'groq'. setup: plain facts about the trade.
// Returns { accept, by: 'jev'|'groq'|'jev+groq', confidence 0-100, reason, ms }. Throws when no AI could answer.
export async function reviewTrade(platform, setup, engine, { groqCand = null, minConf = 0, lessons = null } = {}) {
  if (engine === 'trio') {
    const start = Date.now();
    const [jev, groq, gemini] = await Promise.allSettled([
      reviewTrade(platform, setup, 'jev', { groqCand, minConf, lessons }),
      groqPace.hasBudget() ? reviewTrade(platform, setup, 'groq', { groqCand, minConf, lessons }) : Promise.reject(new Error('Groq budget resting')),
      reviewTrade(platform, setup, 'gemini', { groqCand, minConf, lessons }),
    ]);
    const votes = [jev, groq, gemini].filter(x => x.status === 'fulfilled').map(x => x.value);
    const approvals = votes.filter(x => x.accept);
    return { accept: approvals.length >= 2, by: 'jev+groq+gemini', votes: votes.map(x => ({ by: x.by, accept: x.accept, confidence: x.confidence, reason: x.reason })), confidence: approvals.length ? Math.round(approvals.reduce((n, x) => n + x.confidence, 0) / approvals.length) : 0,
      reason: `${approvals.length}/${votes.length} available AIs accepted${votes.length < 2 ? ' — waiting for two independent answers' : ''}`, ms: Date.now() - start };
  }
  if (engine === 'gemini') {
    const cand = groqCand || { id: 'review', ...setup };
    try {
      const g = await askGemini(platform, [cand], { mode: 'assist', slots: 1, ...(lessons ? { lessons } : {}) });
      const d = g.decisions?.[0], accept = d?.action === 'TAKE' && d.confidence >= minConf;
      return { accept, by: 'gemini', confidence: d?.confidence || 0, reason: `Gemini ${accept ? 'accepted' : 'passed'}${d?.reason ? ` — ${d.reason}` : ''}`, ms: g.latencyMs };
    } catch (e) { return { accept: false, by: 'gemini', confidence: 0, reason: `Gemini unavailable (${e.message})`, ms: null }; }
  }
  const t0 = Date.now();
  const useJev = engine !== 'groq' || !groqPace.hasBudget();
  let jev = null, jerr = null;
  if (useJev) {
    try {
      const state = { setup, ...(lessons ? { lessons_from_closed_trades: lessons } : {}) };
      const questions = { verdict: { type: 'choice', instructions: platform === 'deriv'
        ? 'Nexus wants to place this Deriv trade right now. Take it only if the signal is strong and its win rate is clearly above the break-even win rate.'
        : 'Nexus wants to open this CFD trade right now. Take it only if the setup is clean: good score, reward-to-risk of at least 1.5 after spread and a low spread cost.',
        criteria: { take: 'place the trade now', skip: 'do not place it' } } };
      const a = window.__jevApi ? await window.__jevApi(state, questions, `${platform}-review`) : await (async () => {
        const r = await fetch('/api/ai/jev', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json', 'X-Nexus': '1' }, body: JSON.stringify({ state, questions, tag: `${platform}-review` }), signal: AbortSignal.timeout(4000) });
        const j = await r.json().catch(() => ({}));
        if (!r.ok) throw Object.assign(new Error(j.error || `Jev failed (${r.status})`), { status: r.status });
        return j;
      })();
      const v = a.answers?.verdict; const p = v?.probs?.take ?? (v?.choice === 'take' ? 1 : 0);
      jev = { accept: v?.choice === 'take' && Math.round(p * 100) >= minConf, by: 'jev', confidence: Math.round(p * 100), reason: `Jev ${Math.round(p * 100)}% take`, ms: a.ms ?? Date.now() - t0 };
    } catch (e) { jerr = e; }
  }
  const fence = jev && jev.confidence >= 30 && jev.confidence <= 75; // Groq double-checks anything Jev isn't clearly sure about
  const wantGroq = groqCand && groqPace.hasBudget() && (engine === 'groq' || (!jev && engine !== 'jev') || ((engine === 'both' || engine === 'split') && fence));
  if (wantGroq) {
    try {
      const g = platform === 'deriv' ? await askGroq('deriv', [groqCand], { mode: 'assist', lessons }) : await askGroq('capital', [groqCand], { pos: [], slots: 1, lessons });
      const d = g.decisions?.[0];
      const accept = d?.action === 'TAKE' && (d?.confidence ?? 0) >= minConf;
      return { accept, by: jev ? 'jev+groq' : 'groq', votes: [...(jev ? [jev] : []), { by: 'groq', accept, confidence: d?.confidence ?? 0, reason: d?.reason }], confidence: d?.confidence ?? 0, reason: `${jev ? `Jev ${jev.confidence}% · ` : ''}Groq ${accept ? 'took it' : 'passed'}${d?.reason ? ` — ${d.reason}` : ''}`, ms: Date.now() - t0 };
    } catch (e) {
      if (!jev) return { accept: false, by: 'groq', confidence: 0, reason: `Groq unavailable (${e.message})`, ms: Date.now() - t0 };
    }
  }
  if (jev) return jev;
  throw jerr || new Error('No AI available to review');
}

