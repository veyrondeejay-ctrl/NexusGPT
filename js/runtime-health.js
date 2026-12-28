export function slots(engine, limit) {
  const m = engine.remote?.metrics;
  const max = m?.maxConcurrent ?? limit;
  const server = engine.remote?.active || m;
  const rows = server ? (m?.openContracts || []) : [...engine.open.values()].filter(t =>
    t.status === 'open' && t.account_id === engine.conn.account?.account_id && t.account_type === engine.conn.type);
  const count = server ? (Number.isInteger(m?.open) && m.open >= 0 ? m.open : null) : rows.length;
  return { rows: rows.length === count ? rows : [], max, count, free: count === null ? '—' : Math.max(0,max-count) };
}

export function settledCopy(t, row) {
  return !!t.contract_id && !!t.account_id && row?.account_id === t.account_id &&
    row.account_type === t.account_type && String(row.contract_id) === String(t.contract_id) &&
    ['won','lost','sold','even'].includes(row.status) && Number.isFinite(Date.parse(row.settled_at));
}

export function failure(status, message) {
  if (+status === 429 || /rate.limit|quota|\b429\b/i.test(message)) return 'Rate limited';
  if (+status === 401 || +status === 403) return 'Access denied';
  if (+status === 408 || /timeout|timed out|abort/i.test(message)) return 'Request timed out';
  if (+status >= 500) return 'Service unavailable';
  if (/no usable|invalid json|parse/i.test(message)) return 'Invalid response';
  return +status >= 400 ? 'Request rejected' : 'Call failed';
}

export function pauseLane(lane, reason, retry, now = Date.now()) {
  lane.failures = Math.min(6,(lane.failures || 0)+1);
  lane.pauseReason = reason;
  const seconds = Math.max(reason === 'Rate limited' ? 30 : reason === 'Access denied' ? 120 : 0,
    Math.min(60,2 ** lane.failures), Number.isFinite(+retry) ? Math.min(+retry,86400) : 0);
  lane.backoffFrom = now;
  lane.backoff = now + seconds * 1000;
}

export const ENTRY_FILTERS = Object.freeze({
  proven:'Proven only', all:'All qualified entries', ai:'AI picks only', nexus:'Nexus entries only', free:'All signals · experimental free rein'
});
export function entryFilter(value) {
  return typeof value==='string' && Object.hasOwn(ENTRY_FILTERS,value) ? value : 'proven';
}
export function eligible(filter,c) {
  if (entryFilter(filter)!=='proven') return true;
  return !!c && c.proofStatus==='PROVEN' && !c.provisional &&
    (c.state==='READY' || (c.state==='SIGNAL' && c.proofLevel==='strategy'));
}
export function allowedEntry(settings,c,role) {
  if (role==='manual') return true;
  const filter=entryFilter(settings.entryFilter);
  if (role==='turbo' && (!settings.turbo || filter==='nexus')) return false;
  if (filter==='ai' && role!=='turbo') return false;
  return eligible(filter,c);
}
