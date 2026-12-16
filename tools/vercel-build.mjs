// Vercel build (vercel.json → buildCommand). Vercel's free plan allows 12 functions per deploy; Nexus has ~35 API
// routes, so instead of one function per file in api/, this writes Vercel's Build Output API directly:
//   .vercel/output/static/        ← the public site (same as dist/ on Netlify, minified)
//   .vercel/output/functions/api.func  ← ONE function: the same router Netlify uses (netlify/functions/api.mjs)
//   .vercel/output/config.json    ← routes: /api/* → that function, /deriv/ /capital/ /crypto/ → their index.html
// Netlify and the local dev server are unchanged.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
// Map Vercel's build variables onto the ones the Netlify build stamps into /api/version.
process.env.COMMIT_REF ||= process.env.VERCEL_GIT_COMMIT_SHA || '';
process.env.DEPLOY_ID ||= process.env.VERCEL_DEPLOYMENT_ID || '';
process.env.CONTEXT ||= process.env.VERCEL_ENV || '';
process.env.URL ||= process.env.VERCEL_PROJECT_PRODUCTION_URL ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}` : '';
await import(pathToFileURL(path.join(root, 'tools/netlify-build.mjs')).href); // → dist/ + server/_lib/buildinfo.js

const out = path.join(root, '.vercel/output');
fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(out, { recursive: true });
fs.cpSync(path.join(root, 'dist'), path.join(out, 'static'), { recursive: true });
// Lock the trading apps' code: scrambled copies go into the function (PIN-only); they are removed from the public files.
const { protect } = await import(pathToFileURL(path.join(root, 'tools/protect.mjs')).href);
const lockedDir = path.join(out, 'functions/api.func/protected');
const moved = await protect({ root, staticDir: path.join(out, 'static'), protectedDir: lockedDir, scramble: process.env.NEXUS_NO_SCRAMBLE !== '1' });
console.log(`[nexus] locked ${moved.length} app scripts behind the PIN`);

// One Node function. The bundle includes every route; @netlify/blobs stays out (store.js falls back to memory).
const fn = path.join(out, 'functions/api.func');
fs.mkdirSync(fn, { recursive: true });
const esbuild = await import('esbuild');
await esbuild.build({
  stdin: {
    resolveDir: root, sourcefile: 'vercel-entry.mjs', loader: 'js',
    contents: `import handler from './netlify/functions/api.mjs';
import fs from 'node:fs';
import { liveAccount, gateOn } from './server/_lib/account.js';
import { isProtectedPath } from './tools/protect-paths.mjs';
// Node (req, res) → Web Request → the shared Nexus router → Web Response → res.
export default async function vercelApi(req, res) {
  const proto = req.headers['x-forwarded-proto'] || 'https', host = req.headers['x-forwarded-host'] || req.headers.host;
  const url = new URL(req.url, proto + '://' + host);
  const r = url.searchParams.get('__nxroute'); // set by config.json's /api/(.*) route
  if (r === 'asset') { // a locked app script: only for a browser with an unlocked Nexus PIN
    const f = url.searchParams.get('f') || '';
    const live = !gateOn() || await liveAccount({ headers: req.headers });
    const bad = (code, msg) => { res.statusCode = code; res.setHeader('Content-Type', 'text/plain'); res.setHeader('Cache-Control', 'no-store'); res.end(msg); };
    if (!isProtectedPath(f)) return bad(404, 'Not found');
    if (!live) return bad(401, 'Nexus is locked');
    try {
      const code = fs.readFileSync(new URL('./protected/' + f.replaceAll('/', '__'), import.meta.url));
      res.statusCode = 200; res.setHeader('Content-Type', 'text/javascript; charset=utf-8'); res.setHeader('Cache-Control', 'private, no-store'); res.setHeader('X-Robots-Tag', 'noindex, noarchive'); return res.end(code);
    } catch { return bad(404, 'Not found'); }
  }
  if (r != null) { url.searchParams.delete('__nxroute'); if (!/^\\/api\\/./.test(url.pathname)) url.pathname = '/api/' + r; }
  const chunks = []; for await (const c of req) chunks.push(c);
  const body = chunks.length && !['GET', 'HEAD'].includes(req.method) ? Buffer.concat(chunks) : undefined;
  const headers = new Headers();
  for (const [k, v] of Object.entries(req.headers)) if (v != null) Array.isArray(v) ? v.forEach((x) => headers.append(k, x)) : headers.set(k, String(v));
  const resp = await handler(new Request(url, { method: req.method, headers, body }));
  res.statusCode = resp.status;
  const cookies = resp.headers.getSetCookie?.() || [];
  resp.headers.forEach((v, k) => { if (k !== 'set-cookie') res.setHeader(k, v); });
  if (cookies.length) res.setHeader('set-cookie', cookies);
  res.end(Buffer.from(await resp.arrayBuffer()));
}`,
  },
  bundle: true, platform: 'node', format: 'esm', target: 'node22', outfile: path.join(fn, 'index.mjs'),
  external: ['@netlify/blobs'], legalComments: 'none',
  banner: { js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" },
});
fs.writeFileSync(path.join(fn, '.vc-config.json'), JSON.stringify({ runtime: 'nodejs22.x', handler: 'index.mjs', launcherType: 'Nodejs', shouldAddHelpers: false, maxDuration: 60, regions: ['fra1'] }, null, 2));
fs.writeFileSync(path.join(fn, 'package.json'), '{"type":"module"}\n');

const SEC = { 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'same-origin', 'X-Frame-Options': 'DENY' };
fs.writeFileSync(path.join(out, 'config.json'), JSON.stringify({
  version: 3,
  routes: [
    { src: '^/(.*)$', headers: SEC, continue: true }, // same security headers on every path, like netlify.toml's /*
    { src: '^/api/(.*)$', dest: '/api?__nxroute=$1', headers: { 'Cache-Control': 'no-store' } },
    { src: '^/(deriv|capital|crypto)$', status: 308, headers: { Location: '/$1/' } },
    { src: '^/(deriv|capital|crypto)/$', dest: '/$1/index.html', headers: SEC },
    { src: '^/$', dest: '/index.html', headers: SEC },
    { handle: 'filesystem' },
    { src: '^/((?:js|capital/js|crypto/js)/[A-Za-z0-9._-]+\\.js)$', dest: '/api?__nxroute=asset&f=$1', headers: { 'Cache-Control': 'private, no-store' } }, // locked app scripts (public ones are plain files; filesystem match below)
    { src: '^/(.*)$', status: 404, dest: '/index.html' },
  ],
}, null, 2));
console.log('[nexus] Vercel Build Output written: static site + 1 function (api)');
