// One-time, non-destructive copy of Nexus KV keys from Upstash to local SQLite.
// Run from the Nexus checkout with the Upstash env vars and NEXUS_SQLITE_PATH set.
import { redisConfig, redisStore, sqliteStore } from '../server/_lib/store.js';

const config = redisConfig();
if (!config) throw new Error('Upstash Redis environment variables are required for migration');
if (!process.env.NEXUS_SQLITE_PATH) throw new Error('Set NEXUS_SQLITE_PATH to the target SQLite file');
const source = redisStore(config);
const target = await sqliteStore(process.env.NEXUS_SQLITE_PATH);
const keys = await source.list('');
let copied = 0;
for (const key of keys) {
  const value = await source.get(key);
  if (value !== null) { await target.set(key, value); copied++; }
}
console.log(`Copied ${copied} Nexus KV records into ${process.env.NEXUS_SQLITE_PATH}; Redis was not modified.`);
