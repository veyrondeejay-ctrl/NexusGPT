import { syncContext, dayFor } from './lease.js';

const validLimits = (limits) => limits &&
  Number.isFinite(limits.target) && limits.target >= 0.1 && limits.target <= 10000 &&
  Number.isFinite(limits.loss) && limits.loss >= 0.1 && limits.loss <= 10000 &&
  Number.isInteger(limits.maxTrades) && limits.maxTrades >= 1 && limits.maxTrades <= 500;

export default async function handler(req, res) {
  if (!['GET', 'POST'].includes(req.method)) return res.status(405).json({ error: 'Method not allowed' });
  const ctx = await syncContext(req, res); if (!ctx) return;
  const { sql, scope, platform, account, environment, input } = ctx;
  if (req.method === 'POST') {
    if (typeof input.desiredRunning === 'boolean') {
      await sql`INSERT INTO nexus_controls (scope, platform, account, environment, desired_running, updated_at)
        VALUES (${scope}, ${platform}, ${account}, ${environment}, ${input.desiredRunning}, now())
        ON CONFLICT (scope, platform, account, environment) DO UPDATE
        SET desired_running=EXCLUDED.desired_running, updated_at=now()`;
    } else if (input.limits && validLimits(input.limits) && platform === 'binary') {
      await sql`INSERT INTO nexus_controls (scope, platform, account, environment, limits, updated_at)
        VALUES (${scope}, ${platform}, ${account}, ${environment}, ${JSON.stringify(input.limits)}::jsonb, now())
        ON CONFLICT (scope, platform, account, environment) DO UPDATE SET limits=EXCLUDED.limits, updated_at=now()`;
    } else if (input.owner && input.status && typeof input.status === 'object' && JSON.stringify(input.status).length <= 4000) {
      const owner = String(input.owner);
      const active = await sql`SELECT 1 FROM nexus_controllers WHERE scope=${scope} AND platform=${platform}
        AND account=${account} AND environment=${environment} AND owner=${owner} AND expires_at > now()`;
      if (!active.length) return res.status(409).json({ error: 'This device does not control trading' });
      await sql`INSERT INTO nexus_controls (scope, platform, account, environment, status, heartbeat_at, updated_at)
        VALUES (${scope}, ${platform}, ${account}, ${environment}, ${JSON.stringify(input.status)}::jsonb, now(), now())
        ON CONFLICT (scope, platform, account, environment) DO UPDATE
        SET status=EXCLUDED.status, heartbeat_at=now(), updated_at=now()`;
    } else return res.status(400).json({ error: 'Invalid control request' });
  }
  const rows = await sql`SELECT c.desired_running, c.status, c.heartbeat_at, c.updated_at, c.limits,
    l.expires_at AS lease_expires_at
    FROM nexus_controls c LEFT JOIN nexus_controllers l
      ON l.scope=c.scope AND l.platform=c.platform AND l.account=c.account AND l.environment=c.environment
    WHERE c.scope=${scope} AND c.platform=${platform} AND c.account=${account} AND c.environment=${environment}`;
  const row = rows[0];
  const day = await dayFor(sql, scope, platform, account, environment);
  res.status(200).json({ desiredRunning: row?.desired_running ?? null,
    status: row?.status ?? null, heartbeatAt: row?.heartbeat_at ? new Date(row.heartbeat_at).getTime() : null,
    controllerOnline: !!row?.lease_expires_at && new Date(row.lease_expires_at).getTime() > Date.now(),
    updatedAt: row?.updated_at ? new Date(row.updated_at).getTime() : null, limits: row?.limits ?? null, day });
}
