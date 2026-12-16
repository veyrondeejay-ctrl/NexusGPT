// Which scripts stay public (needed before the PIN) and which are locked. Imported by the build and by the server function.
// Entry points that must load BEFORE the PIN, and what they pull in (see js/boot.js: app.js loads after unlock).
export const PUBLIC_JS = new Set([
  'js/boot.js', 'capital/js/boot.js', 'crypto/js/boot.js', 'js/gate.js', 'js/gate-lite.js', 'js/warp.js', 'js/landing-admin.js', 'js/news-boot.js',
  'js/landing-fx.js', 'js/news.js', 'js/support.js', 'js/inbox.js', 'js/globe.js', 'js/ticker.js', 'js/img-shrink.js', 'js/bicons.js', 'capital/js/micons.js',
]);
export const isProtectedPath = (rel) => /^(js|capital\/js|crypto\/js)\/[A-Za-z0-9._-]+\.js$/.test(rel) && !PUBLIC_JS.has(rel);

