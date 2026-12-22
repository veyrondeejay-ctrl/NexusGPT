import assert from 'node:assert/strict';
import { DERIV_TIMEOUT_MS, timedFetch } from '../server/_lib/deriv.js';
assert.equal(DERIV_TIMEOUT_MS, 20_000);
const original = globalThis.fetch;
try {
  let gets = 0;
  globalThis.fetch = async () => {
    gets++;
    if (gets === 1) throw Object.assign(new Error('timed out'), { name: 'TimeoutError' });
    return new Response('ok', { status: 200 });
  };
  const r = await timedFetch('https://deriv.test/accounts', { method: 'GET' }, 10);
  assert.equal(r.status, 200); assert.equal(gets, 2, 'GET gets exactly one async retry');

  let posts = 0;
  globalThis.fetch = async () => { posts++; throw Object.assign(new Error('aborted'), { name: 'AbortError' }); };
  await assert.rejects(() => timedFetch('https://deriv.test/otp', { method: 'POST' }, 10), (e) => e.code === 'DerivTimeout' && /20s/.test(e.message));
  assert.equal(posts, 1, 'POST is never retried because it may have side effects');
} finally { globalThis.fetch = original; }
console.log('Deriv timeout/retry tests passed');
