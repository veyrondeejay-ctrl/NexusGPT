# Nexus VPS operations sidecars

These files are **prepared, not deployed**. The current VPS has no Docker, so use the native/PM2 Uptime Kuma setup you described on `127.0.0.1:3002`; the Compose file is an optional reference for a larger host. Nothing here modifies `server/deriv/worker.js`, `js/engine.js`, Capital execution, or the worker status file.

## Resource note

The supplied VPS screenshot shows 1.6 GiB total RAM, about 1.0 GiB available, and 1 vCPU. Keep Metabase off the VPS; its optional Compose profile is only for a larger host. Run Metabase on the Mac against a read-only SQLite snapshot, as planned. Firecrawl and Dify are intentionally absent.

## Optional Compose reference / SSH-only access

`docker-compose.ops.yml` is not for the current VPS. On a future Docker host, it binds the UIs to `127.0.0.1` only. From your workstation, an SSH tunnel to whichever service is running can use:

```sh
ssh -N -L 3002:127.0.0.1:3002 -L 3003:127.0.0.1:3003 -L 3004:127.0.0.1:3004 user@YOUR_VPS
```

For native Uptime Kuma, keep its listener bound to `127.0.0.1:3002`, configure PM2 to manage it per the upstream native-install instructions, and do not expose it through a public reverse proxy. Configure monitors at 20-second intervals from Kuma once installed. For a future larger Docker host, review `free -h`, `nproc`, and `docker stats` before enabling its optional Metabase profile.

## Read-only Deriv status adapter

`GET /api/deriv/status` reads `/tmp/nexus-worker-status.json` (or the operator-set `NEXUS_WORKER_STATUS_FILE`) and only returns a whitelist of diagnostic fields. Missing, malformed, future-dated, or >60-second-old files return HTTP 503 and `{ "ok": false, "connected": false }`. Fresh files return `ok`, `connected`, `continuity`, `pingMs`, sanitized `accounts`, and normalized `updatedAt`. This is a read-only view; it does not query or alter the execution socket.

The Nexus PIN gate grants a narrow loopback-only bypass for `deriv/status`; the endpoint itself also checks the request. Set a strong `NEXUS_STATUS_TOKEN` in the PM2 environment, and use `Authorization: Bearer <token>` in the Kuma HTTP monitor. If the token is unset, the endpoint itself only permits loopback requests. Do not put the token in this repository or a URL. Restart only the Nexus web process with the deployment's normal PM2 environment update procedure; do not restart the worker just to add monitoring.

Configure two HTTP monitors in Kuma with **20-second intervals**:

1. Deriv: `http://127.0.0.1:3000/api/deriv/status` (add the Authorization header). Treat non-2xx as down and inspect `accounts` / `pingMs` in the response; this endpoint itself returns 503 for stale heartbeats.
2. Capital UI: `http://127.0.0.1:3000/capital/`.

If Kuma is running in the Compose bridge network, its `127.0.0.1` is the container, not the VPS host. Point the monitor at a host address reachable from that bridge (e.g. `host.docker.internal` where supported) and keep the host firewall restricted; alternatively use a host-side push checker. Do not bind Nexus or the sidecar ports publicly just to make a monitor work.

## Metabase view and data-source caveat

`ops/metabase/shared-trades-view.sqlite.sql` creates a **read-only SQL view**, without changing `shared_trades`, and extracts the requested analytics columns from its JSON payload. It assumes a SQLite copy containing the columns from `db/schema.ts` and JSON1 support. Apply it to an analytics copy/replica, not the live application database. Metabase must be connected to a read-only datasource/replica that actually contains this table. The application can use Redis/Netlify Blobs instead of that SQLite table, depending on deployment configuration; in that case this SQL file is a projection specification, not a connected live feed. Verify data availability before building dashboards or using win-rate numbers to alter Real-account settings.

The view exposes the raw account identifier to an internal dashboard; keep Metabase localhost-only and its database user read-only. The SQL comment includes a starting aggregation query by account, symbol, contract family, and UTC hour.

## Changedetection watches

Add the official Deriv API changelog/status pages and Capital.com API documentation/release pages in the changedetection UI after setup. Keep notifications configured inside the private service. These watches are advisory; they do not update or patch any running Nexus code.
