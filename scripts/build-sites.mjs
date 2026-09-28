import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const out = path.join(root, 'dist');
const publicPaths = ['index.html', 'terms.html', 'privacy.html', 'manifest.webmanifest', 'assets', 'css', 'js', 'deriv', 'capital', 'crypto'];
const mime = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.webmanifest': 'application/manifest+json', '.svg': 'image/svg+xml', '.png': 'image/png', '.webp': 'image/webp', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.woff': 'font/woff', '.woff2': 'font/woff2', '.mp3': 'audio/mpeg', '.ico': 'image/x-icon' };
const walk = (p) => fs.statSync(p).isDirectory() ? fs.readdirSync(p).flatMap(n => walk(path.join(p, n))) : [p];
const files = publicPaths.flatMap(p => fs.existsSync(path.join(root, p)) ? walk(path.join(root, p)) : []);
const assets = Object.fromEntries(files.map(f => {
  const key = '/' + path.relative(root, f).split(path.sep).join('/');
  const buf = fs.readFileSync(f);
  const contents = key === '/index.html' ? Buffer.from(buf.toString('utf8').replaceAll('%SITE%', '')) : buf;
  return [key, [mime[path.extname(f)] || 'application/octet-stream', contents.toString('base64')]];
}));
fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(path.join(out, 'server'), { recursive: true });
fs.mkdirSync(path.join(out, '.openai'), { recursive: true });
fs.copyFileSync(path.join(root, '.openai/hosting.json'), path.join(out, '.openai/hosting.json'));
if (fs.existsSync(path.join(root, 'drizzle'))) fs.cpSync(path.join(root, 'drizzle'), path.join(out, 'drizzle'), { recursive: true });
const worker = fs.readFileSync(path.join(root, 'worker/index.js'), 'utf8');
const oauth = fs.readFileSync(path.join(root, 'worker/oauth.js'), 'utf8');
fs.writeFileSync(path.join(out, 'server/index.js'), `const ASSETS = ${JSON.stringify(assets)};\n${oauth}\n${worker}`);
console.log(`[nexus-sites] packaged ${files.length} public files (${Math.round(fs.statSync(path.join(out, 'server/index.js')).size / 1024)} KiB)`);
