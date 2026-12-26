// Display-only market classification. Missing and unexpected broker statuses are not open.
export function marketAvailability(market) {
  const status = String(market?.status || '').trim().toUpperCase();
  if (status === 'TRADEABLE') return { key: 'open', label: 'Open', rank: 0 };
  if (status === 'CLOSED') return { key: 'closed', label: 'Closed', rank: 2 };
  if (status === 'HALTED' || status === 'SUSPENDED') return { key: 'unavailable', label: status === 'HALTED' ? 'Halted' : 'Suspended', rank: 1 };
  return { key: 'unavailable', label: status ? status.replace(/_/g, ' ').toLowerCase().replace(/^./, x => x.toUpperCase()) : 'Status unknown', rank: 1 };
}

export function marketRows(markets, { search = '', category = '', availability = 'all', favourites = new Set() } = {}) {
  const q = search.trim().toLowerCase();
  const scoped = markets.filter(m => (!category || m.assetClass === category) && (!q || (m.epic + ' ' + m.name).toLowerCase().includes(q)));
  const counts = { all: scoped.length, open: 0, closed: 0, unavailable: 0 };
  for (const m of scoped) counts[marketAvailability(m).key]++;
  const rows = scoped.filter(m => availability === 'all' || marketAvailability(m).key === availability)
    .sort((a,b) => marketAvailability(a).rank - marketAvailability(b).rank || Number(favourites.has(b.epic)) - Number(favourites.has(a.epic)));
  return { rows, counts };
}
