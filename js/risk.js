// Session risk manager — pure functions, unit tested.
import { ceil2, round2 } from './stats.js';

export const STOP_LABEL = {
  target: 'Profit target reached',
  stop_loss: 'Stop loss reached',
  profit_lock: 'Trailing profit lock — profit protected',
  loss_streak: 'Loss streak limit reached',
  max_trades: 'Session trade limit reached',
  manual: 'Stopped by you',
  kill: 'Kill switch',
  room: 'No room left before stop loss',
  disconnected: 'Connection lost',
  foreign: 'Another device or bot traded on this account',
  signed_out: 'Signed out',
  account_switch: 'Account switched',
  daily_loss: 'Daily loss limit reached',
};

export function createRiskState() {
  return {
    sessionPL: 0, peak: 0, probationNet: 0, turboNet: 0, placed: 0, settled: 0, wins: 0, losses: 0,
    lossStreak: 0, recoveryLoss: 0, recoveryStep: 0, openStakes: 0, stopped: null,
  };
}

export function roomToStop(settings, rs) {
  return round2(settings.stopLoss + rs.sessionPL - rs.openStakes);
}

// Stake for the next entry. profitRatio = payout/stake - 1 of the contract being bought.
export function nextStake(settings, rs, { profitRatio, isBurst = false, openCount = 0 } = {}) {
  const base = settings.stake;
  if (isBurst || !settings.recoveryEnabled || rs.recoveryLoss <= 0) return { stake: base, step: 0 };
  if (openCount > 0) return { stake: base, step: 0, note: 'recovery waits for open contracts' };
  if (rs.recoveryStep >= settings.recoveryMaxSteps) return { stake: base, step: 0, resetRecovery: true, note: 'recovery step cap reached' };
  let stake;
  if (settings.recoveryMode === 'multiplier') {
    stake = base * Math.pow(settings.recoveryMultiplier, rs.recoveryStep + 1);
  } else {
    const pr = Math.max(profitRatio || 0.95, 0.01);
    stake = (rs.recoveryLoss + base * pr) / pr;
  }
  return { stake: Math.max(base, ceil2(stake)), step: rs.recoveryStep + 1 };
}

export function checkEntry(settings, rs, stake, openCount) {
  if (rs.stopped) return { ok: false, reason: 'session_stopped' };
  if (openCount >= settings.maxConcurrent) return { ok: false, reason: 'slots_full' };
  if (rs.placed >= settings.maxTradesPerSession) return { ok: false, reason: 'max_trades' };
  if (stake > roomToStop(settings, rs) + 1e-9) return { ok: false, reason: 'stop_loss_room' };
  return { ok: true };
}

export function applyEntry(rs, stake) {
  rs.placed += 1;
  rs.openStakes = round2(rs.openStakes + stake);
  return rs;
}

// Apply a settled contract; returns stop reason or null.
export function applySettlement(settings, rs, { profit, stake, recoveryStep = 0 }) {
  rs.openStakes = Math.max(0, round2(rs.openStakes - stake));
  rs.settled += 1;
  rs.sessionPL = round2(rs.sessionPL + profit);
  rs.peak = Math.max(rs.peak, rs.sessionPL);
  if (profit > 0) {
    rs.wins += 1;
    rs.lossStreak = 0;
    if (rs.recoveryLoss > 0) {
      rs.recoveryLoss = round2(Math.max(0, rs.recoveryLoss - profit));
      if (rs.recoveryLoss <= 0.005) { rs.recoveryLoss = 0; rs.recoveryStep = 0; }
    }
  } else if (profit < 0) {
    rs.losses += 1;
    rs.lossStreak += 1;
    if (settings.recoveryEnabled) {
      rs.recoveryLoss = round2(rs.recoveryLoss - profit);
      if (recoveryStep > 0) rs.recoveryStep = recoveryStep;
    }
  }
  let stop = null;
  if (rs.sessionPL >= settings.takeProfit) stop = 'target';
  else if (rs.sessionPL <= -settings.stopLoss) stop = 'stop_loss';
  else if (settings.profitLock && rs.peak >= settings.trailStart && rs.sessionPL < rs.peak && rs.sessionPL <= trailFloor(settings, rs)) stop = 'profit_lock';
  else if (rs.lossStreak >= settings.lossStreakStop) stop = 'loss_streak';
  if (stop && !rs.stopped) rs.stopped = stop;
  return stop;
}

// Worst-case recovery ladder: how many consecutive losses fit before the stop loss.
export function recoveryLadder(settings, profitRatio = 0.95) {
  const rows = [];
  const rs = createRiskState();
  let cumulative = 0;
  let stake = settings.stake;
  let step = 0;
  for (let i = 0; i < 12; i++) {
    cumulative = round2(cumulative + stake);
    rows.push({ step, stake: round2(stake), cumulative, fits: cumulative <= settings.stopLoss + 1e-9 });
    if (!settings.recoveryEnabled) { stake = settings.stake; step = 0; if (i >= 5) break; continue; }
    rs.recoveryLoss = cumulative;
    rs.recoveryStep = step;
    const n = nextStake(settings, rs, { profitRatio });
    if (n.resetRecovery) { stake = settings.stake; step = 0; cumulative = cumulative; }
    else { stake = n.stake; step = n.step; }
  }
  const lossesBeforeStop = rows.filter((r) => r.fits).length;
  return { rows, lossesBeforeStop };
}

// Trailing profit lock floor: a rising share of the session's best profit.
export function trailFloor(settings, rs) {
  if (!settings.profitLock || rs.peak < settings.trailStart) return null;
  return round2(rs.peak * settings.trailKeepPct / 100);
}

// ---------- Daily guard-rails (v2.10): limits that span every session of the day (local calendar day).
export const DAILY_LABEL = {
  daily_loss: 'Daily loss limit reached — Nexus rests until tomorrow',
  daily_sessions: 'Daily session limit reached — Nexus rests until tomorrow',
  cooldown: 'Cooling down after a stop',
};
export function dayKey(now = Date.now()) { const d = new Date(now); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; }
export function freshDay(rec, now = Date.now()) {
  const k = dayKey(now);
  return rec && rec.day === k ? rec : { day: k, net: 0, sessions: 0, lastStopAt: rec?.lastStopAt || 0, lastStop: rec?.lastStop || null };
}
// May a new session start now? Returns { ok, reason, waitMin }.
export function dailyCheck(settings, rec, now = Date.now()) {
  const r = freshDay(rec, now);
  if (settings.dailyLossLimit > 0 && -r.net >= settings.dailyLossLimit - 1e-9) return { ok: false, reason: 'daily_loss', net: r.net };
  if (settings.maxSessionsPerDay > 0 && r.sessions >= settings.maxSessionsPerDay) return { ok: false, reason: 'daily_sessions', sessions: r.sessions };
  const cd = (settings.cooldownAfterStopMin || 0) * 60e3;
  // Carry the stop reason and moment so the dashboard can say WHY it is resting, not just that it is.
  if (cd && r.lastStopAt && now - r.lastStopAt < cd && ['stop_loss', 'loss_streak', 'daily_loss'].includes(r.lastStop)) return { ok: false, reason: 'cooldown', waitMin: Math.ceil((cd - (now - r.lastStopAt)) / 60e3), lastStop: r.lastStop, lastStopAt: r.lastStopAt };
  return { ok: true };
}
// Stop-loss room for today: the session may not lose more than what is left of the daily limit.
export function dailyRoom(settings, rec, now = Date.now()) {
  if (!(settings.dailyLossLimit > 0)) return Infinity;
  return round2(Math.max(0, settings.dailyLossLimit + freshDay(rec, now).net));
}
export function dailyAdd(rec, profit, now = Date.now()) { const r = freshDay(rec, now); return { ...r, net: round2(r.net + profit) }; }
export function dailySession(rec, now = Date.now()) { const r = freshDay(rec, now); return { ...r, sessions: r.sessions + 1 }; }
export function dailyStopped(rec, reason, now = Date.now()) { const r = freshDay(rec, now); return { ...r, lastStopAt: now, lastStop: reason }; }
