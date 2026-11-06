import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
await import('./netlify-build.mjs');
const output = path.join(root, '.vercel/output');
const func = path.join(output, 'functions/api.func');
fs.rmSync(output, { recursive: true, force: true });
fs.mkdirSync(func, { recursive: true });
fs.cpSync(path.join(root, 'dist'), path.join(output, 'static'), { recursive: true });
await build({
  entryPoints: [path.join(root, 'tools/vercel-handler.mjs')],
  outfile: path.join(func, 'index.js'),
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node22',
  packages: 'bundle',
});
fs.writeFileSync(path.join(func, 'package.json'), '{"type":"module"}\n');
fs.writeFileSync(path.join(func, '.vc-config.json'), JSON.stringify({
  runtime: 'nodejs22.x', handler: 'index.js', launcherType: 'Nodejs',
  shouldAddHelpers: true, regions: ['fra1'], maxDuration: 60,
}));
fs.writeFileSync(path.join(output, 'config.json'), JSON.stringify({ version: 3, routes: [
  { src: '^/api/(.*)$', dest: '/api?route=$1' },
  { src: '^/$', dest: '/index.html' },
  { src: '^/(deriv|capital|crypto)/?$', dest: '/$1/index.html' },
  { handle: 'filesystem' },
] }));
console.log('[nexus] Vercel output: static site and one regional API function');
