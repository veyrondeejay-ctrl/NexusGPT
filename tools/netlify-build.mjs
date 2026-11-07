// Netlify build step (netlify.toml → command). Two jobs:
// 1) Stamp the deploy into server/api/_lib/buildinfo.js so /api/version shows which build is live.
// 2) Copy only the public site into dist/ (the source of /api, tests and tools never become public files).
// 3) Minify the public JavaScript and CSS — no comments, short names — so the site's code isn't readable as-is.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const BUILD = {
  commit: (process.env.VERCEL_GIT_COMMIT_SHA || process.env.COMMIT_REF || process.env.BUILD_ID || '').slice(0, 7),
  deployId: process.env.VERCEL_DEPLOYMENT_ID || process.env.DEPLOY_ID || '',
  context: process.env.VERCEL_ENV || process.env.CONTEXT || '',
  builtAt: new Date().toISOString(),
};
fs.writeFileSync(path.join(root, 'server/api/_lib/buildinfo.js'),
  `// Written by tools/netlify-build.mjs at build time.\nexport const BUILD = ${JSON.stringify(BUILD)};\n`);

const PUBLIC = ['index.html', 'terms.html', 'privacy.html', 'manifest.webmanifest', 'assets', 'css', 'js', 'deriv', 'capital', 'crypto'];
const dist = path.join(root, 'dist');
fs.rmSync(dist, { recursive: true, force: true });
fs.mkdirSync(dist);
for (const p of PUBLIC) {
  const src = path.join(root, p);
  if (fs.existsSync(src)) fs.cpSync(src, path.join(dist, p), { recursive: true });
}
// Link previews (WhatsApp, X, Telegram…) need the full address of the preview image: stamp the site's address in.
{ const site = (process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : process.env.URL || process.env.DEPLOY_PRIME_URL || '').replace(/\/$/, ''); const ix = path.join(dist, 'index.html');
  fs.writeFileSync(ix, fs.readFileSync(ix, 'utf8').replaceAll('%SITE%', site)); }
console.log(`[nexus] build ${BUILD.commit || 'local'} (${BUILD.context || 'no context'}) → dist/: ${PUBLIC.join(', ')}`);

// 3) Minify. esbuild is a build-only dependency; if it isn't installed the site is published unminified (and says so).
let esbuild = null;
try { esbuild = await import(process.env.NEXUS_ESBUILD || 'esbuild'); } catch { console.warn('[nexus] esbuild not installed — publishing unminified files'); }
if (esbuild && process.env.NEXUS_NO_MINIFY !== '1') {
  const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]));
  let n = 0, before = 0, after = 0;
  for (const f of walk(dist)) {
    const ext = path.extname(f);
    if (ext !== '.js' && ext !== '.css') continue;
    const src = fs.readFileSync(f, 'utf8');
    const out = await esbuild.transform(src, ext === '.js'
      ? { loader: 'js', format: 'esm', minify: true, target: 'es2022', legalComments: 'none', charset: 'utf8' }
      : { loader: 'css', minify: true, legalComments: 'none', charset: 'utf8' });
    fs.writeFileSync(f, out.code); n++; before += src.length; after += out.code.length;
  }
  console.log(`[nexus] minified ${n} files: ${Math.round(before / 1024)} KB → ${Math.round(after / 1024)} KB`);
}
