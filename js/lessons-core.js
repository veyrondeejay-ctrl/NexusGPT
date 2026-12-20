// Lessons: every closed contract on any Nexus trader (binary, cfds, crypto) becomes a lesson. This file turns the
// lessons into what the AIs act on — used by the server (api/lessons.js) and by the pages (fallback, simulators).
//
// A lesson: { t, p: 'binary'|'cfds'|'crypto', m: market, k: setup, by: who placed it, c: AI confidence 0-100,
//             w: 1 won / 0 lost, pl: profit, be: break-even win rate 0-1 }
//
// mode — how picky the AIs should be right now:
//   normal     the record is fine
//   careful    3+ losses in a row here, or the recent win rate is under what the payouts need, or all three
//              traders together are losing — take only clearly better-than-break-even setups
//   defensive  5+ losses in a row here, or well under break-even, or 7+ in a row across all traders —
//              only the highest-probability setups, and nothing that has been losing
// Caution eases on its own after a quiet spell (20 min: one step, 60 min: normal).
export const MODES = ['normal', 'careful', 'defensive'];

const wr = (a) => (a.length ? a.filter((x) => x.w).length / a.length : null);
const beOf = (a) => { const v = a.map((x) => (Number.isFinite(x.be) ? x.be : 0.5)); return v.length ? v.reduce((s, x) => s + x, 0) / v.length : 0.5; };
const streak = (a) => { let n = 0; for (let i = a.length - 1; i >= 0 && !a[i].w; i--) n++; return n; };
const r2 = (x) => (x == null ? null : Math.round(x * 100) / 100);

export function summarize(all, platform, now = Date.now()) {
  const list = (all || []).filter((x) => x && typeof x.w === 'number').sort((a, b) => a.t - b.t);
  const mine = list.filter((x) => x.p === platform);
  const recent = mine.slice(-20), glob = list.slice(-30);
  const rw = wr(recent), rbe = beOf(recent), st = streak(mine), gst = streak(list), gw = wr(glob);
  let mode = 'normal', why = 'Record is fine';
  let platformMode = 'normal', platformWhy = 'Record is fine';
  if (st >= 5 || (recent.length >= 10 && rw < rbe - 0.1)) {
    platformMode = 'defensive';
    platformWhy = st >= 5 ? `${st} losses in a row` : `winning ${Math.round(rw * 100)}% vs ${Math.round(rbe * 100)}% needed`;
  } else if (st >= 3 || (recent.length >= 8 && rw < rbe)) {
    platformMode = 'careful';
    platformWhy = st >= 3 ? `${st} losses in a row` : `winning ${Math.round(rw * 100)}% vs ${Math.round(rbe * 100)}% needed`;
  }
  if (platformMode === 'defensive' || gst >= 7) {
    mode = 'defensive';
    why = platformMode === 'defensive' ? platformWhy : `${gst} losses in a row across all traders`;
  } else if (platformMode === 'careful' || (glob.length >= 15 && gw < 0.4)) {
    mode = 'careful';
    why = platformMode === 'careful' ? platformWhy : 'all traders together are losing';
  }
  // Cool-off: caution eases after a quiet spell, so waiting for a strong setup can never lock trading up for good
  // (20 min without a new result → one step easier; 60 min → back to normal).
  const lastT = mine.length ? mine[mine.length - 1].t : 0, idle = now - lastT;
  const ease = (m, w) => {
    if (m !== 'normal' && lastT && idle > 60 * 60e3) return ['normal', 'caution eased after a quiet hour'];
    if (m === 'defensive' && lastT && idle > 20 * 60e3) return ['careful', `${w} · easing after a quiet spell`];
    if (m === 'careful' && lastT && idle > 20 * 60e3) return ['normal', 'caution eased after a quiet spell'];
    return [m, w];
  };
  [mode, why] = ease(mode, why);
  [platformMode, platformWhy] = ease(platformMode, platformWhy);
  // Which setups have been paying, and which keep losing (last 300 here, at least 6 trades each).
  const groups = new Map();
  for (const x of mine.slice(-300)) { const g = groups.get(x.k) || { k: x.k, n: 0, w: 0, be: 0, pl: 0 }; g.n++; g.w += x.w; g.be += Number.isFinite(x.be) ? x.be : 0.5; g.pl += Number(x.pl) || 0; groups.set(x.k, g); }
  const stats = [...groups.values()].map((g) => ({ k: g.k, n: g.n, wr: g.w / g.n, be: g.be / g.n, pl: r2(g.pl) }));
  const avoid = stats.filter((g) => g.n >= 6 && g.wr < g.be - 0.05).sort((a, b) => (a.wr - a.be) - (b.wr - b.be)).slice(0, 6).map((g) => ({ k: g.k, n: g.n, wr: r2(g.wr), be: r2(g.be) }));
  const favour = stats.filter((g) => g.n >= 6 && g.wr > g.be + 0.05).sort((a, b) => (b.wr - b.be) - (a.wr - a.be)).slice(0, 6).map((g) => ({ k: g.k, n: g.n, wr: r2(g.wr), be: r2(g.be) }));
  const brains = {};
  for (const x of mine.slice(-300)) { const b = (brains[x.by || 'nexus'] ||= { n: 0, w: 0, pl: 0 }); b.n++; b.w += x.w; b.pl = r2(b.pl + (Number(x.pl) || 0)); }
  return { platform, mode, why, platformMode, platformWhy, total: mine.length, all: list.length, recent: { n: recent.length, wr: r2(rw), be: r2(rbe), streak: st }, global: { n: glob.length, wr: r2(gw), streak: gst }, avoid, favour, brains };
}

// How much stricter each mode is. edge = required (win rate − break-even); conf = AI confidence needed (0-100).
export const STRICT = {
  normal: { edge: 0, conf: 0, signal: 0, scoreUp: 0, minRR: 0, cryptoConf: 0 },
  careful: { edge: 0.02, conf: 55, signal: 5, scoreUp: 5, minRR: 1.5, cryptoConf: 0.03 },
  defensive: { edge: 0.05, conf: 65, signal: 12, scoreUp: 10, minRR: 2, cryptoConf: 0.07 },
};

// What the AIs are told (small, so it costs almost nothing).
export const forAI = (s) => (s ? { mode: s.mode, why: s.why, recent_win_rate: s.recent.wr, needed_win_rate: s.recent.be, losses_in_a_row: s.recent.streak,
  avoid: s.avoid.map((a) => a.k), favour: s.favour.map((a) => a.k) } : null);
