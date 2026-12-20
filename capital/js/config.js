export const VERSION = '2.6.0';
export const DEFAULT_WATCHLIST = ['EURUSD', 'GBPUSD', 'USDJPY', 'AUDUSD', 'USDCAD', 'EURJPY', 'GBPJPY', 'EURGBP', 'AUDJPY', 'GOLD', 'SILVER', 'OIL_CRUDE', 'US500', 'US100', 'US30', 'DE40', 'UK100', 'J225', 'BTCUSD', 'ETHUSD'];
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
  scalpManager: { beAtR: 0.8, lockAtR: 1.25, lockR: 0.5, trailAtR: 1.4, trailATR: 1.0, exhaustAtR: 1.2 },
  dayMaxHoldH: 6,
  scalpMaxHoldM: 35,
  pyramid: { on: true, maxAdds: 2, stepR: 1.0, addRiskShare: 0.5 }, // add to winners only after +1R BE (Auto mode)
  manageManual: false,
  watchlist: DEFAULT_WATCHLIST,
  aiReview: false,         // AI on: every trade Nexus wants to open is reviewed by the AI first (Nexus + Jev / Groq)
  aiFailOpen: true,        // if no AI answers during review, let Nexus place the validated trade instead of stalling
  turbo: false,            // Turbo AI takeover: the AI opens and closes trades (through the risk engine)
  turboEngine: 'both',     // both (Jev shortlists, Groq decides) | jev | groq | split (each trades on its own)
  turboEveryS: 20,
  // v2.5 — when to trade (see timing.js)
  newsFilter: true,        // no new entries 30 min before / after high-impact news for the market's currencies
  newsBeforeMin: 30,
  newsAfterMin: 30,
  newsProtect: true,       // a winning trade (≥ 1R) moves its stop to break-even 10 min before such news
  sessionFilter: true,     // no new entries in the daily rollover, before the weekend gap, or FX day trades off-hours
  flatBeforeRollover: true,// DAY / SCALP trades close at 20:40 UTC instead of paying overnight funding
  maxFundingR: 0.25,       // a SWING trade's expected 3-night funding may cost at most this share of its risk
};
