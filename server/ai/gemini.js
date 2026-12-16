// Netlify counterpart to the Sites Gemini route. The key stays server-side.
import { guard, readBody, getSession, sendError } from '../_lib/session.js';

// A key counts only if it looks real, so a placeholder left in Vercel (e.g. PASTE_…) does not switch Gemini on.
export const geminiKey = () => { const k = String(process.env.GEMINI_API_KEY || '').trim(); return k.length >= 20 && !/^(paste|your|changeme|todo|xxx)/i.test(k) ? k : ''; };

export default async function handler(req, res) {
  if (req.method === 'GET') return res.status(200).json({ ok: true, configured: !!geminiKey(), model: 'gemini-2.5-flash' });
  if (!guard(req, res, 'POST')) return;
  try {
    if (!getSession(req) && !getSession(req, 'nexus_a')) return res.status(401).json({ error: 'Sign in to Nexus first' });
    if (!geminiKey()) return res.status(503).json({ error: 'Gemini is not configured', code: 'NoKey' });
    const { platform, candidates, context } = readBody(req);
    if (!['deriv', 'capital', 'crypto'].includes(platform) || !Array.isArray(candidates) || candidates.length > 25 || (!candidates.length && !(platform === 'capital' && context?.pos?.length))) return res.status(400).json({ error: 'Invalid candidates' });
    const ids = new Set(candidates.map(x => String(x.id)));
    const positions = new Set((Array.isArray(context?.pos) ? context.pos : []).map(x => String(x.id)));
    const instruction = {
      deriv: 'Deriv synthetic prices are random. Pick at most one candidate only when its measured win rate exceeds break-even with adequate samples and positive expected value. Null is allowed.',
      capital: 'Review Capital.com CFD candidates and positions. Pick at most one PRIME setup with good reward:risk after spread; close only when a thesis is broken. Null is allowed.',
      crypto: 'Choose buy, sell or null using trend, order flow, volatility and fees. If free is false, follow Nexus trend. Null is allowed.',
    }[platform];
    const prompt = `${instruction}\nReturn only JSON {"take": string|null, "conf": number 0-100, "why": string, "close": [{"id": string, "why": string}]}. Copy IDs exactly: ${JSON.stringify({ candidates, context }).slice(0, 26000)}`;
    const start = Date.now(), model = 'gemini-2.5-flash';
    const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
      method: 'POST', signal: AbortSignal.timeout(18000),
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': geminiKey() },
      body: JSON.stringify({ contents: [{ role: 'user', parts: [{ text: prompt }] }], generationConfig: { temperature: 0.1, responseMimeType: 'application/json', maxOutputTokens: 1200, thinkingConfig: { thinkingBudget: 256 } } }),
    });
    const result = await r.json().catch(() => ({}));
    if (!r.ok) return res.status(r.status === 429 ? 429 : 502).json({ error: r.status === 429 ? 'Gemini rate limit reached' : 'Gemini service unavailable', code: r.status === 429 ? 'RateLimit' : 'ProviderError' });
    const raw = (result.candidates?.[0]?.content?.parts || []).map(x => x.text || '').join('');
    let out; try { out = JSON.parse(raw); } catch { return res.status(502).json({ error: 'Gemini returned invalid JSON' }); }
    const take = out.take == null ? null : String(out.take), conf = Math.max(0, Math.min(100, Number(out.conf) || 0));
    const decisions = candidates.map(c => ({ id: String(c.id), action: ids.has(take) && String(c.id) === take ? 'TAKE' : 'SKIP', confidence: String(c.id) === take ? conf : 0, reason: String(c.id) === take ? String(out.why || '').slice(0, 160) : '' }));
    const closes = (Array.isArray(out.close) ? out.close : []).filter(c => positions.has(String(c.id))).map(c => ({ id: String(c.id), reason: String(c.why || '').slice(0, 120) }));
    return res.status(200).json({ ok: true, model, latencyMs: Date.now() - start, decisions, closes, summary: take && ids.has(take) ? `Gemini: ${String(out.why || '').slice(0, 160)}` : 'Gemini skipped all', usage: { total_tokens: result.usageMetadata?.totalTokenCount || 0 } });
  } catch (err) { sendError(res, err.name === 'TimeoutError' ? Object.assign(new Error('Gemini timed out'), { status: 504 }) : err); }
}
