-- Read-only analytics projection for Nexus shared_trades.
-- Apply on a COPY/replica of the database; this creates no writes to the application table.
-- Requires SQLite JSON1 (included in standard SQLite builds).
CREATE VIEW IF NOT EXISTS metabase_trades AS
SELECT
  scope,
  platform,
  account AS account_id,
  COALESCE(json_extract(payload, '$.account_type'), environment) AS account_type,
  id AS trade_id,
  COALESCE(json_extract(payload, '$.symbol'), json_extract(payload, '$.market'), json_extract(payload, '$.epic')) AS symbol,
  COALESCE(json_extract(payload, '$.family'), json_extract(payload, '$.contract_family'), json_extract(payload, '$.label'), json_extract(payload, '$.contract_type')) AS family,
  CAST(json_extract(payload, '$.stake') AS REAL) AS stake,
  CAST(json_extract(payload, '$.payout') AS REAL) AS payout,
  CAST(json_extract(payload, '$.profit') AS REAL) AS profit,
  COALESCE(json_extract(payload, '$.status'), status) AS status,
  COALESCE(json_extract(payload, '$.ai_reviewer'), json_extract(payload, '$.ai_brain'), json_extract(payload, '$.reviewer')) AS ai_reviewer,
  COALESCE(json_extract(payload, '$.origin'), json_extract(payload, '$.source')) AS origin,
  COALESCE(json_extract(payload, '$.placed_at'), json_extract(payload, '$.placedAt'), json_extract(payload, '$.created_at')) AS placed_at,
  updated_at
FROM shared_trades
WHERE platform = 'binary';

-- Example read-only summary by account/symbol/family/hour. Keep this as a query or save it as another view.
-- SELECT account_id, account_type, symbol, family,
--        strftime('%H', placed_at) AS hour_utc,
--        COUNT(*) AS trades,
--        SUM(CASE WHEN CAST(profit AS REAL) > 0 THEN 1 ELSE 0 END) * 1.0 / NULLIF(COUNT(*), 0) AS win_rate,
--        SUM(CAST(profit AS REAL)) AS net_pl
-- FROM metabase_trades
-- WHERE placed_at IS NOT NULL
-- GROUP BY account_id, account_type, symbol, family, hour_utc;
