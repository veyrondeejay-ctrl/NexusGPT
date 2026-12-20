import { test } from 'node:test';
import assert from 'node:assert/strict';
import { VERSIONS } from '../server/_lib/version.js';
import { VERSION as DERIV } from '../js/config.js';
import { VERSION as CAPITAL } from '../capital/js/config.js';
import { VERSION as CRYPTO } from '../crypto/js/config.js';

// /api/version drives the "a newer version is deployed — refresh" banner on every app. If the server
// table drifts from the app configs, users get told to refresh forever (capital 2.5.0 vs 2.6.0 did exactly that).
test('the server reports the version each app actually ships', () => {
  assert.equal(VERSIONS.deriv, DERIV, `server says ${VERSIONS.deriv}, js/config.js says ${DERIV}`);
  assert.equal(VERSIONS.capital, CAPITAL, `server says ${VERSIONS.capital}, capital/js/config.js says ${CAPITAL}`);
  assert.equal(VERSIONS.crypto, CRYPTO, `server says ${VERSIONS.crypto}, crypto/js/config.js says ${CRYPTO}`);
});

test('every reported version is a semver-ish triple', () => {
  for (const [k, v] of Object.entries(VERSIONS)) assert.match(String(v), /^\d+\.\d+\.\d+$/, `${k} version looks wrong: ${v}`);
});
