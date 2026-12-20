// Release versions. The per-app numbers are read from the app configs themselves, so a release can
// never leave the server reporting a stale version — which is exactly what made /capital/ show
// "A newer version (v2.5.0) is deployed" after v2.6.0 had shipped. The platform row is the sites
// backend, which has no app config.
import { VERSION as DERIV } from '../../js/config.js';
import { VERSION as CAPITAL } from '../../capital/js/config.js';
import { VERSION as CRYPTO } from '../../crypto/js/config.js';

export const VERSIONS = { platform: '1.32.0', deriv: DERIV, capital: CAPITAL, crypto: CRYPTO };
