// Builds a self-contained preview of the whole site (home page + the three traders, all in simulator mode) that runs
// from static files alone — no server. Used to check changes before deploying.
//   node tools/preview.mjs [outDir]      (default: ./preview-site)
// What changes in the copy: absolute paths become relative, the server API is answered in the browser by
// tools/preview-api.js (PIN screen, admin page and demo all work; no AI — the simulators cover trading), and every
// trader page runs in simulator mode.
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const OUT = path.resolve(process.argv[2] || path.join(ROOT, 'preview-site'));
const PARTS = ['index.html', 'terms.html', 'privacy.html', 'manifest.webmanifest', 'assets', 'css', 'js', 'deriv', 'capital', 'crypto'];
const TOP = ['js', 'css', 'assets', 'deriv', 'capital', 'crypto'];

fs.rmSync(OUT, { recursive: true, force: true });
for (const p of PARTS) fs.cpSync(path.join(ROOT, p), path.join(OUT, p), { recursive: true });

// The API stand-in, put first in every page's <head>.
const SHIM = `<script>${fs.readFileSync(path.join(ROOT, 'tools/preview-api.js'), 'utf8')}</script>`;

const files = [];
const walk = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const f = path.join(d, e.name); if (e.isDirectory()) walk(f); else files.push(f); } };
walk(OUT);
for (const f of files) {
  const ext = path.extname(f);
  if (!['.html', '.js', '.css'].includes(ext)) continue;
  const rel = path.relative(OUT, path.dirname(f)); const up = rel ? rel.split(path.sep).map(() => '..').join('/') + '/' : './';
  let s = fs.readFileSync(f, 'utf8');
  // Module imports resolve from the file itself; CSS url() too. Everything else (links, images, fetches built in
  // scripts) resolves from the page, and every page gets <base> pointing at the site root — so those become
  // root-relative paths without the leading slash.
  const fileRel = (d, z = '') => `${up}${d}/${z}`;
  if (ext === '.js') s = s.replace(new RegExp(`((?:from|import)\\s*\\(?\\s*)(['"])\\/(${TOP.join('|')})\\/`, 'g'), (_, a, q, d) => `${a}${q}${fileRel(d)}`);
  if (ext === '.css') s = s.replace(new RegExp(`url\\((['"]?)\\/(${TOP.join('|')})\\/`, 'g'), (_, q, d) => `url(${q}${fileRel(d)}`);
  s = s.replace(/(["'`(])\/(deriv|capital|crypto)\/(["'`?#)])/g, (_, a, d, z) => `${a}${d}/index.html${z}`);
  s = s.replace(/href="\/"/g, 'href="index.html"').replace(/(["'])\/(terms|privacy)\.html/g, '$1$2.html');
  s = s.replace(new RegExp(`(["'\`(])\\/(${TOP.join('|')})\\/`, 'g'), (_, a, d) => `${a}${d}/`);
  // Every page runs the simulators.
  if (f.endsWith(`${path.sep}js${path.sep}gate.js`)) {
    // The lock screen stays on in the preview; trader pages are already simulated, so the demo needs no redirect.
    s = s.replace('const isTrader = /^\\/(deriv|capital|crypto)\\//.test(location.pathname);', 'const isTrader = /\\/(deriv|capital|crypto)\\//.test(location.pathname);')
      .replace('if (isTrader && !SIM) {', 'if (false) {').replace('if (SIM && isTrader) import(', 'if (isTrader) import(').replace('if (SIM && isDemo()) applyDemo();', 'if (isTrader && isDemo()) applyDemo();');
  } else s = s.replace(/new URLSearchParams\(location\.search\)/g, "new URLSearchParams(location.search || '?sim')");
  if (ext === '.html' && rel) s = s.replace(/<head>/i, `<head><base href="${up}">`);
  // The preview host pads the page for the phone's notch; the top bar already does that.
  if (ext === '.html' && !rel) s = s.replace(/<\/style>/, ':root{padding-top:0!important;padding-bottom:0!important}</style>');
  if (ext === '.html') s = s.replace(/<head>/i, `<head>${SHIM}`);
  fs.writeFileSync(f, s);
}
// The globe's points, as text (hosts often won't serve .bin files).
const bin = path.join(OUT, 'assets/globe-land.bin');
if (fs.existsSync(bin)) {
  fs.writeFileSync(path.join(OUT, 'assets/globe-land.txt'), fs.readFileSync(bin).toString('base64')); fs.rmSync(bin);
  const g = path.join(OUT, 'js/globe.js'); let s = fs.readFileSync(g, 'utf8');
  s = s.replace("'../assets/globe-land.bin'", "'../assets/globe-land.txt'")
    .replace('fetch(DOTS_URL).then((r) => r.arrayBuffer()).then((b) => {', 'fetch(DOTS_URL).then((r) => r.text()).then((t) => { const bin = atob(t.trim()), u8 = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i); const b = u8.buffer;');
  fs.writeFileSync(g, s);
  for (const f of files.filter((x) => x.endsWith('.html'))) fs.writeFileSync(f, fs.readFileSync(f, 'utf8').replace(/<link rel="preload" href="[^"]*globe-land\.bin"[^>]*>/, ''));
}
console.log(`[preview] ${files.length} files → ${OUT}`);
