// Pure Bybit rules shared by the Node proxy (api/crypto/proxy.js) and the Netlify Edge proxy
// (netlify/edge-functions/bybit.js). No Node-only imports here — it must run in both runtimes.
export const BASE = { demo: 'https://api-demo.bybit.com', live: 'https://api.bybit.com' };
export const PUBLIC = 'https://api.bybit.com'; // market data is identical; always read from mainnet
export const RECV = '10000';

// Signed (private) endpoints Nexus may use. No withdrawals, transfers or account changes — ever.
export const PRIVATE = [
  ['GET', '/v5/account/wallet-balance'], ['GET', '/v5/position/list'], ['GET', '/v5/order/realtime'],
  ['GET', '/v5/order/history'], ['GET', '/v5/execution/list'], ['GET', '/v5/user/query-api'],
  ['POST', '/v5/order/create'], ['POST', '/v5/order/cancel'], ['POST', '/v5/order/cancel-all'], ['POST', '/v5/position/trading-stop'],
];
export const PUBLIC_OK = ['/v5/market/kline', '/v5/market/tickers', '/v5/market/instruments-info', '/v5/market/orderbook', '/v5/market/recent-trade'];
export const isPrivate = (m, p) => PRIVATE.some(([mm, pp]) => mm === m && pp === p);
export const isPublic = (m, p) => m === 'GET' && PUBLIC_OK.includes(p);
export const modeOf = (v) => ((v || 'demo').toLowerCase() === 'live' ? 'live' : 'demo');

// Builds the request pieces (URL, body, the exact string to sign) identically for both runtimes.
export function buildRequest(method, path, params = {}, mode = 'demo') {
  const priv = isPrivate(method, path);
  const base = priv ? BASE[mode] : PUBLIC;
  const qs = method === 'GET' ? new URLSearchParams(Object.entries(params).filter(([, v]) => v != null).map(([k, v]) => [k, String(v)])).toString() : '';
  const body = method === 'POST' ? JSON.stringify(params) : '';
  return { priv, url: `${base}${path}${qs ? `?${qs}` : ''}`, body, payload: method === 'GET' ? qs : body };
}
export const signString = (ts, key, payload) => `${ts}${key}${RECV}${payload}`;
