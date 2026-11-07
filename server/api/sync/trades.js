import { syncContext } from './lease.js';

export default async function handler(req, res) {
  if (!['GET', 'POST'].includes(req.method)) return res.status(405).json({ error: 'Method not allowed' });
  const ctx = await syncContext(req, res); if (!ctx) return;
  const { sql, scope, platform, account, environment, input } = ctx;
  if (req.method === 'GET') {
    const rows = await sql`SELECT payload FROM nexus_shared_trades
      WHERE scope=${scope} AND platform=${platform} AND account=${account} AND environment=${environment}
      ORDER BY updated_at DESC LIMIT 1000`;
    return res.status(200).json({ trades: rows.map((row) => row.payload) });
  }
  const trade = input.trade;
  if (!trade || typeof trade !== 'object' || !/^[\w-]{2,100}$/.test(String(trade.id || '')) ||
    !['open', 'closed', 'pending', 'won', 'lost', 'even'].includes(trade.status) || JSON.stringify(trade).length > 12000) {
    return res.status(400).json({ error: 'Invalid trade' });
  }
  const matchesAccount = platform === 'binary'
    ? String(trade.account_id) === account && trade.account_type === environment
    : String(trade.accountId) === account && trade.env === environment;
  if (!matchesAccount) return res.status(400).json({ error: 'Trade account does not match' });
  await sql`INSERT INTO nexus_shared_trades (scope, platform, account, environment, id, status, payload, updated_at)
    VALUES (${scope}, ${platform}, ${account}, ${environment}, ${String(trade.id)}, ${trade.status}, ${JSON.stringify(trade)}::jsonb, now())
    ON CONFLICT (scope, platform, account, environment, id) DO UPDATE
      SET status=EXCLUDED.status, payload=EXCLUDED.payload, updated_at=now()
      WHERE nexus_shared_trades.status NOT IN ('closed', 'won', 'lost', 'even') OR EXCLUDED.status IN ('closed', 'won', 'lost', 'even')`;
  res.status(200).json({ ok: true });
}
