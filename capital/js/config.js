export const VERSION = '2.4.0';
export const DEFAULT_WATCHLIST = ['EURUSD', 'GBPUSD', 'USDJPY', 'AUDUSD', 'USDCAD', 'GOLD', 'SILVER', 'OIL_CRUDE', 'US500', 'US100', 'US30', 'DE40', 'UK100', 'BTCUSD', 'ETHUSD'];
export const RES_REFRESH = { MINUTE: 60e3, MINUTE_5: 150e3, MINUTE_15: 300e3, HOUR: 900e3, HOUR_4: 1800e3 };
export const DEFAULTS = {
  automation: 'signals',            // signals | confirm | auto
  modes: { SWING: true, DAY: true, SCALP: false },
  riskPct: { SWING: 0.5, DAY: 0.25, SCALP: 0.1 },
  maxOpen: 5,
  exposureCap: 2,
  maxSpreadRisk: 0.15,
  minScore: 70,
  chaseATR: 1.0,
  dailyLossPct: 3,
  manager: { beAtR: 1, lockAtR: 2, lockR: 1, trailAtR: 2.5, trailATR: 1.5 },
  dayMaxHoldH: 6,
  scalpMaxHoldM: 20,
  pyramid: { on: true, maxAdds: 2, stepR: 0.5, addRiskShare: 0.5 }, // add to winners only (Auto mode): see risk.addPlan
  manageManual: false,
  watchlist: DEFAULT_WATCHLIST,
  aiReview: false,         // AI on: every trade Nexus wants to open is reviewed by the AI first (Nexus + Jev / Groq)
  turbo: false,            // Turbo AI takeover: the AI opens and closes trades (through the risk engine)
  turboEngine: 'both',     // both (Jev shortlists, Groq decides) | jev | groq | split (each trades on its own)
  turboEveryS: 20,
};
