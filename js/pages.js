import { slots as slotSnapshot, ENTRY_FILTERS } from './runtime-health.js';
import {learningReport,quoteCoverage} from './learning-report.js';
import {validSettlement,needsSettlementReview} from './settlement-time.js';
import {shared} from './shared.js';
import {latestForExport} from './export-snapshot.js';
import { evidenceStatus, evidenceRow, SHADOW_COLUMNS } from './evidence-report.js';
import {journal,dayKey,sessions} from './nexus-ui.js';
import {lastResults} from './vps-bridge.js';
import { symIcon, typeIcon } from './bicons.js';
import { pickEngine, turboStatus, groqPace } from './turbo.js';
import { icon } from './icons.js';
import { isAdmin } from './role.js';
import { LatencyGauge } from './latency-gauge.js';
import { lessons } from './lessons.js';
// Page views. Each page: mount(el, ctx) once, update(ctx, paint) on every refresh.
import { esc, money, pct, num, timeHMS, maskId } from './util.js';
import { FAMILY_LABEL, DEFAULT_SETTINGS, MIN_STAKE } from './config.js';
import { recoveryLadder, roomToStop, STOP_LABEL, trailFloor } from './risk.js';
import { summarize, groupBy, calibration, dailyPL } from './perf.js';
import { startOAuth } from './auth.js';
import { toCSV } from './csv.js';
import { download, stamp } from './util.js';
import { aiCalls, vetoLog } from './mode-log.js';
import { STRATEGIES } from './strategies.js';

const s0 = (c) => c.settings.get();
// Who placed a trade. Professional, quiet labels: a coloured mark + a clear name; details on hover.
const ORIGIN = {
  nexus: ['nexus', 'Nexus Engine', 'Placed by Nexus\'s own rules (proven or probation setup)'],
  jev: ['jev', 'Jev AI', 'Chosen by Jev (TypeSafe)'],
  groq: ['groq', 'Groq AI', 'Chosen by Groq (reasoning model)'],
  gemini: ['gemini', 'Gemini AI', 'Chosen by Gemini AI'],
  'jev+groq+gemini': ['trio', 'Jev + Groq + Gemini', 'At least two AI votes agreed'],
  'nexus+jev+groq+gemini': ['ntrio', 'Nexus + Jev + Groq + Gemini', 'Nexus trade approved by at least two AIs'],
  'nexus+gemini': ['ngem', 'Nexus + Gemini AI', 'Nexus found it, Gemini AI reviewed and accepted it'],
  'jev+groq': ['duo', 'Jev + Groq', 'Jev shortlisted, Groq made the final call'],
  'nexus+jev': ['nj', 'Nexus + Jev', 'Nexus found it, Jev reviewed and accepted it'],
  'nexus+groq': ['ng', 'Nexus + Groq', 'Nexus found it, Groq reviewed and accepted it'],
  'nexus+jev+groq': ['njg', 'Nexus + Jev + Groq', 'Nexus found it, Jev and Groq reviewed and accepted it'],
  'nexus+turbo': ['confirmed', 'Nexus · AI-confirmed', 'Nexus trade that the AI also voted to take (earlier version)'],
  turbo: ['turbo', 'Turbo AI', 'Chosen by Turbo AI (earlier version)'],
};
const ROLE = { turbo: 'AI pick', strategy: 'Strategy', probation: 'Probation', entry: 'Proven entry', burst: 'Burst', recovery: 'Recovery', manual: 'Manual', auto: 'Auto' };
const roleLabel = (r) => ROLE[r] || (r ? r[0].toUpperCase() + r.slice(1) : '—');
const statusChip = (st) => (st === 'open' ? '<span class="stchip open">Open</span>' : st === 'won' ? '<span class="stchip won">Won</span>' : st === 'lost' ? '<span class="stchip lost">Lost</span>' : st === 'even' || st === 'sold' ? '<span class="stchip">Even</span>' : esc(st || '—'));
export const originBadge = (o) => { const [k, l, tip] = ORIGIN[o] || ORIGIN.nexus; return `<span class="origin ${k}"${isAdmin() ? ` title="${tip}"` : ''}><i></i>${l}</span>`; };
const hb = (c, v, o) => (c.settings.get().hideBalances ? '••••' : money(v, o));
const plCls = (v) => (v > 0 ? 'up' : v < 0 ? 'down' : '');
function displaySession(engine) {
  if (!engine.remote?.active) return engine.rs || lastResults(engine);
  const m = engine.remote.metrics;
  return {sessionPL:m?.pl, ...m?.counts};
}
const sessCls = (v) => (Number(v) < 0 ? 'down' : 'up'); // session P/L: always green or red
const REASON = {
  proven_edge: 'Proven in shadow — ready for real trades', probation: 'Profitable in shadow — minimum-stake probation', shadow_proving: 'Shadow-trading to prove itself', shadow_rejected: 'Shadow record is below break-even',
  awaiting_quote: 'Waiting for a live Deriv payout', edge_below_min: 'Proven, but edge is below your minimum', low_payout: 'Payout too small for the risk',
  no_signal: 'No signal right now', insufficient_sample: 'Collecting ticks',
};
const BLOCK = { ai_rejected: 'The AI reviewed it and said no', accu_open: 'Accumulator already open on that market', low_payout: 'Payout dropped below your minimum', slots_full: 'All contract slots busy', stop_loss_room: 'Stake would breach stop loss', max_trades: 'Session trade limit', session_stopped: 'Session stopped', fresh_payout_gate: 'Fresh quote no longer beats the proven record', api_error: 'Deriv rejected the request' };

// ---------------------------------------------------------------- dashboard (pit wall)
const binaryScope = c => JSON.stringify([c.conn.account?.account_id, c.conn.type]);
const savedBinary = c => c.ledger.trades.filter(t=>c.conn.account?.account_id != null && String(t.account_id)===String(c.conn.account.account_id)&&t.account_type===c.conn.type);
async function binaryRows(c){
 const scope=binaryScope(c);
 await c.ledger.load(true);
 if(scope!==binaryScope(c)) throw Error('Account changed');
 return savedBinary(c);
}
function dayReport(c,date,all=false){
 const scope=binaryScope(c);
 const cached=()=>scope===binaryScope(c)?(all?c.ledger.trades:savedBinary(c)):[];
 journal(date,async()=>{await binaryRows(c);return cached()},(rows,date,stale)=>c.ledger.exportCSV({rows,date,cached:stale}),cached);
}
const dashboard = {
  nav: 'Dashboard', eyebrow: 'Pit wall', title: 'Race Control', sub: 'Live account, engine and AI telemetry',
  mount(el, c) {
    el.innerHTML = `${isAdmin() ? '<div id="d-latency"></div>' : ''}<div id="d-strip"></div>
      <div class="pw-hero" id="d-cards"></div>
      <div class="pw-deck">
        <div class="pw-main">
          <div class="card pw-launch" id="d-core"></div>
          <div class="card pw-today" id="d-today"></div>
          <div class="pw-stats" id="d-stats"></div>
          <div class="card" id="d-slots"></div>
        </div>
        <aside class="pw-side">
          <div class="card pw-link" id="d-link"></div>
          <div class="card pw-ai" id="d-ai"></div>
        </aside>
      </div>`;
    if (isAdmin()) { this.latencyGauge = new LatencyGauge({ getSample: () => c.engine.remote?.sample || ({ rtt: c.conn.socket?.latency ?? c.conn.socket?.latencyMs ?? null, event: c.conn.state === 'reconnecting' ? true : false }), label: 'Browser' }); this.latencyGauge.start(el.querySelector('#d-latency')); }
    el.addEventListener('click', (e) => onLinkClick(e, window.nexus));
    el.addEventListener('click', async (e) => {
      if(e.target.closest('[data-today-csv]')){
        const scope=binaryScope(c),date=dayKey();
        const snap=await latestForExport(()=>binaryRows(c),()=>scope===binaryScope(c)?savedBinary(c):[]);
        if(scope!==binaryScope(c))return c.toast('Account changed. Retry the export.','warn');
        const rows=sessions(snap.rows,date).flat();
        if(rows.length){c.ledger.exportCSV({rows,date,cached:!snap.fresh});c.toast(snap.fresh?`Exported ${rows.length} trades`:`Exported ${rows.length} saved trades; sync pending`,snap.fresh?'win':'warn')}
        else c.toast(snap.fresh?'No transactions today':'Sync unavailable; no saved transactions today','warn');return;
      }
      if(e.target.closest('[data-today-view]'))return dayReport(c,dayKey());
      if (!e.target.closest('[data-do="today-reset"]')) return;
      const c = window.nexus;
      if (!(await c.confirmModal({ title: 'Reset today\'s P/L?', body: 'Today\'s total starts again from zero now. Your trades and the session list stay in the ledger.', confirm: 'Reset' }))) return;
      todayReset.set(c.conn.type || 'demo'); c.toast('Today\'s P/L reset'); c.dirty();
    });
  },
  unmount() { this.latencyGauge?.stop(); this.latencyGauge = null; },
  update(c, paint) {
    paint('d-strip', telemetryStrip(c));
    paint('d-today', todayCard(c));
    const rs = displaySession(c.engine), s = c.engine.s, sum = c.scanner.summary(); // effective (Adapt to balance)
    const pl = rs?.sessionPL || 0;
    const tgt = Math.min(100, Math.max(0, (pl / s.takeProfit) * 100)), lim = Math.min(100, Math.max(0, (-pl / s.stopLoss) * 100));
    const seg = (pctv, cls) => `<div class="pw-seg ${cls}">${Array.from({ length: 20 }, (_, i) => `<i class="${(i + 1) * 5 <= pctv + 0.001 ? 'on' : ''}"></i>`).join('')}</div>`;
    paint('d-cards', `
      <div class="pw-tile pw-balance">
        <div class="pw-k">${icon('wallet')}${c.conn.connected ? `${c.conn.type === 'real' ? 'Real' : 'Demo'} balance` : 'Balance'}<span>${esc(c.conn.currency || '')}</span></div>
        <div class="pw-v">${c.conn.balance == null ? '—' : hb(c, c.conn.balance)}</div>
        <div class="pw-s">${c.conn.connected ? 'Live from Deriv' : 'Connect Deriv to see your balance'}</div>
      </div>
      <div class="pw-tile pw-pl ${sessCls(pl)}">
        <div class="pw-k">${icon('flag')}Session P/L<span class="pw-state ${rs?.stopped ? 'stop' : (c.engine.running||c.engine.remoteRunning) ? 'live' : ''}">${rs?.rows ? 'Last session' : rs?.stopped ? 'Stopped' : (c.engine.running||c.engine.remoteRunning) ? 'Live' : 'Idle'}</span></div>
        <div class="pw-v">${c.engine.remote?.active && !Number.isFinite(rs?.sessionPL) ? '—' : money(pl, { sign: true })}</div>
        <div class="pw-gauges">
          <div><div class="pw-gl"><span>Target</span><b>+${money(s.takeProfit).slice(1)}</b></div>${seg(tgt, 'up')}</div>
          <div><div class="pw-gl"><span>Stop loss</span><b>−${money(s.stopLoss).slice(1)}</b></div>${seg(lim, 'down')}</div>
        </div>
      </div>
      <div class="pw-tile pw-ready">
        <div class="pw-k">${icon('target')}Ready entries<span>Now</span></div>
        <div class="pw-v">${sum.ready}<small> + ${sum.probation} probation</small></div>
        <div class="pw-s">${sum.proven}/${sum.provable} setups proven${sum.closest ? ` · closest: ${esc(sum.closest.label)} (${pct(sum.closest.lb)} vs ${pct(sum.closest.breakeven)} needed)` : ''}</div>
      </div>`);
    const st = c.engine.remote?.active || rs?.rows
      ? {wins:rs.wins, losses:rs.losses, count:rs.wins+rs.losses, winRate:rs.wins/(rs.wins+rs.losses)}
      : summarize(rs ? c.ledger.forSession(c.engine.session.id) : []);
    paint('d-stats', `
      <div class="pw-stat"><span>Contracts</span><b>${rs?.placed ?? (c.engine.remote?.active?'—':0)}</b></div>
      <div class="pw-stat up"><span>Won</span><b>${st.wins ?? '—'}</b></div>
      <div class="pw-stat down"><span>Lost</span><b>${st.losses ?? '—'}</b></div>
      <div class="pw-stat best"><span>Win rate</span><b>${st.count ? pct(st.winRate, 0) : '—'}</b></div>`);
    paint('d-core', launchCard(c));
    paint('d-link', linkCard(c));
    paint('d-ai', aiPanel(c));
    paint('d-slots', slotsCard(c));
  },
};

// Broadcast-style telemetry strip: one line of live system status.
function telemetryStrip(c) {
  const sum = c.scanner.summary(), m = c.market.health();
  const {free,max} = slotSnapshot(c.engine,c.settings.get().maxConcurrent);
  const conn = c.conn.connected ? (c.engine.reconciled ? 'Connected' : 'Checking contracts') : c.conn.state === 'reconnecting' ? 'Reconnecting' : 'Not linked';
  const env = c.SIM ? 'Simulator' : c.conn.connected ? (c.conn.type === 'real' ? 'Real' : 'Demo') : '—';
  const cell = (k, v, cls = '') => `<div class="pw-cell ${cls}"><span>${k}</span><b>${v}</b></div>`;
  return `<div class="pw-strip">
    ${cell('Engine', `<i class="led ${c.conn.connected ? 'on' : ''}"></i>${conn}`)}
    ${cell('Environment', env, c.conn.type === 'real' && c.conn.connected ? 'real' : '')}
    ${cell('Account', c.conn.account ? esc(maskId(c.conn.account.account_id)) : '—')}
    ${cell('Markets', `${m.ready}/${m.markets} ready`)}
    ${cell('Signals', `${sum.ready} ready · ${sum.probation} prob.`)}
    ${cell('Slots', `${free}/${max} free`)}
    ${cell('Entry gate', `${sum.confidence}%${(c.conn.type === 'real' ? s0(c).probationOnReal : s0(c).probation) ? ' + trial' : ''}`, 'hl')}
    ${cell('Continuity', c.engine.remote?.active ? 'Server' : c.cockpit.isOpen ? 'Cockpit' : c.keep.wakeLock ? 'Awake lock' : 'Tab')}
  </div>`;
}

// Launch control: F1-style start lights, big start/stop, key engine numbers, rules.
function launchCard(c) {
  const s = c.engine.s, sum = c.scanner.summary(), run = (c.engine.running||c.engine.remoteRunning);
  const remote=c.engine.remote, pending=remote?.active&&!run;
  const since = Date.now() - (c.launchAt || 0);
  // Start sequence after pressing Start: lights come on one by one (0–2 s), go out, then show green.
  const lit = since < 2000 ? Math.min(5, Math.floor(since / 400) + 1) : 0;
  const phase = since < 2000 ? 'red' : since < 2500 ? 'out' : run ? 'green' : 'off';
  const lights = Array.from({ length: 5 }, (_, i) => `<span class="pw-light ${phase === 'red' ? (i < lit ? 'red' : '') : phase === 'green' ? 'green' : ''}"><i></i><i></i></span>`).join('');
  const pb = (c.conn.type === 'real' ? s.probationOnReal : s.probation) ? ` Setups already profitable in shadow (${s.probationMinTrades}+ trades) may take minimum-stake probation trades, up to −$${s.probationBudget} per session.` : '';
  const how = `Every signal is first shadow-traded at Deriv's real payout. A setup uses real money only after ${s.proofMinTrades}+ shadow trades prove it beats break-even (${sum.confidence}% confidence, corrected for ${sum.tests} setups tested at once), and only if a win pays at least ${s.minProfitPct}% of the stake.${pb} After a loss Nexus ${s.rotateAfterLoss ? `rotates to a different ${s.rotateMode === 'both' ? 'market and trade type' : s.rotateMode === 'market' ? 'market' : 'trade type'}` : 'waits for the next best entry'}.`;
  const real = c.conn.type === 'real' && c.conn.connected;
  return `<div class="pw-head"><div><div class="lbl">Launch control</div><h3>Scanner + trade engine</h3></div>
      <div class="row">${c.cockpit.supported ? `<button class="btn sm ghost" data-act="cockpit" type="button">${icon('pip')}${c.cockpit.isOpen ? 'Cockpit live' : 'Cockpit'}</button>` : ''}<span class="pw-tag ${run ? 'live' : ''}">${run ? 'Armed' : pending ? esc(remote.state) : 'Idle'}</span></div></div>
    <div class="pw-lights ${phase}">${lights}</div>
    <div class="pw-go">
      <button class="btn pw-start ${real ? 'real' : ''} ${run ? 'running' : ''}" data-act="start" type="button" ${run || (pending && remote.state!=='Paused') || !c.conn.connected ? 'disabled' : ''}>${run ? `<i class="led on"></i>Automation running` : pending ? (remote.state==='Paused'?'Resume':esc(remote.state)) : `${icon('play')}${real ? 'Start real automation' : 'Start automation'}`}</button>
      <button class="btn pw-stop" data-act="stop" type="button" ${run || pending ? '' : 'disabled'}>${icon('stop')}Stop</button>
    </div>
    ${(() => { const w = remote?.active ? {tone:run?'ok':'warn',text:'Server · '+remote.reason} : remote?.stoppedReason ? {tone:'warn',text:'Server · '+remote.stoppedReason} : c.engine.waitReason?.(); return w ? `<div class="pw-why ${w.tone}" role="status"><i class="led"></i><span><b>Now:</b> ${esc(w.text)}</span></div>` : ''; })()}
    <div class="pw-telem">
      <div><span>Markets</span><b>${sum.markets}</b></div>
      <div><span>Setups / tick</span><b>${sum.specs}</b></div>
      <div><span>Proven</span><b>${sum.proven}</b></div>
      <div><span>Confidence</span><b>${sum.confidence}%</b></div>
    </div>
    <div class="pw-rules">${icon('shield')}<span>Stops at <b class="up">+${s.takeProfit}</b> profit, <b class="down">−${s.stopLoss}</b> loss${s.profitLock ? `, below ${s.trailKeepPct}% of peak once above +${s.trailStart}` : ''}, or ${s.lossStreakStop} losses in a row.</span></div>
    <details class="pw-how"><summary>How Nexus chooses entries</summary><p>${esc(how)}</p></details>`;
}

// Today's P/L: every session today on this account type (demo or real), added up, with a reset that starts the day's
// total again from zero. The reset is a marker only — trades stay in the ledger.
const todayKey = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const todayReset = {
  key: 'nexus.today.reset',
  all() { try { return JSON.parse(localStorage.getItem(this.key) || '{}'); } catch { return {}; } },
  at(type) { const r = this.all()[type]; return r && r.day === todayKey() ? r.at : 0; },
  set(type) { const a = this.all(); a[type] = { day: todayKey(), at: Date.now() }; try { localStorage.setItem(this.key, JSON.stringify(a)); } catch { /* */ } },
};
function todayCard(c) {
  const type = c.conn.type || 'demo';
  const start = new Date(); start.setHours(0, 0, 0, 0);
  const from = Math.max(start.getTime(), todayReset.at(type));
  const day = c.ledger.trades.filter((t) => t.status !== 'open' && (t.account_type || 'demo') === type && validSettlement(t.settled_at,t.placed_at) && Date.parse(t.settled_at) >= from);
  const net = day.reduce((a, t) => a + (Number(t.profit) || 0), 0);
  const w = day.filter((t) => t.profit > 0).length, l = day.filter((t) => t.profit < 0).length;
  const bySess = new Map();
  for (const t of day) { const g = bySess.get(t.session_id) || { id: t.session_id, first: Infinity, last: 0, n: 0, net: 0, w: 0 }; const ts = Date.parse(t.placed_at); g.first = Math.min(g.first, ts); g.last = Math.max(g.last, Date.parse(t.settled_at || t.placed_at)); g.n++; g.net += Number(t.profit) || 0; if (t.profit > 0) g.w++; bySess.set(t.session_id, g); }
  const cur = c.engine.session?.id;
  const rows = [...bySess.values()].sort((a, b) => b.first - a.first);
  const hm = (ts) => new Date(ts).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
  const resetAt = todayReset.at(type);
  return `<div class="head"><div><div class="lbl">${icon('calendar')}Today · ${type === 'real' ? 'Real' : 'Demo'}</div><h3>Day's profit / loss</h3></div><button class="btn sm" data-today-view>Sessions</button><button class="btn sm" data-today-csv>Day CSV</button><button class="btn sm" data-do="today-reset" type="button">Reset</button></div>
    <div class="pw-today-v ${net < 0 ? 'down' : 'up'}">${money(net, { sign: true })}</div>
    <div class="pw-today-s"><span><b class="up">${w}</b> won</span><span><b class="down">${l}</b> lost</span><span><b>${day.length}</b> trades</span><span><b>${rows.length}</b> session${rows.length === 1 ? '' : 's'}</span>${resetAt ? `<span class="dim">since reset ${hm(resetAt)}</span>` : ''}</div>
    <div class="pw-today-list">${rows.length ? rows.map((g, i) => `<div class="pw-sess ${g.net < 0 ? 'down' : 'up'}"><span class="n">#${rows.length - i}</span><span class="t">${hm(g.first)}–${hm(g.last)}${g.id === cur && (c.engine.running||c.engine.remoteRunning) ? ' <em>LIVE</em>' : ''}</span><span class="c">${g.n} trade${g.n === 1 ? '' : 's'} · ${g.n ? Math.round((100 * g.w) / g.n) : 0}% won</span><b>${money(g.net, { sign: true })}</b></div>`).join('') : '<div class="dim" style="padding:8px 0">No trades yet today — every session you run shows up here.</div>'}</div>`;
}

// Turbo AI panel: the two AIs as "drivers", mini-sector progress and the next-round timer.
function aiPanel(c) {
  const s = c.settings.get(), cfg = c.turboCfg || {}, E = c.engine;
  const brain = pickEngine(s.turboEngine, cfg);
  const split = ['split', 'trio', 'both'].includes(brain);
  const brainTxt = brain === 'trio' || brain === 'split' && cfg.gemini ? 'Jev, Groq & Gemini independently' : split ? 'Jev & Groq independently' : brain === 'jev' ? 'Jev only' : brain === 'groq' ? 'Groq only' : 'Gemini AI only';
  const aiOn = s.aiReview || s.turbo;
  const modeTxt = s.turbo ? 'AI trading · reviews Nexus too' : aiOn ? 'AI reviewer' : 'Nexus alone';
  const lsn = lessons.now('binary');
  const learnLine = lsn && lsn.all ? `<div class="pw-learn ${lsn.mode}"><i></i><span><b>Learning · ${lsn.mode === 'normal' ? 'steady' : lsn.mode}</b> — ${esc(!isAdmin() ? (lsn.mode === 'normal' ? 'Nexus learns from every closed trade' : lsn.mode === 'careful' ? 'Being more selective for a while' : 'Only its strongest setups for now') : lsn.mode === 'normal' ? `${lsn.all} closed trades studied across all traders` : `${lsn.why}; the AIs only take higher-probability trades until it recovers`)}</span></div>` : '';
  const rv = E.lastReview;
  const revLine = aiOn && rv ? `<div class="pw-last">${icon('shield')}<span>${rv.error ? `Review unavailable — trade held (${esc(rv.error)})` : `${rv.by === 'jev+groq+gemini' ? 'Jev + Groq + Gemini' : rv.by === 'jev+groq' ? 'Jev + Groq' : rv.by === 'groq' ? 'Groq' : rv.by === 'gemini' ? 'Gemini AI' : 'Jev'} ${rv.accept ? 'accepted' : 'rejected'} ${esc(rv.label)} · ${rv.confidence}% · ${rv.ms} ms`} <span class="dim">${Math.round((Date.now() - rv.at) / 1000)} s ago</span></span></div>` : '';
  const mode = E.mode();
  const MODES = [['engine', 'Engine only', 'Nexus trades alone — no AI calls'], ['review', 'Reviewer', 'The AI checks each Nexus trade first'], ['turbo', 'Turbo', 'Nexus trades, and the AIs add picks from qualified setups']];
  const head = `<div class="pw-head"><div><div class="lbl">${icon('zap')}Mode</div><h3>${mode === 'engine' ? 'Nexus trades alone' : brainTxt}</h3></div></div>
    <div class="pw-modes" role="radiogroup" aria-label="Trading mode">${MODES.map(([k, l, tip]) => `<button type="button" role="radio" aria-checked="${mode === k}" class="${mode === k ? 'on' : ''}" data-act="mode" data-mode="${k}" title="${tip}"${k !== 'engine' && !cfg.configured ? ' disabled' : ''}>${l}</button>`).join('')}</div>`;
  const previous=lastResults(E);
  if(previous && previous.rows.some(t=>t.ai_brain)){
    const drivers=['jev','groq','gemini'].map(key=>{
      const picks=previous.rows.filter(t=>String(t.origin).split('+').includes(key));
      const last=picks.reduce((a,b)=>!a||a.placed_at<b.placed_at?b:a,null);
      return `<div class="pw-driver idle"><div class="pw-dh"><b>${key==='jev'?'Jev':key==='groq'?'Groq':'Gemini AI'}</b></div>
        <div class="pw-ds">${picks.length} linked trades</div><div class="pw-dr">${last?esc(last.symbol+' · '+last.label+' · '+last.status):'No attributed trade'}</div></div>`;
    });
    return head+'<div class="pw-mode">Last session · Automation off</div><div class="pw-drivers">'+drivers.join('')+'</div>'+learnLine;
  }
  if (E.remote?.active && aiOn) {
    const lanes = E.remote.metrics?.ai;
    if (!lanes?.length) return head + '<p class="cap">Server · Waiting for AI activity data</p>' + learnLine;
    const names = {jev:'Jev',groq:'Groq',gemini:'Gemini AI'};
    const cards = lanes.map(a => {
      const age = Number.isFinite(a.at) ? Math.max(0,Math.round((Date.now()-a.at)/1000)) : null;
      const status = age == null ? 'Waiting for first response' : (a.ok?'Answered':'Failed')+' · '+age+'s ago';
      const progress = Math.max(0,Math.min(100,Math.round(Number(a.progress)*100)||0));
      return `<div class="pw-driver ${a.ok===false?'bad':a.ok?'ok':'idle'}"><div class="pw-dh"><i class="led"></i><b>${esc(names[a.key]||a.key)}</b></div>
        <div class="pw-ds">${status}</div>
        ${Number.isFinite(a.used)?'<div class="pw-dr">'+a.used.toLocaleString()+' tokens today</div>':''}
        <div class="pw-prog mini"><div class="pw-track"><i style="width:${progress}%"></i></div><div class="pw-status">${esc(a.text)}</div></div></div>`;
    });
    return head + '<div class="pw-mode">Server · '+esc(E.remote.state)+(E.remote.metrics?.entryFilter?' · '+esc(ENTRY_FILTERS[E.remote.metrics.entryFilter]):'')+'</div><div class="pw-drivers">'+cards.join('')+'</div>'+learnLine;
  }
  if (!cfg.configured) return `${head}<p class="cap keep">No AI is reachable right now — Engine only.</p>`;
  if (!aiOn) return `${head}<p class="cap"><b>Engine only</b>: Nexus trades its proven setups by itself and makes no AI calls. <b>Reviewer</b>: the AI (${brainTxt}) checks each trade Nexus is about to place. <b>Turbo</b>: the AIs may also add their own picks — only from setups that passed the same proof checks.</p>`;
  if (!s.turbo) {
    const names = brain === 'trio' ? ['jev', 'groq', 'gemini'] : brain === 'both' || brain === 'split' ? ['jev', 'groq'] : [brain].filter(Boolean);
    const reviewers = `<div class="pw-drivers">${names.map(k => `<div class="pw-driver ${cfg[k] ? 'idle' : 'bad'}"><div class="pw-dh"><i class="led"></i><b>${k === 'jev' ? 'Jev' : k === 'groq' ? 'Groq' : 'Gemini AI'}</b></div><div class="pw-ds">${cfg[k] ? 'Connected · reviews Nexus trades' : 'Unavailable'}</div></div>`).join('')}</div>`;
    return `${head}${learnLine}<div class="pw-mode"><span>${modeTxt}</span><span class="pw-round">Nexus qualifies the setup · each AI reviews independently · first approval can trade</span></div>${reviewers}${revLine}<p class="cap" style="margin-top:8px">${(c.engine.running||c.engine.remoteRunning) ? 'The AIs review Nexus entries; they do not place independent picks in Reviewer mode.' : 'Standing by — reviews start when you start automation. No AI calls while stopped.'}</p>`;
  }
  const H = E.brainHealth || {};
  const wants = brain === 'trio' ? ['jev', 'groq', 'gemini'] : brain === 'gemini' ? ['gemini'] : brain === 'groq' ? ['groq'] : brain === 'jev' ? ['jev'] : ['jev', 'groq'];
  const short = (e) => String(e || '').replace(/https?:\/\/\S+/g, '').replace(/\s+/g, ' ').slice(0, 96);
  const prog = (a, mini) => (a ? `<div class="pw-prog ${a.tone}${a.slow ? ' slow' : ''}${mini ? ' mini' : ''}">${mini ? '' : `<div class="pw-sectors">${a.steps.map((st, i) => `<span class="pw-sector ${i < a.current ? 'done' : i === a.current ? `on ${a.tone}` : ''}">${esc(st.label)}</span>`).join('')}</div>`}<div class="pw-track"><i style="width:${Math.round(Math.max(0.03, a.progress) * 100)}%"></i></div><div class="pw-status"><i class="led"></i>${esc(a.text)}${a.slow ? ' — slower than usual' : ''}</div></div>` : '');
  const driver = (k) => {
    const h = H[k], has = cfg[k];
    const tone = !has ? 'bad' : !h ? 'idle' : h.ok ? 'ok' : 'bad';
    const role = k === 'jev' ? 'Own fast lane · approves its pick' : 'Own lane · approves its pick';
    const lane = split ? E.lane?.(k) : null;
    const src = lane?.ai || E.ai;
    const lat = src && (src.brain === k || src.brain === 'both') ? src.latencyMs : null;
    const status = !has ? 'No key' : !h ? 'Ready' : h.ok ? `Answering · ${Math.round((Date.now() - h.at) / 1000)} s ago` : short(h.reason || h.err);
    const used = groqPace.used(), budget = s.groqDailyTokens || 540000;
    return `<div class="pw-driver ${tone}"><div class="pw-dh"><i class="led"></i><b>${k === 'jev' ? 'Jev' : k === 'gemini' ? 'Gemini AI' : 'Groq'}</b><span>${k === 'jev' ? 'TypeSafe' : k === 'gemini' ? 'Flash' : 'gpt-oss'}</span>${lat ? `<em>${(lat / 1000).toFixed(2)}s</em>` : ''}</div>
      <div class="pw-dr">${role}</div><div class="pw-ds" title="${esc(h?.err || '')}">${esc(status)}</div>
      ${k === 'groq' ? `<div class="pw-budget"><div><i style="width:${Math.min(100, (used / budget) * 100).toFixed(1)}%"></i></div><span>${Math.round(used / 1000)}k / ${Math.round(budget / 1000)}k tokens today</span></div>` : ''}
      ${split && E.aiStatus ? prog(E.aiStatus(Date.now(), k), true) : ''}</div>`;
  };
  const a = !split && E.aiStatus ? E.aiStatus() : null;
  const last = split ? wants.map((k) => E.lane?.(k)?.ai).filter((x) => x?.summary && !x.error).sort((x, y) => y.at - x.at)[0] : E.ai;
  const round = !split && E.ai?.round ? `<span class="pw-round">${esc(E.ai.round.family)} round</span>` : '';
  return `${head}
    <div class="pw-mode"><span>${modeTxt}</span>${split ? '<span class="pw-round">Each places its own trades · no waiting</span>' : round}</div>
    <div class="pw-drivers">${wants.map(driver).join('')}</div>
    ${a ? prog(a, false) : ''}
    ${last?.summary ? `<div class="pw-last">${icon('radio')}<span>${esc(last.summary)}</span></div>` : ''}${revLine}${learnLine}`;
}

function linkCard(c) {
  const st = c.conn.state;
  const head = `<div class="head"><div><div class="lbl">Secure Deriv link</div><h3>Connect your Deriv account</h3></div>${c.conn.remember ? '<span class="chip ok">Session saved</span>' : ''}</div>`;
  if (st === 'loading') return `${head}<p class="cap keep">Checking your Deriv sign-in…</p>`;
  if (!c.conn.accounts.length) {
    const retry = c.conn.state === 'error' && c.conn.error ? `<div class="banner err" style="margin-bottom:12px"><span>${esc(c.conn.error)}</span><button class="btn sm" data-do="retry" type="button" style="margin-left:auto">Try again</button></div>` : '';
    return `${head}${retry}
      <div class="signin">
        <button data-do="oauth" type="button"><span class="ico">D</span><div><b>Sign in with Deriv</b><span>Recommended · authorise on Deriv</span></div></button>
        <button data-do="show-pat" type="button"><span class="ico">API</span><div><b>Link with API token</b><span>Paste a Deriv API token</span></div></button>
      </div>
      <div id="pat-box" style="margin-top:12px" hidden>
        <div class="field"><label for="pat">Deriv API token</label><input class="input mono" id="pat" type="password" autocomplete="off" placeholder="Paste your token"><span class="hint">Needs the “trade” permission. Nexus sends it once to its own server, which keeps it encrypted in a secure cookie. It is never stored in this page.</span></div>
        <button class="btn primary" data-do="link-pat" type="button" style="margin-top:10px">Link account</button>
      </div>
      <label class="toggle-row" style="margin-top:12px"><span class="switch"><input type="checkbox" id="remember" checked><i></i></span><div><b>Stay signed in on this device</b><span>Keeps an encrypted login for 30 days. Turn off on shared devices.</span></div></label>`;
  }
  const acc = c.conn.account;
  const has = (t) => !!c.conn.accountFor(t);
  const connecting = st === 'connecting' || st === 'reconnecting';
  return `${head}
    <div class="seg">
      <button type="button" data-do="acct" data-type="demo" class="${c.conn.type === 'demo' ? 'on' : ''}" ${has('demo') ? '' : 'disabled'}><b>DEMO</b><span>Practice balance</span></button>
      <button type="button" data-do="acct" data-type="real" class="realbtn ${c.conn.type === 'real' ? 'on' : ''}" ${has('real') ? '' : 'disabled'}><b>REAL</b><span>${has('real') ? 'Real-money balance' : 'No real Options account'}</span></button>
    </div>
    <p class="cap keep" style="margin:8px 0 12px">Switching accounts stops automation first. Real mode asks you to confirm.</p>
    <div class="acct" style="${c.conn.type === 'real' ? 'border-color:rgba(255,92,122,.4);background:rgba(255,92,122,.06)' : ''}">
      <div><div class="k">${connecting ? 'CONNECTING…' : c.conn.connected ? 'CONNECTED OPTIONS ACCOUNT' : 'NOT CONNECTED'}</div><div class="v">${esc(maskId(acc?.account_id))}</div><div class="cap keep">${esc(c.conn.currency)} · ${esc(c.conn.type.toUpperCase())} · ${c.conn.kind === 'pat' ? 'API token' : c.conn.kind === 'oauth' ? 'Deriv sign-in' : esc(c.conn.kind || '')}</div></div>
      <div class="med">${c.conn.balance == null ? '—' : hb(c, c.conn.balance)}</div>
    </div>
    <div class="row" style="margin-top:12px">
      ${c.conn.connected || connecting ? '<button class="btn sm" data-do="disconnect" type="button">Disconnect</button>' : `<button class="btn sm primary" data-do="acct" data-type="${c.conn.type}" type="button">Connect ${c.conn.type}</button>`}
      <button class="btn sm danger" data-do="signout" type="button">Sign out</button>
    </div>`;
}

async function onLinkClick(e, c) {
  const b = e.target.closest('[data-do]');
  if (!b) return;
  const d = b.dataset.do;
  const remember = document.getElementById('remember')?.checked ?? true;
  try {
    if (d === 'oauth') await startOAuth(remember);
    if (d === 'show-pat') { const box = document.getElementById('pat-box'); box.hidden = !box.hidden; if (!box.hidden) document.getElementById('pat').focus(); }
    if (d === 'link-pat') {
      const input = document.getElementById('pat');
      const token = input.value.trim();
      if (!token) return c.toast('Paste your Deriv API token first', 'warn');
      b.disabled = true; b.textContent = 'Linking…';
      await c.conn.linkToken(token, remember);
      input.value = '';
      const leftOff = await c.afterSignIn?.(); // bring back your saved settings for this Deriv login
      await c.conn.connect('demo');
      c.toast(leftOff ? 'Deriv account linked — your saved settings are back' : 'Deriv account linked', 'win');
      if (leftOff?.running) c.resumeAutomation?.();
    }
    if (d === 'retry') { if (await c.conn.restore()) await c.conn.connect('demo'); } // never reconnect straight into real money
    if (d === 'acct') await c.switchAccount(b.dataset.type);
    if (d === 'disconnect') { c.engine.stop('manual'); c.conn.disconnect(); }
    if (d === 'signout') {
      if (await c.confirmModal({ title: 'Sign out of Deriv?', body: 'Automation stops and the saved login on this device is removed. Your trade history stays on this device.', confirm: 'Sign out', danger: true })) { c.engine.stop('signed_out'); await c.conn.signOut(); }
    }
    if (d === 'manual') await placeManual(c, b.dataset.key, b);
  } catch (err) {
    c.toast(err.message, 'warn');
    if (b.dataset.do === 'link-pat') { b.disabled = false; b.textContent = 'Link account'; }
  }
  c.dirty();
}

function slotsCard(c) {
  const s = c.settings.get();
  const {rows:open,count,free,max} = slotSnapshot(c.engine,s.maxConcurrent);
  const rows = open.map((t) => `<tr><td class="symc">${symIcon(t.symbol)}${esc(t.symbol)}</td><td><span class="typechip">${typeIcon(t)}${esc(t.label)}</span></td><td>${originBadge(t.origin)} <span class="dim adm-only">${esc(roleLabel(t.role))}</span></td><td class="num">${money(t.stake)}</td><td class="num">${money(t.payout)}</td><td class="num">${timeHMS(Date.parse(t.placed_at))}</td></tr>`).join('');
  return `<div class="head"><div><div class="lbl">Live contract slots</div><h3>${count === null ? 'Checking Server' : count ? `${count} open contract${count > 1 ? 's' : ''}` : `No open ${c.conn.type} contract`}</h3></div><span class="chip">${free} available</span></div>
    ${open.length ? `<div class="table-wrap"><table><thead><tr><th>Market</th><th>Trade</th><th>Role</th><th class="num">Stake</th><th class="num">Payout</th><th class="num">Placed</th></tr></thead><tbody>${rows}</tbody></table></div>` : `<p class="cap keep">${count !== 0 ? 'Waiting for Server contract details' : 'Contract limit · '+max}</p>`}`;
}

// ---------------------------------------------------------------- scanner
let selSymbol = null, filterText = '', readyOnly = false;
const scanner = {
  nav: 'Market Scanner', eyebrow: 'Market intelligence', title: 'Market Entry Quality scanner', sub: 'Every market × trade type, scored on each tick',
  mount(el, c) {
    el.innerHTML = `<div id="s-strip"></div>
      <div class="card" style="margin-bottom:12px"><div class="grid g2" style="align-items:center">
        <div class="row" style="gap:20px;flex-wrap:nowrap"><div class="radar" id="s-radar"></div><div id="s-pulse" style="min-width:0;flex:1"></div></div>
        <div id="s-signal"></div></div>
        <div class="row" id="s-chips" style="margin-top:14px"></div></div>
      <div class="grid g2" style="align-items:start"><div class="card"><div class="head"><div><div class="lbl" id="s-chart-title">Real-time ticks</div><span class="cap keep">Last 120 ticks · Deriv WebSocket data</span></div><span class="mono" id="s-last"></span></div><canvas class="spark" id="s-canvas"></canvas></div>
        <div class="card"><div class="head"><div><div class="lbl">Live digit distribution</div><span class="cap">Last 1,000 ticks · a fair market sits near 10% each</span></div></div><div class="digits" id="s-digits"></div></div></div>
      <div class="grid g5" id="s-stats" style="margin:12px 0"></div>
      <div class="card adm-only" style="margin-bottom:12px"><div class="head"><div><div class="lbl">Strategies</div><h3>Strategy signals right now</h3><p class="cap" style="margin:4px 0 0">Win rates are measured on ticks the strategy didn't use to pick its setup. SIGNAL = beats the payout's break-even and trades.</p></div></div><div class="table-wrap scrollbox" id="s-strat"></div></div>
      <div class="card"><div class="row" style="margin-bottom:12px"><input class="input" id="s-filter" placeholder="Find a market or trade, e.g. R_50, Over 3, Rise" style="flex:1;min-width:200px"><label class="check" style="padding:8px 12px"><input type="checkbox" id="s-ready">Hide blocked &amp; idle</label></div><div class="table-wrap" id="s-table"></div></div>`;
    const f = el.querySelector('#s-filter'); f.value = filterText; f.oninput = () => { filterText = f.value.toLowerCase(); c.dirty(); };
    const r = el.querySelector('#s-ready'); r.checked = readyOnly; r.onchange = () => { readyOnly = r.checked; c.dirty(); };
    el.addEventListener('click', (e) => {
      const chip = e.target.closest('[data-sym]'); if (chip) { selSymbol = chip.dataset.sym; c.dirty(); }
      onLinkClick(e, c);
    });
  },
  update(c, paint) {
    const sum = c.scanner.summary();
    const s = c.settings.get();
    const syms = c.market.symbols.map((x) => x.symbol);
    if (!selSymbol || !syms.includes(selSymbol)) selSymbol = sum.top?.symbol || syms[0];
    paint('s-strip', telemetryStrip(c));
    const best = new Map();
    for (const cd of c.scanner.cands.values()) { const b = best.get(cd.symbol); if (!b || cd.quality > b.quality) best.set(cd.symbol, cd); }
    const blips = syms.map((sym, i) => {
      const b = best.get(sym); if (!b) return '';
      const ang = (i / syms.length) * Math.PI * 2, rad = 8 + (1 - b.quality / 100) * 78;
      return `<span class="blip ${b.state === 'READY' || b.state === 'PROBATION' ? '' : b.state === 'PROVING' ? 'watch' : 'wait'}" style="left:${90 + Math.cos(ang) * rad}px;top:${90 + Math.sin(ang) * rad}px" title="${esc(sym)} ${b.quality}"></span>`;
    }).join('');
    const radar = document.getElementById('s-radar');
    radar.classList.toggle('off', c.market.state !== 'live');
    paint('s-radar', blips);
    const top = sum.top;
    paint('s-pulse', c.market.state !== 'live'
      ? '<div class="lbl">Awaiting live data</div><div class="med">Connecting to markets…</div><p class="cap">The scanner shows real market observations once ticks arrive.</p>'
      : `<div class="lbl">Live market observations</div><div class="med symc">${top ? symIcon(top.symbol) : ''}${esc(top?.symbol || '—')}</div><div class="cap">${esc(top ? `${top.spec.label} · pays +${top.profitPct.toFixed(0)}% · ${REASON[top.reason] || top.reason}` : '')}</div><div class="spread" style="margin-top:10px"><span class="cap">Signal strength</span><b class="mono">${top ? top.quality : '—'}/100</b></div><div class="bar"><i style="width:${top?.quality || 0}%"></i></div><div class="cap" style="margin-top:4px">How far recent ticks lean toward this setup · not a win probability</div>`);
    paint('s-signal', `<div class="card tight" style="border-color:rgba(24,200,255,.3)"><div class="lbl">Shadow-first gate · ${sum.confidence}% confidence</div>
      <p class="cap" style="margin:6px 0 0">A setup needs a signal ≥ ${s.signalFloor}, a win paying ≥ ${s.minProfitPct}% of the stake, and a shadow record of ${s.proofMinTrades}+ trades that beats break-even (corrected for ${sum.tests} setups tested at once).</p>
      <p class="cap" style="margin:6px 0 0">History replay: ${sum.seed.state === 'running' ? `running — ${sum.seed.markets}/${sum.seed.total} markets` : sum.seed.state === 'done' ? `${sum.seed.outcomes.toLocaleString()} outcomes from ${sum.seed.ticks.toLocaleString()} past ticks${sum.seed.restored ? ` (saved ${new Date(sum.seed.doneAt).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}, refreshed every 12 h)` : ''}` : c.settings.get().seedHistory ? 'starting…' : 'off'} · prices from your ${sum.quoteSource === 'account' ? 'account' : 'public feed (connect Deriv for account prices)'}</p>
      <p class="cap" style="margin:6px 0 0"><b>${sum.proven}</b> of ${sum.provable} well-paying setups proven · ${sum.shadowResolved.toLocaleString()} shadow trades checked · ${sum.liveQuotes} live payouts</p></div>`);
    paint('s-chips', syms.map((sym) => { const b = best.get(sym); return `<button class="chip btn ${sym === selSymbol ? 'ok' : ''}" data-sym="${esc(sym)}" type="button"><span class="dot ${b?.state === 'READY' ? 'on' : b?.state === 'PROVING' ? 'warn' : ''}"></span>${symIcon(sym)}${esc(sym)}</button>`; }).join(''));
    const buf = c.market.buffers.get(selSymbol);
    if (buf) {
      document.getElementById('s-chart-title').textContent = `${selSymbol} · real-time ticks`;
      document.getElementById('s-last').textContent = buf.quotes.length ? buf.quotes[buf.quotes.length - 1].toFixed(buf.decimals) : '';
      drawSpark(document.getElementById('s-canvas'), buf.quotes.slice(-120));
      const h = new Array(10).fill(0); const d = buf.digits.slice(-1000); d.forEach((x) => h[x]++);
      const mx = Math.max(...h, 1), n = d.length || 1;
      paint('s-digits', h.map((v, i) => { const p = v / n; return `<div class="d"><span>${i}</span><span class="t"><i class="${p > 0.11 ? 'hi' : p < 0.09 ? 'lo' : ''}" style="width:${(v / mx) * 100}%"></i></span><span style="text-align:right">${(p * 100).toFixed(1)}%</span></div>`; }).join(''));
    }
    const sr = c.scanner.strategyRanked((x) => x.state !== 'IDLE').slice(0, 30);
    paint('s-strat', sr.length ? `<table><thead><tr><th>Strategy</th><th>Market</th><th>Trade</th><th>State</th><th class="num">Held-out win</th><th class="num">Cautious</th><th class="num">Break-even</th><th class="num">Shadow</th><th>Why</th></tr></thead><tbody>${sr.map((x) => `<tr><td>${esc(x.stratName)}</td><td>${esc(x.symbol)}</td><td><span class="typechip">${esc(x.spec.label)}</span></td><td><span class="state ${x.state === 'SIGNAL' ? 'READY' : x.state === 'WATCH' ? 'PROVING' : 'BLOCKED'}">${x.state}</span></td><td class="num">${pct(x.valRate)}</td><td class="num">${pct(x.pCons)}</td><td class="num">${pct(x.breakeven)}</td><td class="num">${x.proofN ? `${pct(x.proofWin, 0)} of ${x.proofN}` : '—'}</td><td class="dim">${esc(x.reason || '')}</td></tr>`).join('')}</tbody></table>` : `<div class="empty">${c.settings.get().strategiesOn ? 'No strategy rules agree right now — they re-check every couple of seconds.' : 'Strategy signals are switched off (Settings → Strategies).'}</div>`);
    paint('s-stats', [['Markets', `${c.market.health().ready}/${syms.length}`, 'with enough ticks'], ['Ready', `${sum.ready} + ${sum.probation}`, 'proven + probation'], ['Proving', sum.proving, 'shadow-trading'], ['Blocked', sum.blocked, `pay under ${s.minProfitPct}%`], ['Proven setups', `${sum.proven}/${sum.provable}`, 'well-paying setups']]
      .map(([k, v, h]) => `<div class="card tight"><div class="lbl">${k}</div><div class="med">${v}</div><div class="cap keep">${h}</div></div>`).join(''));
    let rows = c.scanner.ranked((cd) => (!readyOnly || cd.state === 'READY' || cd.state === 'PROBATION' || cd.state === 'PROVING') && (!filterText || `${cd.symbol} ${cd.spec.label} ${cd.spec.type}`.toLowerCase().includes(filterText))).slice(0, 60);
    paint('s-table', rows.length ? `<table><thead><tr><th>Market</th><th>Trade</th><th>State</th><th class="num">Signal</th><th class="num">Pays</th><th class="num">Break-even</th><th class="num">Shadow record</th><th class="num">Exp. profit</th><th>Payout</th><th></th></tr></thead><tbody>${rows.map((cd) => candRow(cd, c)).join('')}</tbody></table>` : '<div class="empty">No setups match yet. The scanner fills in as ticks arrive.</div>');
  },
};

function candRow(cd, c) {
  const rec = cd.proofN ? `${pct(cd.proofWin, 0)} of ${cd.proofN}` : '—';
  return `<tr><td class="symc">${symIcon(cd.symbol)}<b>${esc(cd.symbol)}</b></td><td><span class="typechip">${typeIcon(cd.spec)}${esc(cd.spec.label)}</span></td><td><span class="state ${cd.state}" title="${esc(REASON[cd.reason] || cd.reason)}">${cd.state}</span></td>
    <td class="num">${cd.quality}<div class="meter"><i style="width:${cd.quality}%"></i></div></td><td class="num ${cd.payoutOk ? '' : 'down'}">+${cd.profitPct.toFixed(0)}%</td><td class="num">${pct(cd.breakeven)}</td>
    <td class="num">${rec}</td><td class="num ${plCls(cd.ev)}">${(cd.ev * 100).toFixed(1)}%</td><td>${cd.provisional ? '<span class="dim">estimated</span>' : '<span class="up">live</span>'}</td>
    <td><button class="btn sm" data-do="manual" data-key="${esc(cd.key)}" type="button" ${c.conn.connected ? '' : 'disabled'}>Place trade</button></td></tr>`;
}

function drawSpark(cv, data) {
  if (!cv || data.length < 2) return;
  const dpr = window.devicePixelRatio || 1, w = cv.clientWidth, h = cv.clientHeight;
  if (cv.width !== w * dpr) { cv.width = w * dpr; cv.height = h * dpr; }
  const g = cv.getContext('2d');
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  g.clearRect(0, 0, w, h);
  const mn = Math.min(...data), mx = Math.max(...data), pad = 12, rg = mx - mn || 1;
  const X = (i) => pad + (i / (data.length - 1)) * (w - pad * 2), Y = (v) => h - pad - ((v - mn) / rg) * (h - pad * 2);
  const css = getComputedStyle(document.documentElement);
  const col = css.getPropertyValue('--a1').trim() || '#2ee6a8';
  g.strokeStyle = 'rgba(128,160,205,.10)'; g.lineWidth = 1;
  for (let i = 1; i < 4; i++) { g.beginPath(); g.moveTo(0, (h / 4) * i); g.lineTo(w, (h / 4) * i); g.stroke(); }
  const grad = g.createLinearGradient(0, 0, 0, h); grad.addColorStop(0, col + '55'); grad.addColorStop(1, col + '00');
  g.beginPath(); data.forEach((v, i) => (i ? g.lineTo(X(i), Y(v)) : g.moveTo(X(i), Y(v)))); g.lineTo(X(data.length - 1), h); g.lineTo(X(0), h); g.fillStyle = grad; g.fill();
  g.beginPath(); data.forEach((v, i) => (i ? g.lineTo(X(i), Y(v)) : g.moveTo(X(i), Y(v)))); g.strokeStyle = col; g.lineWidth = 2; g.stroke();
}

async function placeManual(c, key, btn) {
  const cd = c.scanner.get(key);
  if (!cd) return;
  const s = c.settings.get();
  if (c.conn.type === 'real') {
    const ok = await c.confirmModal({ title: 'Place a real-money trade?', body: `${esc(cd.symbol)} · ${esc(cd.spec.label)} · stake ${money(s.stake)}. This uses real funds.`, confirm: 'Place trade', danger: true });
    if (!ok) return;
  }
  btn.disabled = true;
  try {
    const t = await c.engine.manualTrade(key);
    if (t) c.toast(`Placed ${t.symbol} ${t.label} · ${money(t.stake)}`, 'win');
  } finally { btn.disabled = false; }
}

// ---------------------------------------------------------------- manual
const manual = {
  nav: 'Manual Trading', eyebrow: 'Manual trading', title: 'Best entries', sub: 'Nexus-ranked setups you can place yourself',
  mount(el, c) {
    el.innerHTML = '<div id="m-strip"></div><div class="card" id="m-best" style="margin-bottom:12px"></div><div class="grid g2" id="m-list"></div>';
    el.addEventListener('click', (e) => onLinkClick(e, c));
  },
  update(c, paint) {
    paint('m-strip', telemetryStrip(c));
    const s = c.settings.get();
    const list = c.scanner.ranked((cd) => cd.state === 'READY' || cd.state === 'PROBATION' || cd.state === 'PROVING').slice(0, 14);
    const top = list[0];
    paint('m-best', `<div class="head"><div><div class="lbl">Live entry quality ranking</div><h3>Strongest setups right now</h3><p class="cap" style="margin:4px 0 0">Proven setups first, then by expected profit. Only setups that pay well enough are listed. Manual trades skip the shadow gate, use your base stake (${money(s.stake)}), count toward the session, and still respect the stop loss.</p></div><span class="chip">${list.length} ranked</span></div>
      ${top ? `<div class="spread"><div><div class="med symc">${symIcon(top.symbol)}${esc(top.symbol)} · ${typeIcon(top.spec)}${esc(top.spec.label)}</div><div class="cap">${esc(REASON[top.reason] || '')}</div></div><button class="btn primary" data-do="manual" data-key="${esc(top.key)}" type="button" ${c.conn.connected ? '' : 'disabled'}>Place ${money(s.stake)} trade</button></div>` : '<p class="cap">Waiting for enough ticks to rank setups…</p>'}`);
    paint('m-list', list.map((cd, i) => `<div class="card tight"><div class="spread"><div><div class="lbl">#${i + 1} ranked</div><b style="font-size:16px" class="symc">${symIcon(cd.symbol)}${esc(cd.symbol)}</b><div class="cap keep">${esc(cd.spec.label)} · ${esc(FAMILY_LABEL[cd.spec.family])}</div></div><span class="state ${cd.state}">${cd.state}</span></div>
      <div class="grid g4 adm-only" style="margin:10px 0;gap:8px">${[['Signal', `${cd.quality}/100`], ['Pays', `+${cd.profitPct.toFixed(0)}%`], ['Break-even', pct(cd.breakeven)], ['Shadow wins', cd.proofN ? pct(cd.proofWin) : '—'], ['Shadow trades', cd.proofN], ['Exp. profit', `${(cd.ev * 100).toFixed(1)}%`], ['Lift', `${cd.lift >= 0 ? '+' : ''}${cd.lift.toFixed(1)} pts`], ['Payout', cd.provisional ? 'estimated' : 'live']].map(([k, v]) => `<div><div class="cap keep" style="font-size:11px">${k}</div><b class="mono" style="font-size:13px">${v}</b></div>`).join('')}</div>
      <div class="cap" style="margin-bottom:8px">${esc(REASON[cd.reason] || cd.reason)}</div>
      <button class="btn sm block" data-do="manual" data-key="${esc(cd.key)}" type="button" ${c.conn.connected ? '' : 'disabled'}>Place trade</button></div>`).join('') || '<div class="card empty">No ranked setups yet.</div>');
  },
};

// ---------------------------------------------------------------- automation
const numField = (s, k, label, hint, step = '0.01', prefix = '') => `<div class="field"><label for="f-${k}">${label}</label><input class="input money" id="f-${k}" data-set="${k}" type="number" step="${step}" value="${esc(s[k])}" inputmode="decimal">${hint ? `<span class="hint">${hint}</span>` : ''}</div>`;
const toggle = (s, k, title, desc) => `<label class="toggle-row"><span class="switch"><input type="checkbox" data-bool="${k}" ${s[k] ? 'checked' : ''}><i></i></span><div><b>${title}</b><span>${desc}</span></div></label>`;

const automation = {
  nav: 'Automation & Risk', eyebrow: 'Execution control', title: 'Automation & Risk Management', sub: 'Trade limits, session rules and the automatic entry policy',
  mount(el, c) { renderAutomation(el, c); },
  update(c, paint) {
    const s = c.engine.s; // effective (Adapt to balance)
    const ratio = 0.95;
    paint('a-probe-out', probeTable(c));
    const lad = recoveryLadder(s, ratio);
    paint('a-ladder', `<table class="ladder"><thead><tr><th>Loss #</th><th class="num">Stake</th><th class="num">Total lost</th><th>Within stop?</th></tr></thead><tbody>${lad.rows.slice(0, 7).map((r, i) => `<tr><td>${i + 1}</td><td class="num">${money(r.stake)}</td><td class="num">${money(r.cumulative)}</td><td class="${r.fits ? 'up' : 'bad'}">${r.fits ? 'yes' : 'breaches −' + s.stopLoss}</td></tr>`).join('')}</tbody></table>
      <p class="cap" style="margin-top:8px">With these settings Nexus can absorb <b>${lad.lossesBeforeStop}</b> consecutive losses (Rise/Fall payout ≈95%) before the −${s.stopLoss} stop. Nexus never places a stake that would cross the stop.</p>`);
    const st = c.engine.stats, rs = c.engine.rs;
    const blocked = Object.entries(st.blocked).sort((a, b) => b[1] - a[1]);
    paint('a-funnel', `<div class="grid g4" style="gap:8px">${[['Proven entries', st.entries], ['Burst trades', st.bursts], ['Probation trades', st.probation], ['Probation budget left', money(Math.max(0, s.probationBudget + Math.min(0, rs?.probationNet || 0)))], ['Room to stop', rs ? money(roomToStop(s, rs)) : money(s.stopLoss)], ['Recovery step', rs?.recoveryStep || 0]].map(([k, v]) => `<div class="card tight"><div class="cap keep">${k}</div><b class="mono">${v}</b></div>`).join('')}</div>
      <div class="table-wrap" style="margin-top:10px"><table><thead><tr><th>Why a trade was skipped</th><th class="num">Count</th></tr></thead><tbody>${blocked.length ? blocked.map(([k, v]) => `<tr><td>${esc(BLOCK[k] || k)}</td><td class="num">${v}</td></tr>`).join('') : '<tr><td colspan="2" class="empty">Nothing skipped yet</td></tr>'}</tbody></table></div>
      <p class="cap" style="margin-top:8px">Cooling down after losses: ${c.engine.snapshot().cooldowns.map((x) => esc(x.k.slice(2))).join(', ') || 'none'}</p>`);
  },
};

function stakeAdviceHTML(c) {
  const a = c.scanner.stakeAdvice();
  if (!a?.pick) return '';
  const s = c.settings.get();
  const cur = a.current ? `${(a.current.cut * 100).toFixed(1)}%` : 'not measured';
  const same = Math.abs(a.pick.stake - s.stake) < 1e-9;
  return `<div class="banner ${same ? 'info' : 'warn'}" style="margin-top:10px"><span>Cheapest stake that still leaves ≥10 losses before your −$${s.stopLoss} stop: <b>$${a.pick.stake}</b> — Deriv keeps ${(a.pick.cut * 100).toFixed(1)}% on average (your $${s.stake}: ${cur}).${a.src === 'account' ? '' : ' <i>Public prices — re-measures at your account prices once connected.</i>'}</span>${same ? '' : `<button class="btn sm" data-apply-stake="${a.pick.stake}" type="button" style="margin-left:auto">Use $${a.pick.stake}</button>`}</div>`;
}

function probeTable(c) {
  const pr = c.scanner.stakeProbe;
  if (!pr.rows.length) return `<p class="cap">${pr.running ? 'Quoting…' : 'Quotes a few setups at $0.35, $1, $2 and $5 to show how much of each stake Deriv keeps. Runs automatically once after start-up.'}</p>`;
  const stakes = Object.keys(pr.rows[0].stakes).sort((x, y) => Number(x) - Number(y));
  return `<div class="table-wrap"><table><thead><tr><th>Setup</th>${stakes.map((st) => `<th class="num">$${st}</th>`).join('')}</tr></thead><tbody>${pr.rows.map((r) => `<tr><td>${esc(r.label)}</td>${stakes.map((st) => { const v = r.stakes[st]; return v?.ratio ? `<td class="num" title="Pays ${money(v.payout)} · break-even ${pct(v.breakeven)}">+${v.profitPct.toFixed(0)}% <span class="dim">· cut ${(v.houseEdge * 100).toFixed(1)}%</span></td>` : '<td class="num dim">—</td>'; }).join('')}</tr>`).join('')}</tbody></table></div>
    ${stakeAdviceHTML(c)}
    <p class="cap" style="margin-top:8px">“+X%” = profit on a win. “cut” = share of each stake Deriv keeps on average at fair odds (lower is better). ${pr.running ? 'Still quoting…' : `Measured on ${esc(pr.symbol)} · ${pr.at ? new Date(pr.at).toLocaleString('en-GB', { hour12: false }) : ''}`}</p>`;
}

function marketTable(c) {
  const rows = c.scanner.marketBoard(10);
  if (!rows.length) return '<p class="cap">Building per-market records…</p>';
  return `<div class="table-wrap"><table><thead><tr><th>Market</th><th>Setup</th><th>Status</th><th class="num">Shadow trades</th><th class="num">Win rate</th><th class="num">Cautious win</th><th class="num">Break-even</th><th class="num">Net per $1</th></tr></thead><tbody>${rows.map((r) => `<tr><td>${esc(r.symbol)}</td><td>${esc(r.label)}</td><td><span class="state ${!r.provisional && r.payoutOk && r.status === 'PROVEN' ? 'READY' : r.status === 'REJECTED' || r.payoutOk === false ? 'BLOCKED' : 'PROVING'}">${evidenceStatus(r)}</span></td><td class="num">${r.n}</td><td class="num">${pct(r.winRate)}</td><td class="num">${pct(r.lb)}</td><td class="num">${pct(r.breakeven)}</td><td class="num ${plCls(r.netPerStake)}">${(r.netPerStake * 100).toFixed(1)}¢</td></tr>`).join('')}</tbody></table></div>`;
}

function proofBoard(c) {
  const rows = c.scanner.proofBoard();
  const st = { PROVEN: 'READY', PROVING: 'PROVING', NO_DATA: 'WAIT', REJECTED: 'BLOCKED' };
  return `<div class="table-wrap"><table><thead><tr><th>Setup</th><th>Status</th><th class="num">Pays</th><th class="num">History (n · win)</th><th class="num">Live (n · win)</th><th class="num">Cautious win</th><th class="num">Break-even</th><th class="num">Net per $1</th></tr></thead><tbody>${rows.map((r) => `<tr style="${r.payoutOk ? '' : 'opacity:.45'}"><td>${esc(r.label)} <span class="dim">${esc(r.family)}</span></td><td><span class="state ${r.provisional ? 'PROVING' : r.payoutOk ? st[r.status] : 'BLOCKED'}">${evidenceStatus(r)}</span>${r.payoutOk && r.status === 'PROVING' && r.stage && r.stage !== 'live-only' ? `<div class="dim" style="font-size:10.5px">${r.stage}</div>` : ''}</td><td class="num">+${r.profitPct.toFixed(0)}%${r.provisional ? '<span class="dim">*</span>' : ''}</td><td class="num">${r.histN ? `${r.histN} · ${pct(r.histWin)}` : '—'}</td><td class="num">${r.liveN != null ? (r.liveN ? `${r.liveN} · ${r.liveWin != null ? pct(r.liveWin) : pct(r.winRate)}` : '—') : (r.n ? `${r.n} · ${pct(r.winRate)}` : '—')}</td><td class="num">${r.n ? pct(r.lb) : '—'}</td><td class="num">${pct(r.breakeven)}</td><td class="num ${plCls(r.netPerStake)}">${r.n ? `${r.netPerStake >= 0 ? '+' : ''}${(r.netPerStake * 100).toFixed(1)}¢` : '—'}</td></tr>`).join('')}</tbody></table></div>
    <div class="lbl" style="margin:14px 0 6px">Best market-specific records</div>${marketTable(c)}
    <p class="cap" style="margin-top:8px">Two stages: a setup is first <b>discovered</b> on replayed Deriv tick history (strict test, corrected for testing many setups at once), then must be <b>confirmed</b> on ${c.settings.get().confirmTrades}+ fresh live shadow trades the history never saw. Every record is re-priced at your account's current payout. * = payout estimated until Deriv quotes it.</p>`;
}

function renderAutomation(el, c) {
  const s = c.settings.get();
  const fam = Object.entries(FAMILY_LABEL).map(([k, l]) => `<label class="check ${s.families[k] ? 'on' : ''}"><input type="checkbox" data-fam="${k}" ${s.families[k] ? 'checked' : ''}><div><b>${l}</b><span>${{ risefall: 'CALL / PUT', evenodd: 'Digit parity', overunder: 'Digit barrier 1–8', matchdiff: 'Single digit', accu: 'Hit-and-run with take-profit' }[k]}</span></div></label>`).join('');
  const durs = [1, 2, 3, 4, 5, 7, 10].map((d) => `<label class="check ${s.riseFallDurations.includes(d) ? 'on' : ''}" style="padding:8px 10px"><input type="checkbox" data-dur="${d}" ${s.riseFallDurations.includes(d) ? 'checked' : ''}>${d} tick${d > 1 ? 's' : ''}</label>`).join('');
  el.innerHTML = `
  <div class="grid g2" style="align-items:start">
    <div class="stack">
      <div class="card"><div class="head"><div><div class="lbl">Session caps</div><h3>Hard limits</h3></div><button class="btn sm" id="a-reset" type="button">Reset defaults</button></div>
        ${toggle(s, 'smartStake', 'Adapt to balance', 'On: each session\'s stake, profit target and stop-loss are set from your live balance when it starts. Off: Nexus uses exactly the numbers below.')}
        ${s.smartStake ? `<div class="grid g3" style="margin:10px 0 12px">
          ${numField(s, 'smartStakePct', 'Stake (% of balance)', `Now ≈ $${(Math.max(MIN_STAKE, ((c.conn.balance || 0) * s.smartStakePct) / 100)).toFixed(2)}`)}
          ${numField(s, 'smartTargetPct', 'Profit target (% of balance)', `Now ≈ $${(((c.conn.balance || 0) * s.smartTargetPct) / 100).toFixed(2)}`)}
          ${numField(s, 'smartStopPct', 'Stop-loss (% of balance)', `Now ≈ $${(((c.conn.balance || 0) * s.smartStopPct) / 100).toFixed(2)}`)}
        </div><p class="cap" style="margin:0 0 12px">While this is on, the stake, target and stop-loss below are not used.</p>` : ''}
        <div class="grid g2">
          ${numField(s, 'stake', 'Base stake ($)', `Minimum ${MIN_STAKE}. Default ${DEFAULT_SETTINGS.stake}.`)}
          ${numField(s, 'maxConcurrent', 'Contracts at once (slots)', '1–6 open contracts. Default 4.', '1')}
          ${numField(s, 'takeProfit', 'Profit target ($)', 'Session stops at this profit')}
          ${numField(s, 'stopLoss', 'Stop loss ($)', 'Session stops at this loss')}
          ${numField(s, 'lossStreakStop', 'Stop after losses in a row', 'Safety stop', '1')}
          ${numField(s, 'maxTradesPerSession', 'Max trades per session', '', '1')}
        </div>
        <div style="margin-top:12px">${toggle(s, 'profitLock', 'Trailing profit lock', 'Once profit passes the start level, keep a share of the best profit and stop if it falls back.')}</div>
        <div class="grid g2" style="margin-top:10px">${numField(s, 'trailStart', 'Start protecting at (+$)')}${numField(s, 'trailKeepPct', 'Keep this % of the peak', 'e.g. 60 → peak +$5 locks +$3', '1')}</div>
      </div>
      <div class="card adm-only"><div class="head"><div><div class="lbl">Entry rules</div><h3>What Nexus is allowed to buy</h3></div></div>
        <div class="field"><label for="f-entryFilter">Automatic entries</label>
          <select class="input" id="f-entryFilter" data-set="entryFilter">${Object.entries(ENTRY_FILTERS).map(([key,label])=>`<option value="${key}" ${s.entryFilter===key?'selected':''}>${label}</option>`).join('')}</select>
          <small>${({proven:'Requires current proof and a verified quote, including AI picks and bursts.',all:'Enabled Nexus and Turbo entries, including probation if enabled.',ai:'Only qualified Turbo picks. '+(s.turbo?'Nexus entries are off.':'Turn on Turbo to allow entries.'),nexus:'Nexus selects entries. Your AI review setting still applies.',free:'Experimental. Turbo picks can bypass shadow proof and the minimum payout setting.'})[s.entryFilter]} Manual trades are separate.</small>
          ${c.engine.remote?.active ? '<small>Server · '+esc(ENTRY_FILTERS[c.engine.remote.metrics?.entryFilter] || 'Filter unconfirmed')+' · Changes apply on a new start, not resume.</small>' : ''}
        </div>
        <div class="grid g2">
          ${numField(s, 'minProfitPct', 'Minimum win payout (% of stake)', '50 → a $0.35 trade must win at least $0.18', '1')}
          ${numField(s, 'signalFloor', 'Minimum signal strength', '40–95', '1')}
          ${numField(s, 'minEdgePct', 'Minimum expected profit (%)', 'Using the cautious shadow estimate. 0 = never expect a loss.')}
        </div>
      </div>
      <div class="card adm-only"><div class="head"><div><div class="lbl">Shadow-first gate</div><h3>Prove it before paying for it</h3></div><button class="btn sm" id="a-resetproof" type="button">Reset shadow record</button></div>
        <p class="cap" style="margin:0 0 12px">Every signal is traded virtually at Deriv's real payout. A setup only uses real money once its shadow record beats break-even with confidence, and it drops back to shadow automatically when its recent results slip.</p>
        <div class="grid g3">
          ${numField(s, 'proofMinTrades', 'Shadow trades needed', 'Before real money', '1')}
          ${numField(s, 'proofWindow', 'Rolling record length', 'Older results roll off', '1')}
          <div class="field"><label for="f-proofConfidence">Confidence</label><select class="input" id="f-proofConfidence" data-set="proofConfidence">${[85, 90, 95, 97.5, 99].map((v) => `<option value="${v}" ${s.proofConfidence === v ? 'selected' : ''}>${v}%</option>`).join('')}</select><span class="hint">Same on demo and real</span></div>
        </div>
      </div>
      <div class="card"><div class="head"><div><div class="lbl">Daily guard-rails · v2.10</div><h3>Limits across the whole day</h3></div></div>
        <p class="cap" style="margin:0 0 10px">Each session has its own target and stop. These limits add up every session of the day (Demo and Real counted separately), so a bad day can't turn into a wiped account. Today: <b class="mono" id="g-today"></b></p>
        <div class="grid g3">
          ${numField(s, 'dailyLossLimit', 'Daily loss limit ($)', '0 = off · caps each session\'s stop-loss too')}
        </div>
        ${toggle(s, 'strategyProof', 'Strategies must prove themselves first', 'On (recommended): a strategy signal uses real stake only after its own shadow record is proven, like every other setup.')}
      </div>
      <div class="card adm-only"><div class="head"><div><div class="lbl">Probation</div><h3>Opportunistic trades while proving</h3></div></div>
        <p class="cap" style="margin:0 0 10px">Minimum-stake trial trades on setups whose shadow record is currently profitable but not yet fully proven — how Nexus traded on its own before the AI picks. No bursts, no recovery.</p>
        ${toggle(s, 'probation', 'Trial trades on Demo', 'Off by default since v2.10 — unproven setups lose on average; they keep shadow-trading for free.')}
        ${toggle(s, 'probationOnReal', 'Trial trades on Real', 'Off by default — real money on setups that have not proven an edge yet.')}
        <div class="grid g3" style="margin-top:12px">
          ${numField(s, 'probationMinTrades', 'Shadow trades first', '', '1')}
          ${numField(s, 'probationBudget', 'Loss budget per session ($)', 'Then proven setups only')}
          ${numField(s, 'probationStrikes', 'Losses in a row to bar a setup', '', '1')}
          ${numField(s, 'probationPerHour', 'Most trial trades per hour', '', '1')}
        </div>

      </div>
      <div class="card adm-only"><div class="head"><div><div class="lbl">After a loss</div><h3>Rotation</h3></div></div>
        ${toggle(s, 'rotateAfterLoss', 'Rotate after a loss', 'Stop the losing setup and look for a fresh entry elsewhere.')}
        <div class="grid g2" style="margin-top:12px">
          <div class="field"><label for="f-rotateMode">Switch to a different</label><select class="input" id="f-rotateMode" data-set="rotateMode"><option value="both" ${s.rotateMode === 'both' ? 'selected' : ''}>Market and trade type</option><option value="market" ${s.rotateMode === 'market' ? 'selected' : ''}>Market only</option><option value="type" ${s.rotateMode === 'type' ? 'selected' : ''}>Trade type only</option></select></div>
          ${numField(s, 'cooldownSec', 'Cool-down (seconds)', 'How long the losing market/type is skipped', '1')}
        </div>
      </div>
      <div class="card adm-only"><div class="head"><div><div class="lbl">Trade types</div><h3>What Nexus scans</h3></div></div>
        <div class="grid g2">${fam}</div>
        <div class="lbl" style="margin:12px 0 6px">Rise / Fall durations</div><div class="row">${durs}</div>
        <div class="lbl" style="margin:12px 0 6px">Digit contract lengths (Even/Odd, Over/Under, Matches/Differs)</div><div class="row">${[1, 2, 3, 5].map((d) => `<label class="check ${s.digitDurations.includes(d) ? 'on' : ''}" style="padding:8px 10px"><input type="checkbox" data-ddur="${d}" ${s.digitDurations.includes(d) ? 'checked' : ''}>${d} tick${d > 1 ? 's' : ''}</label>`).join('')}</div>
        <div class="lbl" style="margin:14px 0 6px">Extra markets</div>
        ${toggle(s, 'mktJump', 'Jump indices', 'Deriv\'s Jump 10–100 indices — random markets with occasional large jumps.')}
        ${toggle(s, 'mktStep', 'Step indices', 'Deriv\'s Step indices — random markets that move in fixed-size steps.')}
        <p class="cap" style="margin:8px 0 0">Add one thing at a time and give it a few days: every extra setup makes the proof test stricter for all of them (it corrects for how many are tested), and each market adds work on this device. Performance → By market / By trade type shows whether an addition earns its place.</p>
        <div class="lbl" style="margin:14px 0 6px">Accumulators · growth rates tested</div>
        <div class="row">${[1, 2, 3, 4, 5].map((g) => `<label class="check ${s.accuGrowths.includes(g) ? 'on' : ''}" style="padding:8px 10px"><input type="checkbox" data-accug="${g}" ${s.accuGrowths.includes(g) ? 'checked' : ''}>${g}%</label>`).join('')}</div>
        <div class="grid g2" style="margin-top:10px">
          <div class="field"><label for="f-accuTps">Take-profit levels (% of stake)</label><input class="input money" id="f-accuTps" data-list="accuTps" value="${esc(s.accuTps.join(', '))}"><span class="hint">Comma-separated, e.g. 10, 20, 50. Smaller = more wins, smaller wins.</span></div>
          ${numField(s, 'accuStake', 'Accumulator stake ($)', 'Deriv may require more than $0.35 for accumulators')}
        </div>
        <p class="cap" style="margin-top:8px">Accumulators are shadow-tested like everything else: a combination trades real money only after it proves itself. The minimum-payout filter doesn't apply to them — small take-profits are the point.</p>
      </div>
    </div>
    <div class="stack">
      <div class="card"><div class="head"><div><div class="lbl">${icon('zap')}AI &amp; Turbo AI</div><h3>How the AI works with Nexus</h3></div></div>
        <p class="cap" style="margin:0 0 12px">Brains available: <b>Jev</b> ${c.turboCfg.jev ? '<span class="chip ok">connected</span>' : '<span class="chip">no key</span>'} · <b>Groq</b> ${c.turboCfg.groq ? '<span class="chip ok">connected</span>' : '<span class="chip">no key</span>'} · <b>Gemini AI</b> ${c.turboCfg.gemini ? '<span class="chip ok">connected</span>' : '<span class="chip">no key</span>'}. <b>Reviewer</b>: Nexus qualifies the setup, then each AI reviews it independently; one approval lets Nexus place it. <b>Turbo</b>: each AI has its own lane and can place a qualified pick without waiting for the others.</p>
        <div class="grid g2">
          <div class="field"><label for="f-turboEngine">AI lanes</label><select class="input" id="f-turboEngine" data-set="turboEngine"><option value="both" ${['both','trio'].includes(s.turboEngine) ? 'selected' : ''}>All connected AIs · independent</option><option value="split" ${s.turboEngine === 'split' ? 'selected' : ''}>Parallel AIs</option><option value="jev" ${s.turboEngine === 'jev' ? 'selected' : ''}>Jev only (fastest)</option><option value="groq" ${s.turboEngine === 'groq' ? 'selected' : ''}>Groq only</option><option value="gemini" ${s.turboEngine === 'gemini' ? 'selected' : ''} ${!c.turboCfg.gemini ? 'disabled' : ''}>Gemini AI only</option></select><span class="hint">Every connected AI works on its own clock. An AI pick trades after Nexus's enabled-type, evidence, payout and risk checks; it does not wait for another AI.</span></div>
          ${c.turboCfg.jevSource === 'builtin' || c.turboCfg.jevSource === 'server' ? `<div class="field adm-only" style="grid-column:1/-1"><label>Jev key</label><div class="keyok">${c.turboCfg.jevSource === 'server' ? 'Set on the server — nothing to do here.' : 'Built into Nexus (via OpenRouter).'}</div><details class="own" ${c.engine.brainHealth?.jev && !c.engine.brainHealth.jev.ok ? 'open' : ''}><summary>Use your own Jev key — OpenRouter recommended</summary><p class="hint" style="margin:8px 0">Create a key at <b>openrouter.ai</b> → Keys (sk-or-…) and paste it here. Top up with USDC from any exchange if needed — Jev costs about $0.04 per million tokens. TypeSafe console keys and Vercel AI Gateway keys (vck_…) also work.</p><div style="display:flex;gap:8px"><input class="input" id="a-jevkey" type="password" autocomplete="new-password" placeholder="Paste an OpenRouter, TypeSafe or AI Gateway key"><button class="btn sm" id="a-jevsave" type="button">Save</button></div></details></div>` : `<div class="field adm-only" style="grid-column:1/-1"><label for="a-jevkey">Jev key (OpenRouter, TypeSafe or Vercel AI Gateway)</label><div style="display:flex;gap:8px"><input class="input" id="a-jevkey" type="password" autocomplete="new-password" placeholder="${c.turboCfg.jev ? 'Linked on this device — paste a new key to replace it' : 'Paste your AI Gateway key'}"><button class="btn sm" id="a-jevsave" type="button">Save</button></div><span class="hint">Stored encrypted in this browser only. OpenRouter: openrouter.ai → Keys.</span></div>`}
          ${!isAdmin() ? '' : numField(s, 'groqDailyTokens', 'Groq daily token budget', 'Nexus spaces Groq calls to stay under this (free tier ≈ 200,000/day per model; Nexus switches model when one runs dry)', '1000')}
        </div>
        <p class="cap" style="margin:12px 0 0">Burst trading is experimental — switch it on in <a href="#settings">Settings → Experiments</a>.</p>
      </div>
      <div class="card adm-only"><div class="head"><div><div class="lbl">Recovery</div><h3>Martingale settings</h3></div></div>
        ${toggle(s, 'recoveryEnabled', 'Recovery martingale', 'Raise the next stake after a loss to win back losses. Off by default for clean measurement.')}
        <div class="grid g3" style="margin-top:12px">
          <div class="field"><label for="f-recoveryMode">Mode</label><select class="input" id="f-recoveryMode" data-set="recoveryMode"><option value="smart" ${s.recoveryMode === 'smart' ? 'selected' : ''}>Payout-aware</option><option value="multiplier" ${s.recoveryMode === 'multiplier' ? 'selected' : ''}>Fixed multiplier</option></select></div>
          ${numField(s, 'recoveryMultiplier', 'Multiplier', 'Fixed mode only')}
          ${numField(s, 'recoveryMaxSteps', 'Max steps', 'Then back to base', '1')}
        </div>
        <div class="lbl" style="margin:14px 0 6px">Worst-case ladder</div><div id="a-ladder"></div>
      </div>
      <div class="card adm-only"><div class="head"><div><div class="lbl">Strategies</div><h3>How Nexus finds trades</h3></div></div>
        ${toggle(s, 'strategiesOn', 'Trade strategy signals', 'Each strategy picks its setup on older ticks and must be confirmed on newer ticks it never saw. Every signal is shadow-traded first; a strategy setup uses your stake only once its own shadow record is proven (v2.10), and a losing one is benched automatically.')}
        <div class="stack" style="margin-top:10px;gap:6px">${(() => { const bd = c.scanner.strategyBoard(); return STRATEGIES.map((st) => { const r = bd.by.get(st.id), l = bd.live[st.id] || {}; const on = s.strategies[st.id] !== false; return `<label class="check ${on ? 'on' : ''}" style="align-items:flex-start"><input type="checkbox" data-strat="${st.id}" ${on ? 'checked' : ''}><div style="flex:1"><b>${esc(st.name)}</b><span>${esc(st.desc)}</span><span class="dim" style="display:block;margin-top:4px">${r && r.n ? `Backtest + shadow: ${r.n.toLocaleString()} signals (${r.live} live) · ${Math.round((100 * r.wins) / r.n)}% won · ${r.net >= 0 ? '+' : ''}${((r.net / r.n) * 100).toFixed(1)}¢ per $1` : 'No results yet — backtested at the next history replay'}${l.signal ? ` · <b class="up">${l.signal} signal${l.signal > 1 ? 's' : ''} now</b>` : ''}${l.benched ? ` · ${l.benched} benched` : ''}</span></div></label>`; }).join(''); })()}</div>
        <div class="grid g2" style="margin-top:10px">${numField(s, 'strategyEdgePct', 'Minimum edge (%)', 'Cautious win rate × payout must beat break-even by this much. 0.5 = v1.1.2.')}</div>
      </div>
      <div class="card adm-only"><div class="head"><div><div class="lbl">Stake probe</div><h3>Where Deriv's cut is smallest</h3></div><button class="btn sm" id="a-probe" type="button">Run stake probe</button></div><div id="a-probe-out"></div></div>
      <div class="card adm-only"><div class="head"><div><div class="lbl">Live execution funnel</div><h3>What the engine is doing</h3></div></div><div id="a-funnel"></div></div>
    </div>
  </div>`;
  el.oninput = null;
  el.onchange = (e) => {
    const t = e.target;
    if (t.dataset.set) c.settings.update({ [t.dataset.set]: t.type === 'number' ? Number(t.value) : t.value });
    else if (t.dataset.bool) c.settings.update({ [t.dataset.bool]: t.checked });
    else if (t.dataset.fam) c.settings.update({ families: { [t.dataset.fam]: t.checked } });
    else if (t.dataset.list) c.settings.update({ [t.dataset.list]: t.value.split(/[,\s]+/).filter(Boolean).map(Number) });
    else if (t.dataset.accug) {
      const cur = new Set(c.settings.get().accuGrowths); t.checked ? cur.add(Number(t.dataset.accug)) : cur.delete(Number(t.dataset.accug));
      if (!cur.size) { t.checked = true; return c.toast('Keep at least one growth rate', 'warn'); }
      c.settings.update({ accuGrowths: [...cur] });
    } else if (t.dataset.strat) {
      c.settings.update({ strategies: { [t.dataset.strat]: t.checked } });
    } else if (t.dataset.ddur) {
      const cur = new Set(c.settings.get().digitDurations); t.checked ? cur.add(Number(t.dataset.ddur)) : cur.delete(Number(t.dataset.ddur));
      if (!cur.size) { t.checked = true; return c.toast('Keep at least one digit length', 'warn'); }
      c.settings.update({ digitDurations: [...cur] });
    } else if (t.dataset.dur) {
      const cur = new Set(c.settings.get().riseFallDurations); t.checked ? cur.add(Number(t.dataset.dur)) : cur.delete(Number(t.dataset.dur));
      if (!cur.size) { t.checked = true; return c.toast('Keep at least one duration', 'warn'); }
      c.settings.update({ riseFallDurations: [...cur] });
    } else return;
    c.log.info('risk', 'Settings changed', { field: t.dataset.set || t.dataset.bool || t.dataset.fam || t.dataset.strat || t.dataset.ddur || t.dataset.dur || t.dataset.list || t.dataset.accug, value: t.type === 'checkbox' ? t.checked : t.value });
    renderAutomation(el, c); // re-render so clamped values show
    c.dirty();
  };
  el.onclick = (e) => { const b = e.target.closest('[data-apply-stake]'); if (!b) return; c.settings.update({ stake: Number(b.dataset.applyStake) }); c.log.info('risk', `Stake set to $${b.dataset.applyStake} from the stake probe`); renderAutomation(el, c); c.dirty(); };
  const jevSave = el.querySelector('#a-jevsave'); if (jevSave) jevSave.onclick = async () => {
    const k = el.querySelector('#a-jevkey').value.trim(); if (!k) return c.toast('Paste your AI Gateway key', 'warn');
    try {
      const r = await fetch('/api/crypto/link', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json', 'X-Nexus': '1' }, body: JSON.stringify({ jevKey: k }) });
      const j = await r.json().catch(() => ({})); if (!r.ok) throw new Error(j.error || `HTTP ${r.status}`);
      c.turboCfg = await turboStatus(); c.toast('Jev linked ✓', 'win'); c.log.info('turbo', 'Jev key linked on this device'); renderAutomation(el, c); c.dirty();
    } catch (e) { c.toast(`Couldn't save the key: ${e.message}`, 'loss'); }
  };
  el.querySelector('#a-probe').onclick = () => { c.scanner.runStakeProbe(); c.toast('Stake probe running — about 20 seconds'); };
  { const t = el.querySelector('#g-today'); if (t) { let d = null; try { d = JSON.parse(localStorage.getItem(`nexus.daily.${c.conn.type}`) || 'null'); } catch { /* */ } const k = new Date(); const day = `${k.getFullYear()}-${String(k.getMonth() + 1).padStart(2, '0')}-${String(k.getDate()).padStart(2, '0')}`; const ok = d && d.day === day; t.textContent = `${c.conn.type || 'demo'} · net ${ok ? (d.net >= 0 ? '+' : '−') + '$' + Math.abs(d.net).toFixed(2) : '$0.00'} · ${ok ? d.sessions : 0} session(s)`; } }
  el.querySelector('#a-resetproof').onclick = async () => { if (await c.confirmModal({ title: 'Reset the shadow record?', body: 'All setups go back to proving from zero. Use this after big settings changes.', confirm: 'Reset', danger: true })) { c.scanner.resetProof(); c.dirty(); } };
  el.querySelector('#a-reset').onclick = async () => { if (await c.confirmModal({ title: 'Reset trading settings?', body: 'Stake $0.35, target $10, stop $5, 4 slots and all other defaults.', confirm: 'Reset' })) { c.settings.reset(); renderAutomation(el, c); c.dirty(); } };
}

// ---------------------------------------------------------------- performance
let perfAcct = 'demo';
const performance_ = {
  nav: 'Performance', eyebrow: 'Results & evidence', title: 'Performance', sub: 'Your contracts, realised edge and whether the score predicts wins',
  mount(el, c) {
    el.innerHTML = `<div class="row pf-bar"><div class="seg" style="grid-template-columns:repeat(3,1fr);min-width:300px" id="p-acct"></div><span style="flex:1"></span>
      <button class="btn sm" data-results-refresh type="button">Refresh broker results</button>
      <button class="btn" data-exp="current" type="button">${icon('ext')}Download CSV</button><button class="btn sm" data-exp="all" type="button">CSV (all accounts)</button><button class="btn sm" data-exp="shadow" type="button">Shadow report CSV</button></div>
      <p class="cap" id="p-sync" style="margin:0 0 10px"></p>
      <div class="grid g4" id="p-sum"></div>
      <div class="card adm-only" style="margin-top:12px"><div class="head"><div><div class="lbl">${icon('zap')}Modes</div><h3>Results by mode</h3><p class="cap" style="margin:4px 0 0">Engine only vs Reviewer vs Turbo on settled trades, with the AI calls each used. The fair test: does a mode earn more per $1 staked after its AI cost?</p></div></div><div class="table-wrap" id="p-modes"></div></div>
      <div class="card pf-ledger" style="margin-top:12px"><div class="head"><div><div class="lbl">${icon('layers')}Persistent ledger</div><h3>Contracts placed</h3><p class="cap keep" style="margin:4px 0 0">Newest first · scroll inside the list · saved on this device. The CSV is the file to share for review.</p></div><span class="chip" id="p-count"></span></div><div class="table-wrap scrollbox tall" id="p-ledger"></div></div>
      <div class="grid g2 pf-pair" style="margin-top:12px;align-items:start">
        <div class="card adm-only"><div class="head"><div><div class="lbl">${icon('zap')}Nexus vs Turbo AI</div><h3>Who chose better trades?</h3><p class="cap" style="margin:4px 0 0">Head-to-head on settled trades. “AI would have skipped” = Nexus trades the AI voted against.</p></div></div><div class="scrollbox" id="p-origin"></div></div>
        <div class="card adm-only"><div class="head"><div><div class="lbl">${icon('target')}Evidence lab</div><h3>Does signal strength predict wins?</h3><p class="cap" style="margin:4px 0 0">Settled real trades by signal band, against the break-even each payout required.</p></div></div><div class="scrollbox" id="p-cal"></div></div>
      </div>
      <div class="card adm-only" style="margin-top:12px"><div class="head"><div><div class="lbl">${icon('shield')}Shadow proof board</div><h3>Shadow evidence by setup</h3><p class="cap" style="margin:4px 0 0">Virtual results, not actual trade profits. Compare historical and live observations.</p></div></div><div class="scrollbox" id="p-shadow"></div></div>
      <div class="grid g3" style="margin-top:12px;align-items:start"><div class="card"><div class="lbl">By trade type</div><div class="scrollbox short" id="p-fam"></div></div><div class="card"><div class="lbl">By market</div><div class="scrollbox short" id="p-mkt"></div></div><div class="card"><div class="lbl">By role</div><div class="scrollbox short" id="p-role"></div></div></div>
      <div class="card adm-only" style="margin-top:12px"><div class="lbl">By strategy</div><div class="scrollbox short" id="p-strat"></div></div>`;
    el.addEventListener('click', async (e) => {
      if (e.target.closest('[data-results-refresh]')) {
        const btn = e.target.closest('[data-results-refresh]');
        btn.disabled = true;
        c.engine.refreshResults().then((r) => c.toast(r.error ? `Broker lookup: ${r.error}` : `Checked ${r.pending} contract(s); ${r.matched} result(s) recovered`, r.error ? 'error' : 'win'))
          .catch((err) => c.toast(err.message, 'error')).finally(() => { btn.disabled = false; c.dirty(); });
        return;
      }
      const a = e.target.closest('[data-pacct]'); if (a) { perfAcct = a.dataset.pacct; c.dirty(); }
      const x = e.target.closest('[data-exp]');
      if (x?.dataset.exp === 'shadow') { exportShadow(c); return; }
      if (x) {
        const scope=binaryScope(c), accountType=x.dataset.exp === 'all'||perfAcct==='all'?undefined:perfAcct;
        const cached=()=>scope===binaryScope(c)?c.ledger.forAccount(accountType):[];
        const snap=await latestForExport(async()=>{await c.ledger.load(true);return cached()},cached);
        if(scope!==binaryScope(c))return c.toast('Account changed. Retry the export.','warn');
        if(!snap.fresh&&!snap.rows.length)return c.toast('Sync unavailable; no saved trades to export','warn');
        const n=c.ledger.exportCSV({rows:snap.rows,accountType,cached:!snap.fresh});
        c.toast(snap.fresh?`Exported ${n} trades`:`Exported ${n} saved trades; sync pending`,snap.fresh?'win':'warn');
      }
    });
  },
  update(c, paint) {
    paint('p-acct', ['demo', 'real', 'all'].map((k) => `<button type="button" data-pacct="${k}" class="${perfAcct === k ? 'on' : ''} ${k === 'real' ? 'realbtn' : ''}"><b>${k.toUpperCase()}</b></button>`).join(''));
    const trades = c.ledger.forAccount(perfAcct === 'all' ? null : perfAcct);
    const s = summarize(trades);
    const sync = c.engine.resultSync;
    const currentScope=shared.scope||shared.viewScope, last=shared.lastTradeSync;
    const cachedStatus=last?.scope===currentScope&&last?.at? ` · Last successful ledger sync: ${new Date(last.at).toLocaleString()} (${last.count} server rows)`:' · No confirmed ledger sync on this account yet';
    paint('p-sync', (!c.conn.connected ? 'Connect the matching Deriv account to refresh results.' : sync.error
      ? `Broker result lookup failed: ${esc(sync.error)}. Retry above or download the debug report.`
      : sync.at ? `Broker checked ${new Date(sync.at).toLocaleString('en-GB', { hour12: false })} · ${sync.matched} result(s) recovered from ${sync.pending} pending. ${sync.timestampRepaired??0} timestamp(s) corrected; ${sync.timestampPending??0} awaiting verification.`
      : 'Broker results sync after connection; use Refresh broker results for older open rows.') + esc(cachedStatus));
    paint('p-sum', [
      ['Net P/L', `<span class="${plCls(s.net)}">${money(s.net, { sign: true })}</span>`, `${s.count} settled · ${s.open} open${s.open ? ' · checking broker results' : ''}`],
      ['Win rate', s.count ? pct(s.winRate) : '—', s.count ? `95% range ${pct(s.ciLo, 0)}–${pct(s.ciHi, 0)}` : 'no settled trades'],
      ['vs break-even', s.count ? `${((s.winRate - s.breakeven) * 100).toFixed(1)} pts` : '—', s.count ? `needed ${pct(s.breakeven)} to break even` : ''],
      ['Profit factor', Number.isFinite(s.profitFactor) ? s.profitFactor.toFixed(2) : '—', `max drawdown ${money(s.maxDrawdown)}`],
    ].map(([k, v, h]) => `<div class="card tight"><div class="lbl">${k}</div><div class="med">${v}</div><div class="cap keep">${h}</div></div>`).join(''));
    const settled = trades.filter((t) => t.status !== 'open');
    paint('p-modes', modesTable(settled, perfAcct));
    paint('p-cal', calTable(calibration(settled.map((t) => ({ quality: Number(t.quality), pHat: t.est_win_pct / 100, breakeven: t.breakeven_pct / 100, won: t.profit > 0 })))));
    try { paint('p-shadow', proofBoard(c)); } catch (e) { paint('p-shadow', '<div class="empty">Evidence temporarily unavailable; saved contracts still appear above.</div>'); console.warn('Performance evidence:', e); }
    const grp = (list) => list.length ? `<table><thead><tr><th></th><th class="num">N</th><th class="num">Win</th><th class="num">Net</th></tr></thead><tbody>${list.slice(0, 10).map((g) => `<tr><td>${esc(g.key)}</td><td class="num">${g.count}</td><td class="num">${pct(g.winRate, 0)}</td><td class="num ${plCls(g.net)}">${money(g.net, { sign: true })}</td></tr>`).join('')}</tbody></table>` : '<div class="empty">No settled trades</div>';
    paint('p-fam', grp(groupBy(settled, (t) => t.family_label || t.family)));
    paint('p-mkt', grp(groupBy(settled, (t) => t.symbol)));
    paint('p-role', grp(groupBy(settled, (t) => roleLabel(t.role || t.source))));
    paint('p-strat', grp(groupBy(settled.filter((t) => t.strategy), (t) => t.strategy)));
    const og = Object.keys(ORIGIN).filter((k) => k === 'nexus' || settled.some((t) => (t.origin || 'nexus') === k)).map((k) => { const g = settled.filter((t) => (t.origin || 'nexus') === k); const net = g.reduce((a, t) => a + t.profit, 0); return { k, n: g.length, win: g.length ? g.filter((t) => t.profit > 0).length / g.length : null, net, per: g.length ? net / g.reduce((a, t) => a + t.stake, 0) : null }; });
    const vet = settled.filter((t) => t.ai_verdict === 'SKIP'); const vnet = vet.reduce((a, t) => a + t.profit, 0);
    paint('p-origin', `<table><thead><tr><th>Origin</th><th class="num">Trades</th><th class="num">Win rate</th><th class="num">Net</th><th class="num">Return per $1</th></tr></thead><tbody>${og.map((o) => `<tr><td>${originBadge(o.k)}</td><td class="num">${o.n}</td><td class="num">${o.win == null ? '—' : pct(o.win, 0)}</td><td class="num ${plCls(o.net)}">${money(o.net, { sign: true })}</td><td class="num">${o.per == null ? '—' : (o.per * 100).toFixed(1) + '¢'}</td></tr>`).join('')}<tr><td><span class="aiv SKIP">AI would have skipped</span></td><td class="num">${vet.length}</td><td class="num">${vet.length ? pct(vet.filter((t) => t.profit > 0).length / vet.length, 0) : '—'}</td><td class="num ${plCls(vnet)}">${money(vnet, { sign: true })}</td><td class="num">—</td></tr></tbody></table>`);
    document.getElementById('p-count').textContent = `${trades.length} tracked`;
    const rows = trades.slice(-150).reverse();
    paint('p-ledger', rows.length ? `<table><thead><tr><th>Placed</th><th>Origin</th><th>Market</th><th>Trade</th><th class="adm-only">Role</th><th class="num">Stake</th><th class="num adm-only">Quality</th><th>Status</th><th class="num">P/L</th></tr></thead><tbody>${rows.map((t) => `<tr><td class="mono">${new Date(t.placed_at).toLocaleString('en-GB', { hour12: false })}</td><td>${originBadge(t.origin)}${t.ai_verdict === 'SKIP' ? ' <span class="aiv SKIP" title="AI voted against this trade">AI SKIP</span>' : ''}</td><td class="symc">${symIcon(t.symbol)}${esc(t.symbol)}</td><td><span class="typechip">${typeIcon(t)}${esc(t.label || t.contract_type)}</span></td><td class="dim adm-only">${esc(roleLabel(t.role || t.source))}</td><td class="num">${money(t.stake)}</td><td class="num adm-only">${t.quality}</td><td>${statusChip(t.status)}</td><td class="num ${plCls(t.profit)}">${t.status === 'open' ? '—' : money(t.profit, { sign: true })}</td></tr>`).join('')}</tbody></table>` : '<div class="empty">No contracts yet. Automatic and manual trades appear here as soon as they are placed.</div>');
  },
};

// Per-mode results. Trades from before modes were recorded are grouped by who placed them (marked "earlier").
const MODE_NAME = { engine: 'Engine only', review: 'Reviewer', turbo: 'Turbo' };
function modeOf(t) {
  if (t.ai_mode) return t.ai_mode === 'manual' ? null : t.ai_mode;
  return t.role === 'manual' ? null : t.role === 'turbo' ? 'turbo*' : String(t.origin || '').startsWith('nexus+') ? 'review*' : 'engine*';
}
function modesTable(settled, acct) {
  const since = Date.now() - 30 * 864e5;
  const rows = ['engine', 'review', 'turbo'].map((k) => {
    const g = settled.filter((t) => (modeOf(t) || '').replace('*', '') === k);
    const earlier = g.filter((t) => !t.ai_mode).length;
    const sm = summarize(g), staked = g.reduce((a, t) => a + (Number(t.stake) || 0), 0);
    const calls = k === 'engine' ? 0 : aiCalls.forMode(k, since);
    return { k, n: g.length, earlier, win: g.length ? sm.winRate : null, net: sm.net || 0, per: staked ? (sm.net || 0) / staked : null, dd: sm.maxDrawdown || 0, calls, turboPicks: k === 'turbo' ? g.filter((t) => t.role === 'turbo').length : null };
  });
  const v = vetoLog.summary(acct);
  const vetoRow = v.n ? `<tr class="sub"><td><span class="aiv SKIP">Reviewer vetoes</span></td><td class="num">${v.n}</td><td class="num">${pct(v.won / v.n, 0)} <span class="dim">would have won</span></td><td class="num ${plCls(v.wouldNet)}">${money(v.wouldNet, { sign: true })} <span class="dim">if taken</span></td><td colspan="3" class="dim">${v.wouldNet < 0 ? `Vetoes saved ${money(-v.wouldNet)}` : v.wouldNet > 0 ? `Vetoes cost ${money(v.wouldNet)} in missed profit` : 'Vetoes broke even'}</td></tr>` : '';
  return `<table><thead><tr><th>Mode</th><th class="num">Trades</th><th class="num">Win rate</th><th class="num">Net</th><th class="num">Return per $1</th><th class="num">Max drawdown</th><th class="num">AI calls · 30 d</th></tr></thead><tbody>${rows.map((r) => `<tr><td><b>${MODE_NAME[r.k]}</b>${r.earlier ? ` <span class="dim" title="Includes ${r.earlier} trade(s) from before modes were recorded, grouped by who placed them">· ${r.earlier} earlier</span>` : ''}${r.turboPicks != null && r.n ? ` <span class="dim">· ${r.turboPicks} AI picks</span>` : ''}</td><td class="num">${r.n}</td><td class="num">${r.win == null ? '—' : pct(r.win, 0)}</td><td class="num ${plCls(r.net)}">${r.n ? money(r.net, { sign: true }) : '—'}</td><td class="num">${r.per == null ? '—' : `${(r.per * 100).toFixed(1)}¢`}</td><td class="num">${r.n ? money(r.dd) : '—'}</td><td class="num">${r.k === 'engine' ? '0' : r.calls.toLocaleString()}</td></tr>`).join('')}${vetoRow}</tbody></table>`;
}

function exportShadow(c) {
  const type = c.scanner.proofBoard().map(r => evidenceRow(r, 'type'));
  const mkt = c.scanner.marketBoard(Infinity).map(r => evidenceRow(r, 'market'));
  download(`nexus-shadow_${stamp()}.csv`, toCSV([...type, ...mkt], SHADOW_COLUMNS));
  c.toast(`Exported ${type.length + mkt.length} browser shadow records`, 'win');
}

function calTable(rows) {
  return `<div class="table-wrap"><table><thead><tr><th>Quality</th><th class="num">N</th><th class="num">Observed win</th><th class="num">Predicted</th><th class="num">Break-even</th><th>Verdict</th></tr></thead><tbody>${rows.map((r) => {
    const verdict = r.n < 30 ? '<span class="dim">too few</span>' : r.ciLo > r.breakeven ? '<span class="up">beats break-even</span>' : r.ciHi < r.breakeven ? '<span class="down">below break-even</span>' : '<span class="muted">not proven</span>';
    return `<tr><td>${r.key}</td><td class="num">${r.n}</td><td class="num">${r.n ? pct(r.observed) : '—'}</td><td class="num">${r.n ? pct(r.predicted) : '—'}</td><td class="num">${r.n ? pct(r.breakeven) : '—'}</td><td>${verdict}</td></tr>`;
  }).join('')}</tbody></table></div>`;
}

// ---------------------------------------------------------------- calendar
let calMonth = null;
const calendar = {
  nav: 'Calendar', eyebrow: 'Session memory', title: 'Trade calendar', sub: 'Daily results for Demo and Real, from this device’s ledger',
  mount(el, c) {
    const d = new Date(); calMonth = calMonth || { y: d.getFullYear(), m: d.getMonth() };
    el.innerHTML = '<div class="card"><div class="spread" style="margin-bottom:12px"><button class="btn sm" data-cal="-1" type="button">‹ Prev</button><h3 id="cal-title"></h3><button class="btn sm" data-cal="1" type="button">Next ›</button></div><div class="cal" id="cal"></div><div class="spread" style="margin-top:12px"><span class="cap"><span class="dot on"></span> Demo &nbsp; <span class="dot off"></span> Real</span><span class="cap keep" id="cal-tot"></span></div></div>';
    el.addEventListener('click', (e) => { const cell=e.target.closest('[data-trading-day]');if(cell)return dayReport(c,cell.dataset.tradingDay,true);const b = e.target.closest('[data-cal]'); if (!b) return; calMonth.m += Number(b.dataset.cal); if (calMonth.m < 0) { calMonth.m = 11; calMonth.y--; } if (calMonth.m > 11) { calMonth.m = 0; calMonth.y++; } c.dirty(); });
  },
  update(c, paint) {
    const { y, m } = calMonth;
    document.getElementById('cal-title').textContent = new Date(y, m, 1).toLocaleDateString('en-GB', { month: 'long', year: 'numeric' });
    const days = dailyPL(c.ledger.trades);
    const first = new Date(y, m, 1).getDay(), n = new Date(y, m + 1, 0).getDate();
    const today = new Date(); let tot = { demo: 0, real: 0 };
    let html = ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'].map((d) => `<div class="dow">${d}</div>`).join('') + '<div></div>'.repeat(first);
    for (let d = 1; d <= n; d++) {
      const k = `${y}-${String(m + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
      const r = days.get(k);
      if (r) { tot.demo += r.demo; tot.real += r.real; }
      const isToday = today.getFullYear() === y && today.getMonth() === m && today.getDate() === d;
      html += `<button type="button" data-trading-day="${k}" style="color:inherit;cursor:pointer" class="day ${isToday ? 'today' : ''}"><span class="dn">${d}</span>${r?.demoN ? `<span class="pl ${plCls(r.demo)}"><span class="dot on"></span> ${money(r.demo, { sign: true })}</span><span class="n">${r.demoN} demo</span>` : ''}${r?.realN ? `<span class="pl ${plCls(r.real)}"><span class="dot off"></span> ${money(r.real, { sign: true })}</span><span class="n">${r.realN} real</span>` : ''}</button>`;
    }
    paint('cal', html);
    document.getElementById('cal-tot').textContent = `Month: demo ${money(tot.demo, { sign: true })} · real ${money(tot.real, { sign: true })}`;
  },
};

// ---------------------------------------------------------------- settings
const settingsPage = {
  nav: 'Settings', eyebrow: 'Control center', title: 'Settings & integrations', sub: 'Preferences, this device, and your Deriv connection',
  mount(el, c) { renderSettings(el, c); },
  update(c, paint) {
    paint('st-conn', `<dl class="kv"><dt>Signed in</dt><dd>${c.conn.accounts.length ? `yes (${c.conn.kind === 'pat' ? 'API token' : c.conn.kind === 'oauth' ? 'Deriv sign-in' : esc(c.conn.kind)})` : 'no'}</dd><dt>Saved login</dt><dd>${c.conn.remember ? 'yes, 30 days' : 'this browser session only'}</dd><dt>Account</dt><dd>${esc(maskId(c.conn.account?.account_id))} · ${esc(c.conn.type)}</dd><dt>Redirect URL</dt><dd>${esc(c.auth.redirectUri())}</dd><dt>App ID</dt><dd>${esc(c.APP_ID)}</dd></dl>`);
  },
};
function renderSettings(el, c) {
  const s = c.engine.s;
  el.innerHTML = `<div class="grid g2" style="align-items:start"><div class="stack">
    <div class="card"><div class="head"><div><div class="lbl">Interface</div><h3>Preferences</h3></div></div><div class="stack">
      <div class="field"><label for="f-displayName">Display name</label><input class="input" id="f-displayName" data-set="displayName" value="${esc(s.displayName)}" placeholder="Prompt Trader"></div>
      <div class="field"><label for="f-deviceLabel">This device's name</label><input class="input" id="f-deviceLabel" data-set="deviceLabel" value="${esc(s.deviceLabel)}" placeholder="e.g. Laptop, Phone"><span class="hint">Written into every CSV row so we can tell laptop and phone sessions apart.</span></div>
      ${toggle(s, 'sounds', 'Trading sounds', 'Buy, win, loss and target alerts.')}
      ${toggle(s, 'tradePopups', 'Win / loss pop-ups', 'A card with the trade\'s details when each contract settles.')}
      ${toggle(s, 'hideBalances', 'Privacy', 'Hide account balances on screen.')}
      ${toggle(s, 'keepAwake', 'Keep screen awake', c.keep.wakeSupported ? 'Stops phones and laptops from sleeping while Nexus is open. Best with a charger.' : 'Not supported in this browser.')}
    </div></div>
    <div class="card"><div class="head"><div><div class="lbl">Reviewer mode</div><h3>Trade types Nexus sends to the AI</h3></div></div>
      ${toggle(s, 'reviewLowCut', 'Only the types with the smallest house cut', 'In Reviewer mode Nexus trades only Rise/Fall, Even/Odd, Over 3 / Over 4 and Under 6 / Under 5 (the same odds). These lose the least to Deriv\'s cut (about 5–13¢ per $1 in the shadow record). Matches/Differs — the worst, about 30¢ per $1 — accumulators and the Over/Under long shots are left out. Engine only, Turbo and manual trades are not affected.')}
    </div>
    <div class="card"><div class="head"><div><div class="lbl">${icon('zap')}Experiments</div><h3>Burst trading</h3></div><span class="chip">Off by default</span></div>
      <p class="cap keep">Bursts can repeat an entry while its signal remains active. Choose automatic entries in <a href="#automation">Automation &amp; Risk</a>.</p>
      <div class="stack">
        ${toggle(s, 'burstOn', 'Burst trading', 'After an entry, Nexus keeps firing on the same setup on the next ticks while it stays live — a proven setup while it is READY, a strategy signal while it is still signalling, an AI pick while its setup still signals. Trial (probation) trades and accumulators never burst.')}
        <div class="grid g2">${numField(s, 'burstMax', 'Burst trades per window', 'Extra trades after the entry (0–5)', '1')}</div>
      </div>
    </div>
    <div class="card"><div class="head"><div><div class="lbl">Background running</div><h3>Keep Nexus trading</h3></div></div>
      <p class="cap keep">Nexus trades only while this page is open. On a computer, open the floating cockpit so it stays visible on top of other apps. On a phone, keep Nexus on screen with “Keep screen awake” on — phones pause web pages in the background.</p>
      <div class="row" style="margin-top:10px">${c.cockpit.supported ? '<button class="btn" data-act="cockpit" type="button">Open floating cockpit</button>' : '<span class="chip">Floating cockpit not available in this browser</span>'}<button class="btn" id="st-notif" type="button">Enable stop alerts</button></div>
    </div></div>
    <div class="stack">
    <div class="card"><div class="head"><div><div class="lbl">Deriv</div><h3>Connection</h3></div></div><div id="st-conn"></div></div>
    <div class="card"><div class="head"><div><div class="lbl">Data on this device</div><h3>Ledger &amp; logs</h3></div></div>
      <p class="cap keep">Trades are stored in this browser. Download the CSV before clearing. Open contracts are never deleted.</p>
      <div class="row" style="margin-top:10px"><button class="btn sm" data-clear="demo" type="button">Clear demo history</button><button class="btn sm" data-clear="real" type="button">Clear real history</button><button class="btn sm danger" data-clear="all" type="button">Clear all</button></div>
    </div></div></div>`;
  el.onchange = (e) => { const t = e.target; if (t.dataset.set) c.settings.update({ [t.dataset.set]: t.value }); if (t.dataset.bool) c.settings.update({ [t.dataset.bool]: t.checked }); c.dirty(); };
  el.onclick = async (e) => {
    const b = e.target.closest('[data-clear]');
    if (b) { const k = b.dataset.clear; if (await c.confirmModal({ title: `Clear ${k} trade history?`, body: 'This removes settled trades from this device. Download the CSV first if you want to keep them.', confirm: 'Clear', danger: true })) { await c.ledger.clear(k === 'all' ? null : k); c.toast('History cleared'); } }
    if (e.target.id === 'st-notif') { if (!('Notification' in window)) return c.toast('Notifications are not supported here', 'warn'); const p = await Notification.requestPermission(); c.toast(p === 'granted' ? 'Stop alerts enabled' : 'Notifications blocked in browser settings', p === 'granted' ? 'win' : 'warn'); }
  };
}

// ---------------------------------------------------------------- activity
let logLevel = 'all';
const activity = {
  nav: 'Activity Log', eyebrow: 'Diagnostics', title: 'Activity log', sub: 'Everything Nexus did, plus health checks for debugging',
  mount(el, c) {
    el.innerHTML = `<div class="card" style="margin-bottom:12px"><div class="head"><div><div class="lbl">Debug report</div><h3>Share this when something looks wrong</h3><p class="cap" style="margin:4px 0 0">One JSON file with connection health, scanner state, engine decisions, settings, errors and the last 600 events. Tokens are never included.</p></div><button class="btn primary" id="dbg" type="button">Download debug report</button></div><div class="grid g3" id="a-health"></div></div>
      <div class="card"><div class="head"><div><div class="lbl">Live</div><h3>Nexus activity stream</h3></div><div class="row"><select class="input" id="lv" style="width:auto"><option value="all">All</option><option value="trade">Trades</option><option value="warn">Warnings + errors</option><option value="error">Errors</option><option value="debug">Debug</option></select><button class="btn sm" id="clr" type="button">Clear</button></div></div><div class="table-wrap log" id="a-log"></div></div>`;
    el.querySelector('#dbg').onclick = () => c.downloadDebug();
    const lv = el.querySelector('#lv'); lv.value = logLevel; lv.onchange = () => { logLevel = lv.value; c.dirty(); };
    el.querySelector('#clr').onclick = () => { c.log.clear(); c.dirty(); };
  },
  update(c, paint) {
    const m = c.market.health(), ws = c.conn.socket?.stats(), sum = c.scanner.summary();
    const box = (t, rows) => `<div class="card tight"><div class="lbl">${t}</div><dl class="kv" style="margin-top:6px">${rows.map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join('')}</dl></div>`;
    paint('a-health', box('Market feed', [['State', esc(m.state)], ['Markets ready', `${m.ready}/${m.markets}`], ['Budget used', esc(JSON.stringify(m.socket?.budget || {}))]])
      + box('Trading link', [['State', esc(c.conn.state)], ['Latency', ws?.latencyMs != null ? `${ws.latencyMs} ms` : '—'], ['Sent / received', ws ? `${ws.sent} / ${ws.received}` : '—'], ['Trade budget', esc(ws?.budget?.trade || '—')]])
      + box('Pricing', [['Quotes from', sum.quoteSource], ['Price gap (avg)', sum.priceGapAvgPct != null ? `${sum.priceGapAvgPct}% over ${c.scanner.priceGap.n} fills` : 'no fills yet'], ['History replay', sum.seed.state]])
      + box('Engine', [['Automation', (c.engine.running||c.engine.remoteRunning) ? 'on' : 'off'], ['Reconciled', c.engine.reconciled ? 'yes' : 'no'], ['Mode', sum.mode], ['Tab', c.keep.isLeader === false ? 'view-only' : 'in control'], ['Browser pauses', c.keep.gaps.length]]));
    const ev = c.log.events.filter((e) => logLevel === 'all' ? e.level !== 'debug' : logLevel === 'warn' ? (e.level === 'warn' || e.level === 'error') : e.level === logLevel).slice(-300).reverse();
    paint('a-log', ev.length ? ev.map((e) => `<div class="e ${e.level} ${e.prev ? 'prev' : ''}"><span class="dim">${timeHMS(e.t)}</span><span class="lv">${e.level.toUpperCase()}</span><span class="c dim">${esc(e.cat)}</span><span class="m">${esc(e.msg)}</span>${e.data !== undefined && (e.level === 'error' || e.level === 'debug') ? `<span class="data">${esc(JSON.stringify(e.data))}</span>` : ''}</div>`).join('') : '<div class="empty">No events at this level yet.</div>');
  },
};

// Admin-only evidence dashboard; read-only, separate demo and real, no strategy changes.
let learnAccount='demo';
const learning = {
  nav:'Learning Centre', eyebrow:'Research & diagnostics',title:'Learning Centre',sub:'Recent results, evidence quality, provider coverage and data integrity',
  mount(el,c){
    el.innerHTML=`<div class="row pf-bar"><div class="seg" id="lc-mode" style="grid-template-columns:repeat(2,1fr);min-width:200px"></div><span style="flex:1"></span><button class="btn sm" data-lc-refresh>Verify broker timestamps</button><button class="btn sm" data-lc-shadow>Shadow report CSV</button></div><div class="grid g4" id="lc-coverage"></div><div class="card" style="margin-top:12px"><h3>Quote and provider health</h3><div id="lc-health"></div></div><div id="lc-results"></div>`;
    el.addEventListener('click',async e=>{
      if(e.target.closest('[data-lc-mode]')){learnAccount=e.target.closest('[data-lc-mode]').dataset.lcMode;c.dirty();}
      if(e.target.closest('[data-lc-shadow]'))exportShadow(c);
      const b=e.target.closest('[data-lc-refresh]');
      if(b){if(c.conn.type!==learnAccount)return c.toast('Connect the matching account first','warn');b.disabled=true;try{const r=await c.engine.refreshResults();c.toast(`Checked ${r.timestampChecked||0}; corrected ${r.timestampRepaired||0} timestamps`,'win')}catch(err){c.toast(err.message,'error')}finally{b.disabled=false;c.dirty()}}
    });
  },
  update(c,paint){
    paint('lc-mode',['demo','real'].map(k=>`<button data-lc-mode="${k}" class="${learnAccount===k?'on':''}">${k.toUpperCase()}</button>`).join(''));
    const server=c.engine.remote?.metrics, q=server?.quoteCoverage||quoteCoverage([...c.scanner.proofBoard(),...c.scanner.marketBoard(Infinity)]);
    const observed=server?.quoteCoverage?'Server':'Browser';
    const metric=(name,value,sub='')=>`<div class="card tight"><div class="lbl">${name}</div><div class="med">${esc(value)}</div><div class="cap">${esc(sub)}</div></div>`;
    paint('lc-coverage',metric('Shadow setups',q.total,observed+' snapshot'+(server?.quoteSnapshotAt?' · '+new Date(server.quoteSnapshotAt).toLocaleTimeString():''))+metric('Market quotes',q.market,'Current market-specific prices')+metric('Awaiting quote',q.estimated,'Estimates are not verified')+metric('Proof gate passed',q.ready,'Evidence, not guaranteed outcomes'));
    const h=server?.quoteHealth||c.scanner.quoteHealth||{}, providers=server?.ai||Object.entries(c.engine.brainHealth||{}).map(([key,v])=>({key,ok:v?.ok,at:v?.at,text:v?.ok===false?(v.reason||'Last call failed'):v?.ok?'Answered':'No recent answer'}));
    paint('lc-health',`<p class="cap">Quote successes: ${h.success||0} · failures: ${h.failed||0} · last success: ${h.lastSuccessAt?esc(new Date(h.lastSuccessAt).toLocaleTimeString()):'not observed'} · last failure: ${esc(h.failure||'none observed')} · source: ${observed}</p><div class="table-wrap"><table><thead><tr><th>Provider</th><th>Latest response</th><th>State</th></tr></thead><tbody>${providers.map(a=>`<tr><td>${esc(a.key)}</td><td>${a.at?esc(new Date(a.at).toLocaleTimeString()):'—'}</td><td>${esc(a.text||'Unknown')}</td></tr>`).join('')}</tbody></table></div>`);
    const reports=learningReport(c.ledger.trades,learnAccount);
    const table=(title,rows,currency)=>`<div class="card" style="margin-top:12px"><h3>${title}</h3><div class="table-wrap"><table><thead><tr><th>Group</th><th class="num">Settled</th><th class="num">Win %</th><th class="num">Net (${esc(currency)})</th><th class="num">Return/stake</th><th>Sample</th></tr></thead><tbody>${rows.map(r=>`<tr><td>${esc(r.key)}</td><td class="num">${r.n}</td><td class="num">${r.win==null?'—':pct(r.win)}</td><td class="num ${plCls(r.net)}">${r.net.toFixed(2)}</td><td class="num">${r.roi==null?'—':pct(r.roi)}</td><td>${r.n<30?'Small sample':'Historical only'}</td></tr>`).join('')}</tbody></table></div></div>`;
    paint('lc-results',reports.length?reports.map(r=>`<h3 style="margin-top:18px">${esc(learnAccount.toUpperCase())} · ${esc(r.currency)}</h3><div class="grid g4">${metric('Lifetime net',r.all.net.toFixed(2),r.all.n+' settled')}${metric('Last 24h net',r.recent.net.toFixed(2),r.recent.n+' dated settlements')}${metric('Observed drawdown',r.all.drawdown.toFixed(2),'Valid timestamps only')}${metric('Timestamp review',r.all.uncertain,'Broker verification needed')}</div>${table('Recent 24h · by contract family',r.recentFamily,r.currency)}${table('Lifetime · by AI origin',r.byOrigin,r.currency)}${table('Lifetime · by contract family',r.byFamily,r.currency)}${table('Lifetime · by version',r.byVersion,r.currency)}`).join(''):'<div class="empty">No settled contracts for this account mode.</div>');
  }
};
export const PAGES = { dashboard, scanner, manual, automation, performance: performance_, learning, calendar, settings: settingsPage, activity };

// ---------------------------------------------------------------- floating cockpit
export function cockpitHTML(c) {
  const E = c.engine, rs = displaySession(E), s = c.engine.s, now = Date.now();
  const pl = rs?.sessionPL || 0, w = rs?.wins ?? (E.remote?.active?'—':0), l = rs?.losses ?? (E.remote?.active?'—':0), real = c.conn.type === 'real' && c.conn.connected;
  const snap = slotSnapshot(c.engine,c.settings.get().maxConcurrent);
  const open = snap.rows.slice(-4).reverse();
  const recent = c.ledger.trades.filter((t) => t.status !== 'open').slice(-6).reverse();
  // Session P/L drawn between the stop (left) and the target (right); the centre line is break-even.
  const span = Math.max(1, (+s.takeProfit || 0) + (+s.stopLoss || 0));
  const pos = Math.max(0, Math.min(1, ((+s.stopLoss || 0) + pl) / span));
  const zero = (+s.stopLoss || 0) / span;
  const state = E.remote?.active ? [E.remoteRunning?'run':'idle',E.remote.state] : E.running ? ['run', 'Racing'] : rs?.stopped ? ['stop', STOP_LABEL[rs.stopped] || rs.stopped] : ['idle', 'In the garage'];
  const lanes = s.turbo ? E.activeLanes().map(([k, brain]) => { const st = E.aiStatus(now, k); const who = k === 'main' ? ({ both: 'Jev + Groq', jev: 'Jev', groq: 'Groq' })[brain] || 'AI' : k === 'jev' ? 'Jev' : 'Groq';
    return `<div class="ckl ${st.tone}" title="${esc(st.text)}"><span class="ckl-n"><i class="${k === 'main' ? (brain === 'both' ? 'duo' : brain) : k}"></i>${who}</span><span class="ckl-bar"><b style="width:${Math.round((st.progress || 0) * 100)}%"></b></span><span class="ckl-t">${st.tone === 'work' ? 'Deciding' : st.tone === 'warn' ? 'Paused' : st.tone === 'bad' ? 'Issue' : st.tone === 'idle' || st.tone === 'off' ? 'Standby' : 'Ready'}</span></div>`; }).join('') : '<div class="ckl off"><span class="ckl-n"><i class="nexus"></i>Nexus Engine</span><span class="ckl-t">AI off</span></div>';
  const row = (t) => `<li class="${t.status === 'open' ? 'open' : t.profit > 0 ? 'won' : t.profit < 0 ? 'lost' : ''}"><div class="ckr-main"><span class="ckr-sym">${symIcon(t.symbol)}${esc(t.symbol)}</span><span class="ckr-type">${typeIcon(t)}${esc(t.label || t.contract_type)}</span></div><div class="ckr-by">${originBadge(t.origin)}</div><div class="ckr-pl ${t.status === 'open' ? '' : plCls(t.profit)}">${t.status === 'open' ? '<span class="ckr-live">LIVE</span>' : money(t.profit, { sign: true })}</div></li>`;
  return `<div class="ck2 ${real ? 'real' : ''}">
    <header class="ck2-top">
      <img src="/assets/${E.running ? 'scanner-on' : 'scanner-off'}.webp" alt="Nexus">
      <div class="ck2-id"><b>NEXUS <span>COCKPIT</span></b><span>${c.conn.connected ? `${real ? 'REAL' : 'DEMO'} · ${esc(maskId(c.conn.account?.account_id))}` : 'Not connected'}</span></div>
      <span class="ck2-state ${state[0]}"><i></i>${esc(state[1])}</span>
    </header>
    <section class="ck2-hero">
      <div class="k">Session P/L</div>
      <div class="ck2-pl ${sessCls(pl)}">${c.engine.remote?.active && !Number.isFinite(rs?.sessionPL) ? '—' : money(pl, { sign: true })}</div>
      <div class="ck2-track" title="Stop −${s.stopLoss} · target +${s.takeProfit}"><span class="z" style="left:${(zero * 100).toFixed(1)}%"></span><span class="dot ${pl >= 0 ? 'up' : 'down'}" style="left:${(pos * 100).toFixed(1)}%"></span></div>
      <div class="ck2-ends"><span>Stop −${esc(String(s.stopLoss))}</span><span>Target +${esc(String(s.takeProfit))}</span></div>
    </section>
    <section class="ck2-tel">
      <div><span class="k">Balance</span><b>${c.conn.balance == null ? '—' : hb(c, c.conn.balance)}</b></div>
      <div><span class="k">W / L</span><b><em class="up">${w}</em><i>/</i><em class="down">${l}</em></b></div>
      <div><span class="k">Win rate</span><b>${Number(w + l) ? Math.round((100 * w) / (w + l)) + '%' : '—'}</b></div>
      <div><span class="k">Open</span><b>${snap.count ?? '—'}<i>/${snap.max}</i></b></div>
    </section>
    <section class="ck2-lanes">${lanes}</section>
    <section class="ck2-list"><div class="k">${open.length ? 'On track' : 'Last results'}</div>
      <ul>${[...open, ...recent].slice(0, 6).map(row).join('') || '<li class="empty">No trades yet</li>'}</ul></section>
    <footer class="ck2-ctl">
      ${E.running ? `<button class="ck2-btn stop" data-ck="stop" type="button">${icon('stop')}Stop automation</button>` : `<button class="ck2-btn go" data-ck="start" type="button" ${c.conn.connected ? '' : 'disabled'}>${icon('play')}Start automation</button>`}
      <span class="ck2-hb">${timeHMS()}</span>
    </footer>
  </div>`;
}
export function bindCockpit(root, c) {
  root.onclick = (e) => { const b = e.target.closest('[data-ck]'); if (!b) return; if (b.dataset.ck === 'start') c.startBot(); else c.stopBot(); c.dirty(); };
}
