// Checks your AI keys from .env without trading anything: Groq (Turbo AI) and OpenRouter (Jev).
//   npm run ai-check
import fs from 'node:fs';
try { for (const l of fs.readFileSync(new URL('../.env', import.meta.url), 'utf8').split(/\r?\n/)) { const m = l.match(/^\s*([A-Z0-9_]+)\s*=\s*(.+?)\s*$/); if (m && !l.trim().startsWith('#') && process.env[m[1]] === undefined) process.env[m[1]] = m[2]; } } catch { /* */ }
const out = (name, ok, msg) => console.log(`${ok ? '✓' : '✗'} ${name.padEnd(10)} ${msg}`);
async function groq() {
  const k = process.env.GROQ_API_KEY; if (!k) return out('Groq', false, 'GROQ_API_KEY is not set in .env');
  const r = await fetch('https://api.groq.com/openai/v1/chat/completions', { method: 'POST', headers: { Authorization: `Bearer ${k}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ model: process.env.GROQ_MODEL || 'openai/gpt-oss-120b', messages: [{ role: 'user', content: 'Reply with the single word: ready' }], max_tokens: 20 }), signal: AbortSignal.timeout(15000) });
  const j = await r.json().catch(() => ({}));
  out('Groq', r.ok, r.ok ? `answered "${(j.choices?.[0]?.message?.content || '').trim().slice(0, 30)}" · ${j.model}` : `HTTP ${r.status} ${j.error?.message || ''}`);
}
async function openrouter() {
  const k = process.env.OPENROUTER_API_KEY; if (!k) return out('OpenRouter', false, 'OPENROUTER_API_KEY is not set in .env (Jev)');
  const r = await fetch('https://openrouter.ai/api/v1/key', { headers: { Authorization: `Bearer ${k}` }, signal: AbortSignal.timeout(15000) });
  const j = await r.json().catch(() => ({}));
  out('OpenRouter', r.ok, r.ok ? `key valid · credit used $${Number(j.data?.usage ?? 0).toFixed(2)}${j.data?.limit != null ? ` of $${j.data.limit}` : ''}` : `HTTP ${r.status} ${j.error?.message || ''}`);
}
await Promise.all([groq().catch((e) => out('Groq', false, e.message)), openrouter().catch((e) => out('OpenRouter', false, e.message))]);
console.log('\nThen: npm run local → http://localhost:3000 — the Turbo AI / Jev status shows "configured".');
