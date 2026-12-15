// Settings: stored per device, validated on every change.
import { DEFAULT_SETTINGS, MIN_STAKE } from './config.js';
import { Emitter } from './util.js';
import { hashString } from './stats.js';
import { mobileLiveGuard } from './live-guard.js';

const KEY = 'nexus.settings.v2';
const MIGRATED_12 = 'nexus.settings.m12';
const OLD_KEY = 'nexus.settings.v1';
const OBSOLETE = ['qualityThreshold', 'evidencePercentile', 'evidenceFloor', 'requireEdgeDemo', 'requireEdgeReal', 'profitLockTrigger', 'profitLockFloor', 'turboMode'];
const n = (v, d, lo, hi) => { const x = Number(v); return Number.isFinite(x) ? Math.min(hi, Math.max(lo, x)) : d; };

export function sanitize(s) {
  const d = DEFAULT_SETTINGS;
  const o = { ...d, ...s, families: { ...d.families, ...(s?.families || {}) }, strategies: { ...d.strategies, ...(s?.strategies || {}) } };
  for (const k of Object.keys(o.strategies)) o.strategies[k] = o.strategies[k] !== false;
  o.stake = Math.round(n(o.stake, d.stake, MIN_STAKE, 10000) * 100) / 100;
  o.takeProfit = n(o.takeProfit, d.takeProfit, 0.01, 1e6);
  o.stopLoss = Math.abs(n(o.stopLoss, d.stopLoss, -1e6, 1e6)) || d.stopLoss;
  o.maxConcurrent = Math.round(n(o.maxConcurrent, d.maxConcurrent, 1, 6));
  o.burstMax = Math.round(n(o.burstMax, d.burstMax, 0, 5));
  o.minProfitPct = Math.round(n(o.minProfitPct, d.minProfitPct, 5, 900));
  o.signalFloor = Math.round(n(o.signalFloor, d.signalFloor, 40, 95));
  o.minEdgePct = n(o.minEdgePct, d.minEdgePct, -2, 50);
  o.proofMinTrades = Math.round(n(o.proofMinTrades, d.proofMinTrades, 20, 1000));
  o.proofWindow = Math.round(n(o.proofWindow, d.proofWindow, 50, 2000));
  if (o.proofWindow < o.proofMinTrades) o.proofWindow = o.proofMinTrades;
  o.proofConfidence = [80, 85, 90, 95, 97.5, 99].includes(Number(o.proofConfidence)) ? Number(o.proofConfidence) : d.proofConfidence;
  o.probationMinTrades = Math.round(n(o.probationMinTrades, d.probationMinTrades, 20, 1000));
  o.probationBudget = n(o.probationBudget, d.probationBudget, 0, 1e6);
  o.probationStrikes = Math.round(n(o.probationStrikes, d.probationStrikes, 1, 20));
  o.cooldownSec = Math.round(n(o.cooldownSec, d.cooldownSec, 0, 3600));
  o.lossStreakStop = Math.round(n(o.lossStreakStop, d.lossStreakStop, 1, 50));
  o.maxTradesPerSession = Math.round(n(o.maxTradesPerSession, d.maxTradesPerSession, 1, 5000));
  o.trailStart = n(o.trailStart, d.trailStart, 0.1, 1e6);
  o.trailKeepPct = Math.round(n(o.trailKeepPct, d.trailKeepPct, 10, 95));
  const list = (v, def, lo, hi) => { const arr = Array.isArray(v) ? v : def; const out = [...new Set(arr.map((x) => Math.round(Number(x))).filter((x) => x >= lo && x <= hi))].sort((x, y) => x - y); return out.length ? out : def; };
  if (o.groqDailyTokens === 180000) o.groqDailyTokens = d.groqDailyTokens; // old default → Groq gets more room
  if (o.turboEveryS === 20) o.turboEveryS = d.turboEveryS;
  o.turboEveryS = Math.round(n(o.turboEveryS, d.turboEveryS, 15, 600));
  o.groqDailyTokens = Math.round(n(o.groqDailyTokens, d.groqDailyTokens, 20000, 50000000));
  o.turboEngine = ['jev', 'groq', 'gemini', 'split'].includes(o.turboEngine) ? o.turboEngine : 'both';
  o.turboBudget = n(o.turboBudget, d.turboBudget, 0, 1e6);
  o.seedPages = Math.round(n(o.seedPages, d.seedPages, 0, 8));
  o.probationPerHour = Math.round(n(o.probationPerHour, d.probationPerHour, 1, 60));
  o.strategyEdgePct = n(o.strategyEdgePct, d.strategyEdgePct, -5, 50);
  o.smartStakePct = n(o.smartStakePct, d.smartStakePct, 0.1, 20);
  o.smartTargetPct = n(o.smartTargetPct, d.smartTargetPct, 0.5, 100);
  o.smartStopPct = n(o.smartStopPct, d.smartStopPct, 0.5, 100);
  // 2.7: deeper history by default (settings saved before this keep their choice only if it was already deeper)
  if ((Number(s?.rev) || 0) < 27) o.seedPages = Math.max(o.seedPages, 4);
  // 2.7: trial trades default off on Demo, on on Real (each has its own switch)
  if ((Number(s?.rev) || 0) < 28) { o.probation = false; o.probationOnReal = true; }
  // 2.7.1: back to how Nexus traded before the AI picks — trial trades on for Demo and Real, no hourly cap
  if ((Number(s?.rev) || 0) < 29) { o.probation = true; o.probationOnReal = true; o.probationPerHour = 60; }
  // 2.8: mobile screen wake lock starts on, including existing saved profiles.
  // Subsequent explicit changes are retained by the new revision.
  if ((Number(s?.rev) || 0) < 30 && mobileLiveGuard()) o.keepAwake = true;
  // 2.10: unproven setups no longer trade by default (shadow only) — identical on Demo and Real; strategies need proof.
  if ((Number(s?.rev) || 0) < 31) { o.probation = false; o.probationOnReal = false; o.strategyProof = true; }
  o.rev = 31;
  o.dailyLossLimit = n(o.dailyLossLimit, d.dailyLossLimit, 0, 1e6);
  o.maxSessionsPerDay = Math.round(n(o.maxSessionsPerDay, d.maxSessionsPerDay, 0, 100));
  o.cooldownAfterStopMin = Math.round(n(o.cooldownAfterStopMin, d.cooldownAfterStopMin, 0, 1440));
  o.confirmTrades = Math.round(n(o.confirmTrades, d.confirmTrades, 10, 500));
  o.accuGrowths = list(o.accuGrowths, d.accuGrowths, 1, 5);
  o.accuTps = list(o.accuTps, d.accuTps, 5, 500);
  o.accuStake = Math.round(n(o.accuStake, d.accuStake, MIN_STAKE, 10000) * 100) / 100;
  o.recoveryMultiplier = n(o.recoveryMultiplier, d.recoveryMultiplier, 1.1, 5);
  o.recoveryMaxSteps = Math.round(n(o.recoveryMaxSteps, d.recoveryMaxSteps, 1, 10));
  o.digitDuration = Math.round(n(o.digitDuration, d.digitDuration, 1, 10));
  o.digitDurations = list(Array.isArray(s?.digitDurations) ? s.digitDurations : [o.digitDuration], [o.digitDuration], 1, 10);
  o.digitDuration = o.digitDurations[0];
  if (!['smart', 'multiplier'].includes(o.recoveryMode)) o.recoveryMode = 'smart';
  if (!['both', 'market', 'type'].includes(o.rotateMode)) o.rotateMode = 'both';
  if (!Array.isArray(o.riseFallDurations) || !o.riseFallDurations.length) o.riseFallDurations = [...d.riseFallDurations];
  o.riseFallDurations = [...new Set(o.riseFallDurations.map((x) => Math.round(n(x, 1, 1, 10))))].sort((a, b) => a - b);
  for (const k of OBSOLETE) delete o[k];
  for (const k of ['tradePopups', 'turbo', 'turboFree', 'reviewLowCut', 'burstOn', 'aiReview', 'seedHistory', 'probation', 'probationOnReal', 'rotateAfterLoss', 'profitLock', 'recoveryEnabled', 'sounds', 'hideBalances', 'keepAwake', 'mktJump', 'mktStep', 'strategiesOn', 'smartStake', 'strategyProof']) o[k] = !!o[k];
  o.displayName = String(o.displayName || '').slice(0, 40);
  o.deviceLabel = String(o.deviceLabel || '').slice(0, 40);
  if (o.turbo) o.aiReview = true; // Turbo on means the AI is on
  return o;
}

// Fields that change trading behaviour — hashed into every trade record.
export const TRADING_KEYS = ['stake', 'takeProfit', 'stopLoss', 'maxConcurrent', 'burstOn', 'burstMax', 'minProfitPct', 'signalFloor', 'minEdgePct', 'proofMinTrades', 'proofWindow', 'proofConfidence', 'probation', 'probationMinTrades', 'probationBudget', 'probationStrikes', 'probationPerHour', 'probationOnReal', 'rotateAfterLoss', 'rotateMode', 'cooldownSec', 'lossStreakStop', 'maxTradesPerSession', 'profitLock', 'trailStart', 'trailKeepPct', 'recoveryEnabled', 'recoveryMode', 'recoveryMultiplier', 'recoveryMaxSteps', 'families', 'riseFallDurations', 'digitDuration', 'digitDurations', 'mktJump', 'mktStep', 'strategiesOn', 'strategies', 'strategyEdgePct', 'smartStake', 'smartStakePct', 'smartTargetPct', 'smartStopPct', 'accuGrowths', 'accuTps', 'accuStake', 'seedHistory', 'seedPages', 'confirmTrades', 'turbo', 'turboFree', 'reviewLowCut', 'aiReview', 'turboEngine', 'groqDailyTokens', 'strategyProof', 'dailyLossLimit', 'maxSessionsPerDay', 'cooldownAfterStopMin'];

class Settings extends Emitter {
  constructor() {
    super();
    let saved = {};
    try {
      const v2 = localStorage.getItem(KEY);
      if (v2) saved = JSON.parse(v2);
      else {
        // Migrate v1.0 settings: keep the user's choices, move to 4 slots.
        saved = JSON.parse(localStorage.getItem(OLD_KEY) || '{}');
        if (!saved.maxConcurrent || saved.maxConcurrent === 3) saved.maxConcurrent = 4;
      }
    } catch { /* ignore */ }
    // v1.2: records were capped at 200, which blocked modest edges from ever proving.
    if (!localStorage.getItem(MIGRATED_12)) { if (!saved.proofWindow || saved.proofWindow <= 200) saved.proofWindow = 500; localStorage.setItem(MIGRATED_12, '1'); }
    this.v = sanitize(saved);
    localStorage.setItem(KEY, JSON.stringify(this.v));
  }
  get() { return this.v; }
  update(patch) {
    const prev = this.v;
    this.v = sanitize({ ...this.v, ...patch, families: { ...this.v.families, ...(patch.families || {}) }, strategies: { ...this.v.strategies, ...(patch.strategies || {}) } });
    localStorage.setItem(KEY, JSON.stringify(this.v));
    this.emit('change', { prev, next: this.v });
    return this.v;
  }
  reset() { this.v = sanitize({ displayName: this.v.displayName, deviceLabel: this.v.deviceLabel }); localStorage.setItem(KEY, JSON.stringify(this.v)); this.emit('change', { next: this.v }); }
  tradingSnapshot() {
    const o = {};
    for (const k of TRADING_KEYS) o[k] = this.v[k];
    return o;
  }
  hash() { return hashString(JSON.stringify(this.tradingSnapshot())); }
}

export const settings = new Settings();
