// Configure secrets in Netlify environment variables; never commit credentials.
// These are the built-in fallbacks, used when a site has no key saved and the server has none set.
// Set NEXUS_NO_BUILTIN_KEYS=1 to disable them entirely (the tests do this).
const env = (k) => String(globalThis.process?.env?.[k] || '');
const OFF = /^(1|true|yes|on)$/i.test(env('NEXUS_NO_BUILTIN_KEYS'));
const pick = (k) => (OFF ? '' : env(k));
export const BUILTIN = {
  AI_GATEWAY_API_KEY: pick('AI_GATEWAY_API_KEY'),
  OPENROUTER_API_KEY: pick('OPENROUTER_API_KEY'),
  ADMIN_PIN: pick('NEXUS_ADMIN_PIN'),
};
