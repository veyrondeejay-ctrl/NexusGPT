// Vercel's single API function delegates to Nexus's existing route adapter.
import handle from '../netlify/functions/api.mjs';

export default async function handler(req, res) {
  const route = Array.isArray(req.query?.route) ? req.query.route.join('/') : String(req.query?.route || '');
  const url = new URL(`/api/${route}`, `https://${req.headers.host}`);
  for (const [key, value] of Object.entries(req.query || {})) {
    if (key !== 'route') url.searchParams.set(key, String(value));
  }
  const headers = new Headers();
  for (const [key, value] of Object.entries(req.headers)) {
    if (value != null) headers.set(key, Array.isArray(value) ? value.join('; ') : String(value));
  }
  const body = ['GET', 'HEAD'].includes(req.method) ? undefined :
    typeof req.body === 'string' ? req.body : req.body == null ? undefined : JSON.stringify(req.body);
  const response = await handle(new Request(url, { method: req.method, headers, body }));
  res.statusCode = response.status;
  for (const [key, value] of response.headers) {
    if (key !== 'set-cookie') res.setHeader(key, value);
  }
  const cookies = response.headers.getSetCookie();
  if (cookies.length) res.setHeader('Set-Cookie', cookies);
  res.end(Buffer.from(await response.arrayBuffer()));
}
