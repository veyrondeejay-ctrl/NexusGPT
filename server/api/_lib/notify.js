// Sends the owner a message: Telegram first, email (Resend) as the backup when Telegram is down or not set up.
import { BUILTIN } from './builtin-keys.js';
import { prefsStore } from './store.js';

const cfg = (k) => globalThis.process?.env?.[k] || BUILTIN[k] || '';
export async function telegramChatId() { return cfg('TELEGRAM_CHAT_ID') || (await (await prefsStore()).get('owner-telegram'))?.chatId || ''; }
export async function channels() {
  return { telegram: !!(cfg('TELEGRAM_BOT_TOKEN') && await telegramChatId()), telegramBot: !!cfg('TELEGRAM_BOT_TOKEN'), email: !!(cfg('RESEND_API_KEY') && cfg('OWNER_EMAIL')) };
}
const maskEmail = (e) => { const [u, d] = String(e).split('@'); return d ? `${u.slice(0, 2)}***@${d}` : ''; };

async function telegram(text) {
  const chat = await telegramChatId(); const tok = cfg('TELEGRAM_BOT_TOKEN');
  if (!tok || !chat) return false;
  const r = await fetch(`https://api.telegram.org/bot${tok}/sendMessage`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ chat_id: chat, text, parse_mode: 'HTML', disable_web_page_preview: true }), signal: AbortSignal.timeout(6000) });
  if (!r.ok) console.warn(`[nexus] Telegram send failed: ${r.status} ${(await r.text().catch(() => '')).slice(0, 160)}`);
  return r.ok;
}
async function email(subject, text) {
  const key = cfg('RESEND_API_KEY'), to = cfg('OWNER_EMAIL');
  if (!key || !to) return false;
  const r = await fetch('https://api.resend.com/emails', { method: 'POST', headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ from: cfg('NEXUS_MAIL_FROM') || 'Nexus <onboarding@resend.dev>', to: [to], subject, text: String(text).replace(/<[^>]+>/g, '') }), signal: AbortSignal.timeout(8000) });
  if (!r.ok) console.warn(`[nexus] Email send failed: ${r.status} ${(await r.text().catch(() => '')).slice(0, 160)}`);
  return r.ok;
}

// Returns where it went, e.g. ['Telegram'] or ['email ve***@gmail.com']; throws if nothing could be sent.
export async function sendOwner(subject, text) {
  const sent = [];
  try { if (await telegram(`<b>${subject}</b>\n${text}`)) sent.push('Telegram'); } catch (e) { console.warn(`[nexus] Telegram: ${e.message}`); }
  if (!sent.length) { try { if (await email(subject, text)) sent.push(`email ${maskEmail(cfg('OWNER_EMAIL'))}`); } catch (e) { console.warn(`[nexus] Email: ${e.message}`); } }
  if (!sent.length) throw Object.assign(new Error('Could not send the code — Telegram and email are not set up (or both are down)'), { status: 503, code: 'NoChannel' });
  return sent;
}

// Finds the owner's chat: they send /start to the bot, then the admin presses "Connect Telegram".
export async function connectTelegram() {
  const tok = cfg('TELEGRAM_BOT_TOKEN');
  if (!tok) throw Object.assign(new Error('Add the Telegram bot token first'), { status: 400 });
  const r = await fetch(`https://api.telegram.org/bot${tok}/getUpdates?limit=20`, { signal: AbortSignal.timeout(6000) });
  const j = await r.json().catch(() => ({}));
  const msg = (j.result || []).map((u) => u.message).filter((m) => m?.chat?.type === 'private').at(-1);
  if (!msg) throw Object.assign(new Error('No message found — open your bot in Telegram, send /start, then try again'), { status: 404 });
  await (await prefsStore()).set('owner-telegram', { chatId: String(msg.chat.id), name: [msg.chat.first_name, msg.chat.username && `@${msg.chat.username}`].filter(Boolean).join(' '), at: Date.now() });
  await telegram('<b>Nexus</b>\nTelegram connected — admin PIN codes will come here.');
  return { name: msg.chat.first_name || msg.chat.username || 'you' };
}
