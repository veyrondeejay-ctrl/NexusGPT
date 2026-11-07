import { neon } from '@neondatabase/serverless';
import { liveAccount } from '../_lib/account.js';
import { derivDay } from '../_lib/daily.js';

const sql = () => process.env.DATABASE_URL && neon(process.env.DATABASE_URL);
const validScope = ({ platform, account, environment }) =>
  ['binary', 'capital', 'crypto'].includes(platform) &&
  /^[a-zA-Z0-9._:-]{2,100}$/.test(String(account || '')) &&
  ['demo', 'real', 'live'].includes(environment);

export async function syncContext(req, res) {
  let originHost = null;
  try { if (req.headers.origin) originHost = new URL(req.headers.origin).host; }
  catch { res.status(403).json({ error: 'Invalid request' }); return null; }
  if (req.method !== 'GET' && (req.headers['x-nexus'] !== '1' ||
    (originHost && originHost !== req.headers.host))) {
    res.status(403).json({ error: 'Invalid request' }); return null;
  }
  if (!sql()) { res.status(503).json({ error: 'Shared trades are not available' }); return null; }
  const live = await liveAccount(req);
  if (!live || live.rec.demo) {
    res.status(401).json({ error: 'Unlock Nexus again to enable trade sync on this device', code: 'SyncLoginRequired' }); return null;
  }
  const input = req.method === 'GET' ? req.query : req.body;
  if (!input || !validScope(input)) { res.status(400).json({ error: 'Invalid account scope' }); return null; }
  return { sql: sql(), scope: live.a.id, platform: input.platform, account: String(input.account), environment: input.environment, input };
}

export async function dayFor(db, scope, platform, account, environment) {
  if (platform !== 'binary') return null;
  const config = await db`SELECT limits FROM nexus_controls WHERE scope=${scope} AND platform=${platform} AND account=${account} AND environment=${environment}`;
  const rows = await db`SELECT payload FROM nexus_shared_trades
    WHERE scope=${scope} AND platform=${platform} AND account=${account} AND environment=${environment}
      AND updated_at >= now() - interval '2 days'`;
  return derivDay(rows.map((row) => row.payload), Date.now(), config[0]?.limits || undefined);
}

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
  const ctx = await syncContext(req, res); if (!ctx) return;
  const { sql: db, scope, platform, account, environment, input } = ctx;
  const owner = String(input.owner || '');
  if (!/^[a-f0-9-]{36}$/.test(owner)) return res.status(400).json({ error: 'Invalid device' });
  if (input.release) {
    await db`DELETE FROM nexus_controllers WHERE scope=${scope} AND platform=${platform} AND account=${account} AND environment=${environment} AND owner=${owner}`;
    return res.status(200).json({ controller: false });
  }
  const day = await dayFor(db, scope, platform, account, environment);
  if (day?.stoppedForDay) return res.status(200).json({ controller: false, expiresAt: null, reason: day.reason, day });
  const rows = await db`INSERT INTO nexus_controllers (scope, platform, account, environment, owner, expires_at)
    VALUES (${scope}, ${platform}, ${account}, ${environment}, ${owner}, now() + interval '18 seconds')
    ON CONFLICT (scope, platform, account, environment) DO UPDATE
      SET owner=EXCLUDED.owner, expires_at=EXCLUDED.expires_at
      WHERE nexus_controllers.expires_at < now() OR nexus_controllers.owner=EXCLUDED.owner
    RETURNING expires_at`;
  res.status(200).json({ controller: !!rows.length, expiresAt: rows[0] ? new Date(rows[0].expires_at).getTime() : null });
}
