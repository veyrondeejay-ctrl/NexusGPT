// Local development server: serves the static site and runs /api functions like Vercel does.
// Usage: NEXUS_SESSION_SECRET=some-long-secret node tools/devserver.mjs  → http://localhost:3000
import {nexusHttp} from '../ops/runtime/http.mjs';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
// Local preview: read KEY=value lines from .env (git-ignored) without overriding variables already set.
try {
  for (const line of fs.readFileSync(path.join(root, '.env'), 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/); if (!m || line.trim().startsWith('#')) continue;
    if (process.env[m[1]] === undefined && m[2] !== '') process.env[m[1]] = m[2].replace(/^(['"])(.*)\1$/, '$2');
  }
} catch { /* no .env — fine */ }
const PORT = Number(process.env.PORT || 3000);
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.webp': 'image/webp', '.png': 'image/png', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json', '.mp3': 'audio/mpeg', '.woff': 'font/woff', '.bin': 'application/octet-stream' };

export function isClientDisconnect(error) {
  return !!error && (error.code === 'ECONNRESET' || error.code === 'EPIPE' || error.code === 'ERR_STREAM_PREMATURE_CLOSE' || error.code === 'HPE_INVALID_EOF_STATE' || error.code === 'ABORT_ERR' || error.name === 'AbortError');
}

export function installProcessGuards(proc = process) {
  const onUnhandled = (reason) => {
    if (isClientDisconnect(reason)) { console.warn('[nexus] client disconnected during request; continuing'); return; }
    console.error('[nexus] unhandled rejection', reason);
    throw reason; // preserve fail-fast behavior for unexpected errors
  };
  proc.on('unhandledRejection', onUnhandled);
  return () => proc.off('unhandledRejection', onUnhandled);
}

function vercelRes(res) {
  res.status = (c) => { res.statusCode = c; return res; };
  res.json = (o) => { if (!res.getHeader('Content-Type')) res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(o)); return res; };
  return res;
}

export function createServer() {
  const server = nexusHttp(async (req, res) => {
    try {
    const url = new URL(req.url, `http://${req.headers.host}`);
    if (url.pathname.startsWith('/api/')) {
      const file = path.join(root, 'server', url.pathname.replace(/^\/api\//, '') + '.js');
      if (!file.startsWith(path.join(root, 'server')) || !fs.existsSync(file) || url.pathname.includes('/_lib/')) { res.statusCode = 404; return res.end('{"error":"Not found"}'); }
      let raw = '';
      for await (const chunk of req) raw += chunk;
      req.body = raw && (req.headers['content-type'] || '').includes('json') ? JSON.parse(raw) : raw;
      req.query = Object.fromEntries(url.searchParams);
      try {
        const mod = await import(pathToFileURL(file).href);
        const { gate } = await import(pathToFileURL(path.join(root, 'server/_lib/account.js')).href);
        const vr = vercelRes(res);
        if (await gate(url.pathname.replace(/^\/api\//, '').replace(/\/$/, ''), req, vr)) await mod.default(req, vr);
      } catch (e) {
        if (isClientDisconnect(e) || req.aborted || res.destroyed) { if (!res.destroyed) res.destroy(); return; }
        if (!res.headersSent) { res.statusCode = 500; res.end(JSON.stringify({ error: 'Request failed' })); }
        else res.destroy(e);
      }
      return;
    }
    let p = decodeURIComponent(url.pathname);
    if (p.endsWith('/')) p += 'index.html';
    const file = path.join(root, p);
    if (!file.startsWith(root) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
      res.statusCode = 404; return res.end('Not found');
    }
    res.setHeader('Content-Type', TYPES[path.extname(file)] || 'application/octet-stream');
    const stream = fs.createReadStream(file);
    stream.on('error', (e) => { if (isClientDisconnect(e) || res.destroyed) return; if (!res.headersSent) { res.statusCode = 500; res.end('Internal server error'); } else res.destroy(e); });
    res.once('close',()=>stream.destroy());
    stream.pipe(res);
    } catch (e) {
      if (isClientDisconnect(e) || req.aborted || res.destroyed) { if (!res.destroyed) res.destroy(); return; }
      console.error('[nexus] request failed', e);
      if (!res.headersSent) { res.statusCode = 500; res.end(JSON.stringify({ error: 'Internal server error' })); }
      else res.destroy(e);
    }
  });
  server.on('clientError', (error, socket) => {
    if (isClientDisconnect(error)) { socket.destroy(); return; }
    console.warn('[nexus] HTTP client error:', error.message);
    if (socket.writable) socket.end('HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n');
    else socket.destroy();
  });
  return server;
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  installProcessGuards();
  createServer().listen(PORT, process.env.HOST || '127.0.0.1', () => console.log(`Nexus dev server on http://${process.env.HOST || '127.0.0.1'}:${PORT}`));
}
