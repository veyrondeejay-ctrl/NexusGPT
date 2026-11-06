import { neon } from '@neondatabase/serverless';

const url = process.env.DATABASE_URL_UNPOOLED;
if (!url) throw new Error('DATABASE_URL_UNPOOLED is required for migrations');
const sql = neon(url);
await sql`CREATE TABLE IF NOT EXISTS nexus_kv (
  key text PRIMARY KEY,
  value jsonb NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
)`;
await sql`CREATE TABLE IF NOT EXISTS nexus_controllers (
  scope text NOT NULL, platform text NOT NULL, account text NOT NULL, environment text NOT NULL,
  owner text NOT NULL, expires_at timestamptz NOT NULL,
  PRIMARY KEY (scope, platform, account, environment)
)`;
await sql`CREATE TABLE IF NOT EXISTS nexus_shared_trades (
  scope text NOT NULL, platform text NOT NULL, account text NOT NULL, environment text NOT NULL,
  id text NOT NULL, status text NOT NULL, payload jsonb NOT NULL, updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (scope, platform, account, environment, id)
)`;
await sql`CREATE TABLE IF NOT EXISTS nexus_controls (
  scope text NOT NULL, platform text NOT NULL, account text NOT NULL, environment text NOT NULL,
  desired_running boolean, status jsonb, limits jsonb, heartbeat_at timestamptz, updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (scope, platform, account, environment)
)`;
await sql`ALTER TABLE nexus_controls ADD COLUMN IF NOT EXISTS limits jsonb`;
console.log('Neon migration complete: key-value, controller leases, shared trades, and controls ready');
