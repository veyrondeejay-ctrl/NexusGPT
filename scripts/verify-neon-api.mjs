import assert from 'node:assert/strict';
import crypto from 'node:crypto';

if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is required');
process.env.NEXUS_ACCOUNT_GATE = 'off';
process.env.NEXUS_SESSION_SECRET ||= 'local-neon-verification-secret';
const { createServer } = await import('../tools/devserver.mjs');
const { seal } = await import('../server/api/_lib/session.js');
const { prefsStore } = await import('../server/api/_lib/store.js');
const key = `deriv-verification-${crypto.randomUUID()}`;
const server = createServer();
await new Promise((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', resolve));
const url = `http://127.0.0.1:${server.address().port}/api/prefs`;
const headers = { 'Content-Type': 'application/json', 'X-Nexus': '1', Cookie: `nexus_s0=${seal({ kind: 'pat', uk: key })}` };
const prefs = { verification: true, nonce: crypto.randomUUID() };
try {
  const saved = await fetch(url, { method: 'POST', headers, body: JSON.stringify({ prefs }) });
  assert.equal(saved.status, 200, saved.status === 200 ? undefined : await saved.text());
  assert.equal((await saved.json()).persistent, true);
  const loaded = await fetch(url, { headers });
  assert.equal(loaded.status, 200);
  assert.deepEqual((await loaded.json()).prefs, prefs);
  console.log('Neon API verification passed: saved and loaded preferences through Nexus HTTP API');
} finally {
  await (await prefsStore()).set(key, null);
  await new Promise((resolve) => server.close(resolve));
}
