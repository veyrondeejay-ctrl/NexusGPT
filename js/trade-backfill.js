export function missingTradeBatch(own, remote, limit=5) {
  const remoteIds = new Set(remote.map(t => t.id));
  const time = t => Date.parse(t.placed_at || t.opened_at || t.closed_at || '');
  const oldest = remote.length >= 2000 ? Math.min(...remote.map(time).filter(Number.isFinite)) : -Infinity;
  return own.filter(t => !remoteIds.has(t.id) && (t.status === 'open' || time(t) >= oldest || (remote.length < 2000 && !Number.isFinite(time(t)))))
    .sort((a,b) => (b.status === 'open') - (a.status === 'open') || (time(b)||0)-(time(a)||0)).slice(0,limit);
}
