import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { prefsStore } from '../server/api/_lib/store.js';

if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is required');
const store = await prefsStore();
const key = `verification-${crypto.randomUUID()}`;
const value = { checkedAt: Date.now(), nested: { ok: true } };
try {
  await store.set(key, value);
  assert.deepEqual(await store.get(key), value);
  assert.ok((await store.list('verification-')).includes(key));
  console.log('Neon verification passed: write, read and list');
} finally {
  await store.set(key, null);
}
assert.equal(await store.get(key), null);
console.log('Neon verification passed: delete');
