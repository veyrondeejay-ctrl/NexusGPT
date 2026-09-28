// Nexus icons for Binary markets and trade types (assets/binary/*.webp). Drawn as preloaded CSS backgrounds: the
// pictures are fetched and decoded once and kept, so tables that redraw every second never make them blink.
const B = '/assets/binary/';
const SYM = {
  R_10: 'v10', R_25: 'v25', R_50: 'v50', R_75: 'v75', R_100: 'v100',
  '1HZ10V': 'v10s', '1HZ25V': 'v25s', '1HZ50V': 'v50s', '1HZ75V': 'v75s', '1HZ100V': 'v100s', '1HZ150V': 'v100s', '1HZ250V': 'v100s',
  RDBULL: 'bull', RDBEAR: 'bear',
};
const TYPE = { CALL: 'rise', PUT: 'fall', DIGITEVEN: 'even', DIGITODD: 'odd', DIGITOVER: 'over', DIGITUNDER: 'under', DIGITMATCH: 'match', DIGITDIFF: 'differ', ACCU: 'accu' };
const LABEL = [[/^rise|higher|\bup\b/i, 'rise'], [/^fall|lower|\bdown\b/i, 'fall'], [/^even/i, 'even'], [/^odd/i, 'odd'], [/^over/i, 'over'], [/^under/i, 'under'], [/^match/i, 'match'], [/^differ/i, 'differ'], [/^accu/i, 'accu']];
const ALL = ['v10', 'v25', 'v50', 'v75', 'v100', 'v10s', 'v25s', 'v50s', 'v75s', 'v100s', 'step', 'bull', 'bear', 'rise', 'fall', 'even', 'odd', 'over', 'under', 'match', 'differ', 'accu'];

// Keep decoded copies alive for the life of the page.
const keep = [];
if (typeof Image !== 'undefined') for (const k of ALL) { const im = new Image(); im.decoding = 'async'; im.src = `${B}${k}.webp`; im.decode?.().catch(() => {}); keep.push(im); }

export function symKey(sym, name = '') {
  const s = String(sym || '');
  if (SYM[s]) return SYM[s];
  if (/^stpRNG\d*$/i.test(s) || /^step index/i.test(name)) return 'step';
  const v = /^volatility (\d+)( \(1s\))?/i.exec(name); if (v) { const n = +v[1]; const k = n >= 100 ? '100' : n >= 75 ? '75' : n >= 50 ? '50' : n >= 25 ? '25' : '10'; return `v${k}${v[2] ? 's' : ''}`; }
  if (/bull/i.test(name)) return 'bull'; if (/bear/i.test(name)) return 'bear';
  return null;
}
export function typeKey(t) {
  const ct = String(t?.contract_type || t?.type || t?.spec?.type || '').toUpperCase();
  if (TYPE[ct]) return TYPE[ct];
  const lbl = String(t?.label || t?.spec?.label || ''); const hit = LABEL.find(([re]) => re.test(lbl.trim()));
  return hit ? hit[1] : null;
}
const icon = (k, cls, title) => (k ? `<span class="bic ${cls}" style="background-image:url(${B}${k}.webp)"${title ? ` title="${title}"` : ''} aria-hidden="true"></span>` : '');
export const symIcon = (sym, name) => icon(symKey(sym, name), 'sym');
export const typeIcon = (t) => icon(typeKey(t), 'type');
