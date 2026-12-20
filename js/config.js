// Nexus configuration. The app ID is the Deriv OAuth client_id and Deriv-App-ID.
export const APP_ID = '34ev3fQ2Pzu1MnaQtHvuf'; // Deriv-App-ID for API-token (PAT) links
export const OAUTH_APP_ID = '347DaO3F6bSt59XyHp7JP'; // Deriv OAuth client_id for "Sign in with Deriv"
export const VERSION = '2.10.0';
export const WS_PUBLIC = 'wss://api.derivws.com/trading/v1/options/ws/public';
export const OAUTH_AUTHORIZE = 'https://auth.deriv.com/oauth2/auth';
export const OAUTH_SCOPE = 'trade';
// OAuth redirect: register exactly this path on your site in the Deriv dashboard,
// e.g. https://your-domain.com/  (Diagnostics shows the exact value).
export const REDIRECT_PATH = '/'; // register https://<your-site>.netlify.app/ in the Deriv app
export const API_BASE = '/api';

// Volatility indices scanned by default (filtered by what active_symbols reports).
export const SYMBOL_PATTERN = /^(R_\d+|1HZ\d+V)$/;
export const MIN_STAKE = 0.35;

// Optional links shown in the sidebar. Leave url empty to hide.
export const EXTERNAL_LINKS = [
  { label: 'Trader Gateway', url: '' },
  { label: 'Capital Trader', url: '' },
  { label: 'Matches Arena', url: '' },
  { label: 'Nexus Sports', url: '' },
];

// Tick buffer and analysis windows
export const BUFFER_MAX = 1200;
export const WINDOWS = { short: 100, mid: 300, long: 1000 };
export const PRIOR_WEIGHT = 400; // shrinkage toward the fair-RNG probability
export const STAKE_PROBE = [0.35, 1, 2, 5];
export const PAYOUT_TTL_MS = 10 * 60 * 1000;

// Shared WebSocket budgets. Deriv's current WebSocket limits (per authenticated user, or per IP for the
// public feed): proposal + proposal_open_contract + buy + sell share 80/min, portfolio/profit_table/
// statement 30/min, everything else (balance, contracts_for, ticks_history, …) 220/min. Nexus keeps
// well below the trade budget so payout quotes and a second device never push it over the server limit.
export const TRADE_BUDGET_PER_MIN = 60;
export const OTHER_BUDGET_PER_MIN = 180;

export const DEFAULT_SETTINGS = {
  stake: 0.35,
  takeProfit: 10,
  stopLoss: 5,
  maxConcurrent: 4,
  burstOn: false,          // burst trading (experiment, off by default): extra trades on the same setup while it stays live
  burstMax: 2,
  // Trade selection
  minProfitPct: 50,        // a win must pay at least this % of the stake as profit
  signalFloor: 55,         // minimum signal quality before a setup is considered
  minEdgePct: 0,           // conservative expected profit per trade must be at least this %
  // Shadow-first gate
  proofMinTrades: 60,      // shadow trades a setup needs before it can use real money
  proofWindow: 500,        // rolling record length (older results roll off; recent-half check demotes faster)
  turbo: false,            // Turbo AI: the AI trades (its own picks); also switches the AI reviewer on
  aiReview: false,         // AI on: every trade Nexus wants to place is reviewed by the AI first (Nexus + Jev / Groq)
  reviewLowCut: true,      // Reviewer mode: Nexus only trades the types with the smallest house cut (Rise/Fall, Even/Odd, Over 3/4, Under 5/6)
  turboFree: false,        // Turbo on free rein (experiment, off by default): the AI picks from every live signal and always picks one
  turboEngine: 'both',     // Turbo AI brain: 'both' (Jev shortlists, Groq decides), 'jev' or 'groq'
  turboEveryS: 15,
  groqDailyTokens: 540000, // Groq free tier ≈ 200k tokens/day per model, ~3 models — Nexus paces calls to stay under this
  turboBudget: 2,          // max net loss from AI-originated trades per session ($)
  seedHistory: true,       // replay Deriv tick history at startup to build discovery evidence
  seedPages: 4,            // pages of 5,000 past ticks per market (about 21,000 ticks each)
  confirmTrades: 30,       // live shadow trades needed to confirm a setup discovered on history
  proofConfidence: 95,     // proof confidence % (identical on demo and real)
  // Probation: opportunistic minimum-stake trades on setups profitable in shadow but not yet proven
  probation: false,        // trial (probation) trades on the DEMO account — off by default since v2.10 (demo = real logic)
  probationMinTrades: 40,  // shadow trades before probation is possible
  probationBudget: 1.5,    // max net loss from probation trades per session ($)
  probationStrikes: 3,     // consecutive real losses that bar a setup type from probation this session
  probationPerHour: 60,    // at most this many probation (trial) trades per hour (60 = effectively no cap, as before)
  probationOnReal: false,  // trial (probation) trades on the REAL account — off by default since v2.10 (unproven = shadow only)
  rotateAfterLoss: true,
  rotateMode: 'both', // after a loss: 'both' = new market AND new trade type, 'market', 'type'
  cooldownSec: 120,
  lossStreakStop: 8,
  maxTradesPerSession: 300,
  // Trailing profit lock
  profitLock: true,
  trailStart: 2,           // start protecting once session profit reaches this
  trailKeepPct: 60,        // stop if profit falls back below this % of the session peak
  recoveryEnabled: false,
  recoveryMode: 'smart',
  recoveryMultiplier: 2.1,
  recoveryMaxSteps: 3,
  // Strategies (v1.1.2 walk-forward rules + more): Nexus trades their signals at your stake when the cautious win rate
  // beats the live payout's break-even by at least strategyEdgePct.
  strategiesOn: true,
  strategies: { trend: true, range: true, skew: true, hotcold: true, revert: true, streak: true, momentum: true, parityrun: true, rebound: true },
  strategyEdgePct: 0.5,
  strategyProof: true,     // v2.10: a strategy setup must PROVE itself in shadow before it uses real stake
  // Daily guard-rails (v2.10) — across all sessions of the day, on this device
  dailyLossLimit: 10,      // stop starting sessions once today's net loss reaches this ($); 0 = off
  maxSessionsPerDay: 6,    // sessions you can start per day; 0 = no limit
  cooldownAfterStopMin: 30, // after a stop-loss / loss-streak stop, wait this many minutes before a new session
  // Adapt to balance: stake and the session's target / stop-loss follow the live balance (set when a session starts).
  smartStake: false,
  smartStakePct: 1,        // stake = this % of the balance (never below the minimum stake)
  smartTargetPct: 5,       // session profit target = this % of the balance
  smartStopPct: 5,         // session stop-loss = this % of the balance
  families: { risefall: true, evenodd: true, overunder: true, matchdiff: true, accu: true },
  accuGrowths: [1, 2, 3, 5],   // accumulator growth rates to test (%)
  accuTps: [20, 50],           // accumulator take-profit levels (% of stake)
  accuStake: 1,                // accumulators may need a higher minimum stake than options
  riseFallDurations: [1, 3, 5],
  digitDuration: 1,            // (older setting — kept in step with digitDurations[0])
  digitDurations: [1],         // digit contract lengths tested (ticks)
  mktJump: false,              // also scan Deriv's Jump indices
  mktStep: false,              // also scan Deriv's Step indices
  keepAwake: false,
  deviceLabel: '',
  sounds: true,
  tradePopups: true,       // win/loss pop-up with the trade's details
  hideBalances: false,
  displayName: '',
};

export const FAMILY_LABEL = {
  risefall: 'Rise / Fall',
  evenodd: 'Even / Odd',
  overunder: 'Over / Under',
  matchdiff: 'Matches / Differs',
  accu: 'Accumulators',
};
