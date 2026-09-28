export const VERSION = '2.2.0';
export const UNIVERSE = ['BTCUSDT', 'ETHUSDT', 'SOLUSDT', 'XRPUSDT', 'DOGEUSDT', 'BNBUSDT', 'HYPEUSDT', 'SUIUSDT', 'ADAUSDT', 'LINKUSDT', 'AVAXUSDT', 'LTCUSDT'];
export const FEES = { maker: 0.0002, taker: 0.00055 }; // Bybit base tier, USDT perps
export const DEFAULTS = {
  automation: 'signals',     // signals | confirm | auto
  nexusEnabled: true,       // Nexus's own trend + order-flow entry lane, independent of AI availability
  brain: 'both',            // which AI works with Nexus: both (Jev + Groq vote together) | jev | groq | split (each trades on its own)
  turbo: false,             // AI trades on its own: calls don't need Nexus's trend to agree (your limits still apply)
  groqEveryS: 20,           // seconds between Groq calls (also paced to last its free daily budget)
  groqMinConf: 0.65,        // Groq must be at least this sure
  jevPaceS: 3,               // seconds between Jev calls (Vercel-friendly)
  minConf: 0.85,             // Jev must be at least this sure
  minHoldS: 30,              // no flip-flopping
  makerWaitS: 10,            // post-only limit rests this long, then cancelled
  stopPct: 0.6,              // stop-loss distance (% of price) attached on Bybit
  tpPct: 1.2,                // take-profit distance (% of price)
  dailyLossUsd: 3,           // halt for the day after this loss
  maxSpreadBps: 6,
  maxMinNotional: 15,        // skip coins whose minimum order is bigger than this ($)
  reselectMin: 10,           // coin choice refresh (never while in a trade)
};
