// Protects the trading apps' code. Everything the PIN screen and landing page need stays public; every other
// script (the engines, strategies, risk and AI logic) is scrambled and moved out of the public files into the
// server function, which hands it out only to a browser with an unlocked Nexus PIN.
import fs from 'node:fs';
import path from 'node:path';

import { isProtectedPath } from './protect-paths.mjs';

const SCRAMBLE = {
  compact: true, identifierNamesGenerator: 'mangled-shuffled', renameGlobals: false, // keep export names so modules still link
  stringArray: true, stringArrayThreshold: 0.85, stringArrayEncoding: ['base64'], stringArrayRotate: true, stringArrayShuffle: true, stringArrayWrappersCount: 2,
  splitStrings: false, controlFlowFlattening: false, deadCodeInjection: false, selfDefending: false, debugProtection: false, // those slow or break a trading loop
  numbersToExpressions: false, simplify: true, sourceMap: false, sourceType: 'module', target: 'browser', transformObjectKeys: false, unicodeEscapeSequence: false,
};

// root: repo; staticDir: the public output; protectedDir: where the locked copies go. Returns the files moved.
export async function protect({ root, staticDir, protectedDir, scramble = true }) {
  let Obf = null;
  if (scramble) { try { Obf = (await import('javascript-obfuscator')).default; } catch { console.warn('[nexus] javascript-obfuscator not installed — protected files are minified but not scrambled'); } }
  fs.mkdirSync(protectedDir, { recursive: true });
  const moved = [];
  for (const dir of ['js', 'capital/js', 'crypto/js']) {
    const d = path.join(staticDir, dir); if (!fs.existsSync(d)) continue;
    for (const name of fs.readdirSync(d)) {
      const rel = `${dir}/${name}`; if (!isProtectedPath(rel)) continue;
      const f = path.join(d, name); let code = fs.readFileSync(f, 'utf8');
      if (Obf) code = Obf.obfuscate(code, SCRAMBLE).getObfuscatedCode();
      const out = path.join(protectedDir, rel.replaceAll('/', '__'));
      fs.writeFileSync(out, code); fs.rmSync(f); moved.push(rel);
    }
  }
  return moved;
}
