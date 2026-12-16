// Which scripts are public (needed before the PIN) and which are locked behind it.
import assert from 'node:assert/strict';
import { isProtectedPath, PUBLIC_JS } from '../tools/protect-paths.mjs';
for (const f of ['js/gate.js', 'js/boot.js', 'capital/js/boot.js', 'js/ticker.js', 'js/gate-lite.js']) assert.equal(isProtectedPath(f), false, f + ' must stay public');
for (const f of ['js/engine.js', 'js/app.js', 'js/config.js', 'js/risk.js', 'capital/js/engine.js', 'capital/js/risk.js', 'crypto/js/engine.js', 'js/strategy-gate.js']) assert.equal(isProtectedPath(f), true, f + ' must be locked');
for (const f of ['../server/_lib/account.js', 'js/../x.js', 'css/nexus.css', 'js/sub/x.js', 'js/a b.js']) assert.equal(isProtectedPath(f), false, f);
assert.ok(PUBLIC_JS.size > 10);
console.log('protect: ok');
