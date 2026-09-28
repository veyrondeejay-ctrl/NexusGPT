// Small per-browser logs used to judge the three modes fairly:
//   aiCalls — every real AI call (review or Turbo pick), so AI cost can be set against results.
//   vetoLog — what each trade the AI reviewer turned down WOULD have done (resolved like a shadow trade).
const mk = (key, cap, days) => ({
  all() { try { const cut = Date.now() - days * 864e5; return (JSON.parse(localStorage.getItem(key) || '[]') || []).filter((x) => x.t >= cut); } catch { return []; } },
  push(x) { const l = this.all(); l.push(x); try { localStorage.setItem(key, JSON.stringify(l.slice(-cap))); } catch { /* */ } },
});
const calls = mk('nexus.ai.calls', 5000, 30), vetoes = mk('nexus.review.vetoes', 1000, 90);
export const aiCalls = {
  add(kind, by, mode) { calls.push({ t: Date.now(), k: kind, by: by || '', m: mode || '' }); },
  // calls made while in a given mode ('review' or 'turbo'), since a time
  forMode(mode, sinceMs = 0) { return calls.all().filter((x) => (x.m || (x.k === 'turbo' ? 'turbo' : 'review')) === mode && x.t >= sinceMs).length; },
};
export const vetoLog = {
  add(v) { vetoes.push(v); },
  summary(acct = null) {
    const l = vetoes.all().filter((v) => !acct || acct === 'all' || v.acct === acct);
    const won = l.filter((v) => v.won).length, net = l.reduce((a, v) => a + v.pl, 0);
    return { n: l.length, won, lost: l.length - won, wouldNet: Math.round(net * 100) / 100 };
  },
};
