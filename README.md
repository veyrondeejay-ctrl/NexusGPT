# Nexus · by Prompt Trader — platform v1.32.0

Static site + one Netlify Function (all of `/api/*`) + one Netlify Edge Function (the Bybit proxy).
Runs entirely on Netlify's free plan. No other host needed.

## Deploy (Netlify)
Deploy from Git — Netlify's drag-and-drop ("Netlify Drop") only publishes static files and would skip the API.
1. Put this folder in a GitHub repo (replace the old files; the root must contain `netlify.toml`).
2. Netlify → Add new project → Import from Git → pick the repo. Netlify reads `netlify.toml`; leave the build
   settings as detected (build `node tools/netlify-build.mjs`, publish `dist`, functions `netlify/functions`).
3. Site configuration → Environment variables (scope: all, or at least Functions):
   | Key | Needed for | Value |
   |---|---|---|
   | `GROQ_API_KEY` | Turbo AI; also keys the login cookies | your `gsk_…` key (optional `GROQ_MODEL`; default `openai/gpt-oss-120b`) |
   | `LANGSMITH_API_KEY`, `LANGSMITH_ENDPOINT`, `LANGSMITH_PROJECT`, `LANGSMITH_TRACING` | traces | key · `https://api.smith.langchain.com` · `my-first-agent` · `true` |
   | `AI_GATEWAY_API_KEY` | optional — Jev | normally linked on the site instead (Nexus Crypto → Keys) |
   | `BYBIT_API_KEY`, `BYBIT_API_SECRET`, `BYBIT_MODE` | optional — Nexus Crypto | normally linked on the site instead (Nexus Crypto → Keys) |
   | `NEXUS_SESSION_SECRET` | optional | only if you want your own cookie key; otherwise it is derived from the API keys above |
   After changing variables: Deploys → Trigger deploy.
4. Deriv developer dashboard → OAuth app `347DaO3F6bSt59XyHp7JP` → add the OAuth redirect URL
   `https://<your-site>.netlify.app/` (exact, trailing slash). Token (PAT) sign-in works without this.
5. Check: open `/api/version` — it shows the versions and the build (first 7 characters of the Git commit).
   The same build appears on the landing page footer and on each panel's version badge.

Why the Bybit proxy is an Edge Function: Bybit refuses US servers, and free-plan Netlify Functions run in Ohio.
Edge Functions run at the Netlify location nearest you, so Bybit sees a non-US request. If Bybit still refuses,
Nexus Crypto shows "region block" (code `RegionBlocked`) rather than failing silently.

## Use
- Sign in with Deriv (OAuth) or link a Deriv API token with the **trade** permission.
- Demo is the default. Real needs typing REAL to confirm and always uses strict edge mode.
- Performance → **Download CSV** is the file to share for review.
- Activity Log → **Download debug report** for troubleshooting (no tokens inside).
- `?sim=1` (or `?sim=fast`) runs a built-in simulator — no Deriv connection, fair random ticks.

## Files
- `api/` — sign-in, token storage (AES-GCM HttpOnly cookie), accounts, one-time WebSocket URL
- `js/engine.js` — entry → burst → rotate-after-loss, stop rules, reconnect reconciliation
- `js/scanner.js`, `js/analysis.js` — scoring, live payout book, shadow outcomes
- `js/risk.js` — stake, recovery ladder, stop loss room, profit lock
- `tests/` — `node tests/pure.test.mjs`, `node tests/api.test.mjs`

## Local
1. `cp .env.example .env` and put your own keys in `.env` (git-ignored): `GROQ_API_KEY`, `OPENROUTER_API_KEY` (Jev), optional `GEMINI_API_KEY`.
2. `npm run ai-check` — checks the Groq and OpenRouter keys (no trading).
3. `npm run local` → http://localhost:3000 — Binary: `/deriv/?sim=1` (simulator) or sign in with a Deriv **demo** API token;
   CFDs: `/capital/?sim=1` or connect a Capital.com **demo** API key. (Deriv OAuth needs the Netlify URL; the token works locally.)
4. `npm run backtest` — replays the strategies on fair random ticks and compares the old and new strategy gate.

## v1.32.0 — Binary v2.10.0 · CFDs v2.6.0: stop the leaks
- Binary: strategy signals must PROVE their own shadow record (95%, corrected for every strategy setup tested) before
  using real stake. Before, they traded unless already losing. Backtest on fair ticks (3 × 4 markets × 30,000 ticks):
  old gate placed 1,760–1,984 trades at −3.4% to −7.3% per $1 (−$24 to −$47 at $0.35); new gate placed none.
- Binary: trial (probation) trades off by default on Demo and Real (same logic on both). They keep shadow-trading free.
- Binary: daily guard-rails — daily loss limit (caps each session's stop-loss), sessions per day, rest after a stop.
- CFDs: news filter (Forex Factory high-impact calendar via `/api/calendar`), winners to break-even before news,
  market-hours filter (rollover 20:45–22:15 UTC, weekend gap, thin FX hours), DAY/SCALP flat before the rollover,
  SWING trades refused when 3 nights of funding would eat over 25% of the risk.

## v1.1.0 — shadow-first engine
- Shadow-first gate: every signal is traded virtually at Deriv's live payout; a setup trades real money only
  once its record beats break-even with confidence (corrected for testing many setups at once), per setup type
  and per market. Automatic demotion as the rolling record changes.
- Ranking by expected profit, not raw score. Minimum win payout filter (default: profit ≥ 50% of stake).
- Stake probe ($0.35 / $1 / $2 / $5) shows Deriv's cut per contract type.
- Trailing profit lock (start at +$2, keep 60% of the peak). Default slots: 4.
- `?sim=fastedge` plants a 70% even-digit bias on R_50 to test promotion end-to-end.

## v1.2.0 — multi-strategy
- Accumulators (hit-and-run): growth 1–5% × take-profit levels, shadow-tested against each market's live band
  (read from Deriv quotes); one accumulator per market, own stake setting.
- Probation: minimum-stake trades on setups profitable in shadow but not yet proven, capped by a per-session
  loss budget that counts open trades; 3 losses in a row bars a setup for the session. Demo only by default.
- Shadow report download (Performance page).
- Fix: purchase replies are matched by message type (a contract update arriving first no longer looks like a
  failed purchase); a purchase whose reply is lost is adopted instead of flagged as foreign.
- `?sim=fastedge` also plants a calm market (1HZ25V) to test accumulator promotion.

## v1.3.0 — true prices, history discovery, cheapest stake
- Shadows are priced through the logged-in account (includes any app markup); every real fill corrects the
  price book and the measured price gap is shown in Activity Log → Pricing. Records are re-priced at the
  current true payout.
- Startup history replay (2 × 5,000 past ticks per market) through the live signal rules. Two-stage proof:
  DISCOVER on history (strict, corrected for many setups) → CONFIRM on 30+ fresh live shadow trades.
  Probation only runs during confirmation of discovered setups (fixes the winner's curse).
- Stake probe runs at account prices and recommends the cheapest stake that leaves ≥10 losses before the stop.
- Sign-in: time limits on every Deriv call + "Try again" (no more endless "Checking your Deriv sign-in…").

## v1.4.0 — platforms: landing page, Nexus Capital v1.0.0, Deriv redesign
- `/` landing page → choose Nexus Deriv (`/deriv/`) or Nexus Capital (`/capital/`). Deriv sign-in (registered
  redirect `/`) and old links are forwarded to `/deriv/` automatically.
- Version badges on every page: `vX.Y.Z · build <commit>` from `/api/version` (Vercel commit SHA). A banner
  appears if a newer version is deployed than the one loaded. Bump `api/_lib/version.js` + app configs per release.
- Nexus Capital: Capital.com CFDs via encrypted server session (`/api/capital/*`, allow-listed proxy, auto re-login
  after the 10-minute expiry). Nexus Shots (SWING H4/H1/M15, DAY M15/M5/M1): timeframe-conflict rejection,
  regime filter, anti-chase at the live price, momentum-turn confirmation, ASK/BID economics, spread ≤15% of risk,
  cost-adjusted R:R (2.5 swing / 1.8 day), transparent score. Arbiter: authoritative max positions, correlation
  factors, netting, failed thesis, daily loss limit, Strategy Health quarantine, risk-based sizing with dealing
  rules + per-market size calibration, margin. Execution → /confirms → Position Manager 2.0 (break-even, profit
  lock, ATR trail, momentum-exhaustion, DAY time exit, opposite-shot exit) with MFE/MAE and broker exit source.
  Modes: Signals / Confirm / Auto. Telemetry of every candidate + CSV. `?sim=1` / `?sim=fast` simulator.
- Nexus Deriv: futuristic terminal theme (glass, light-edge borders, aurora + grid, display type, glow states).

## v1.5.0 — Turbo AI (Deriv 1.5.0 · Capital 1.1.0)
- ⚡ Turbo AI button on both platforms (needs `GROQ_API_KEY` in Vercel; optional `GROQ_MODEL`, default llama-3.3-70b-versatile).
  `/api/ai/turbo` asks the model to TAKE/SKIP the candidates Nexus supplies (JSON mode); unknown ids are discarded,
  at most one AI-originated pick per call; requires a signed-in Nexus session.
- Deriv: reviews signalling setups every 30s. AI TAKE on a proven setup → trade tagged NEXUS + AI; on an unproven
  one → TURBO AI trade at base stake, capped by `turboBudget` ($/session) and all session stops.
- Capital: reviews PRIME/ENTRY_ZONE shots every 45s. TAKE on PRIME → NEXUS + AI; TAKE on ENTRY_ZONE → TURBO AI
  trade through the full risk engine (spread guard, R:R, sizing, slots, exposure).
- Every trade records origin + AI verdict/confidence/reason (CSV). Head-to-head tables: Nexus vs Nexus + AI vs
  Turbo AI, plus “AI would have skipped” to measure the value of AI vetoes.
- Demo and real run identical logic (removed the real-only 97.5% confidence and probation lock) — demo is the benchmark.

## v1.5.1 — LangSmith tracing
- Every Turbo AI call (both platforms) is traced to LangSmith via REST (`POST /runs` → `PATCH /runs/{id}`):
  prompt, candidates, AI answer, decisions, latency, model. Env: `LANGSMITH_API_KEY`, `LANGSMITH_ENDPOINT`,
  `LANGSMITH_PROJECT` (my-first-agent), `LANGSMITH_TRACING`. Tracing failures never affect trading.

## v1.6.0 — Nexus Crypto v1.0.0 (Bybit + Jev)
- `/crypto/`: Bybit USDT perpetuals. Nexus ranks 12 liquid coins (trend efficiency, 5m move vs fees, spread, liquidity,
  minimum order ≤ $15); Jev (TypeSafe via Vercel AI Gateway) picks from Nexus's top 5 every 10 min (never mid-trade).
  Nexus sets the 5m trend bias (long-only / short-only / stay out); Jev calls buy/sell every 3s; trades only when Jev ≥85%
  AND agrees with the bias. Minimum order size, post-only limit at best bid/ask, cancelled after 10s; stop-loss (0.6%) and
  take-profit (1.2%) attached on Bybit after the fill; daily loss limit $3; kill switch. Signals / Confirm / Auto.
  Every Jev call scored 30s later (direction + after-fee bps). Trades CSV.
- Server: `api/_lib/bybit.js` (v5 HMAC signing; allow-list without any withdrawal/transfer endpoint), `/api/crypto/login`
  (access PIN `NEXUS_CRYPTO_PIN`, lock-out after 5 wrong tries), `/api/crypto/proxy`, `/api/ai/jev`.
  Env: `BYBIT_API_KEY`, `BYBIT_API_SECRET`, `BYBIT_MODE` (demo|live), `AI_GATEWAY_API_KEY`, `NEXUS_CRYPTO_PIN`.
- Server functions now run in Frankfurt (`regions: ["fra1"]`) — Bybit blocks US servers.

## v1.6.1 — no PIN; Netlify + Render deploy support
- Removed the Crypto panel's access PIN entirely (`NEXUS_CRYPTO_PIN`, `/api/crypto/login`). It now works purely from
  server-configured keys — no login step on any panel.
- Added `netlify.toml`: Netlify serves the static site and proxies `/api/*` to a Render backend with a 200 rewrite
  (same-origin from the browser's view — no CORS or cross-site cookie changes needed). Replace `RENDER_URL` with
  your Render service's URL.
- Added `render.yaml`: a Render Web Service running `node tools/devserver.mjs` (already Vercel-compatible), plus the
  env vars every panel needs (`NEXUS_SESSION_SECRET`, Bybit, `AI_GATEWAY_API_KEY`, Groq, LangSmith).
- `/api/version` now also reads Render's `RENDER_GIT_COMMIT` for the build badge.
- Removed the Vercel-only `regions` setting from `vercel.json` (irrelevant outside Vercel).

## v1.7.0 — Netlify-only (Deriv 1.5.1 · Capital 1.1.1 · Crypto 1.1.1)
- Whole platform runs on Netlify's free plan: `netlify/functions/api.mjs` serves every `/api/*` route by adapting
  Netlify's Request/Response to the existing handlers (no handler logic changed); static site built to `dist/`.
- Bybit proxy moved to a Netlify Edge Function (`netlify/edge-functions/bybit.js`, Web Crypto HMAC) so it never runs
  from the US. Shared allow-lists live in `api/_lib/bybit-rules.js`; the Node proxy remains for local dev.
- `NEXUS_SESSION_SECRET` is now optional: if unset, the cookie key is derived from the API keys already on the server.
- `/api/version` shows the Netlify commit/deploy (stamped by `tools/netlify-build.mjs`).
- Fixed: Nexus Crypto's page version (1.0.0) never matched the server (1.1.0), so it always showed "update available".
- Removed `render.yaml` and `vercel.json`. New tests: `tests/netlify.test.mjs` (18).

## v1.7.1 — Nexus Crypto keys on the site (Crypto 1.2.0)
- New **Keys** tab in Nexus Crypto (also reachable from the "Bybit not linked" / "Jev not connected" banners):
  paste the Bybit API key + secret (Demo or Live) and the AI Gateway key for Jev. "Save & test" checks the Bybit key
  against the wallet balance and refuses it if Bybit does; "Unlink" / "Remove" delete them.
- Keys are stored only in an encrypted HttpOnly cookie (`nexus_x`) in that browser — the page can't read them back and
  Netlify doesn't store them. Keys linked on the site override any set as environment variables, which are now optional.
- The Bybit Edge Function decrypts the same cookie (Web Crypto AES-GCM), so trading still runs from a non-US location.
- New endpoint `/api/crypto/link`. Tests: +6 Crypto API, +2 Netlify.

## v1.7.2 — Bybit key check explains what's wrong (Crypto 1.2.1)
- "Save & test" now says exactly why Bybit refused a key, in a box that stays on screen: a Live key used as Demo (or
  the reverse — detected automatically by testing the other account type, read-only), wrong secret, IP-locked key,
  missing permissions, expired key, non-Unified account, or region block. Nothing stays linked after a failed test.
- After linking, warns if the key is Read-only (can't place orders) or has Withdraw permission.
- Removed leftover `api/crypto/login.js` and `vercel.json`.

## v1.8.0 — Turbo AI takeover on Deriv (Deriv 1.6.0)
- Fixed "The model llama-3.3-70b-versatile does not exist": Groq retired that model in Aug 2026. Turbo AI now uses
  `openai/gpt-oss-120b` (low reasoning effort, JSON mode), and if Groq ever retires a model again it asks Groq which
  models the key can use, switches to the best one and retries — no redeploy. `GROQ_MODEL` still overrides.
- Turbo AI **Takeover** mode (default when Turbo is on): the AI picks every Deriv trade. Each round it sees the strongest
  live signals from every trade type (rise/fall, even/odd, over/under, matches/differs, accumulators) spread across
  markets, with recently used types/markets moved to the back, and is told to go round them. Nexus keeps scanning,
  pricing and enforcing every risk rule (stake, stop-loss, take-profit, max trades, slots). If the AI errors, Nexus
  trades on its own until it's back. The Co-pilot mode (AI adds picks next to Nexus, with its own loss budget) is in
  Settings → Turbo AI mode.
- In Takeover the AI may use low-payout types such as Differs (payout floor 5% instead of the 50% setting).
- Nexus on its own now rotates trade types between probation trades.
- Turbo reviews every 20 s by default (was 30 s).

## v1.9.0 — Jev + Groq together on Deriv (Deriv 1.7.0)
- Turbo AI on Deriv now has two brains working together (default): Jev (TypeSafe via the Vercel AI Gateway,
  sub-second) reads every setup on Nexus's shortlist and votes; its top 3 go to Groq with Jev's vote attached; Groq
  reasons over them and makes the final call. Summary line shows whether they agreed. If one is down, the other decides
  alone. "Jev only" and "Groq only" are in Automation → Turbo AI → Brain. Reviews every 15 s together (10 s Jev only).
- Jev key can be linked from Nexus Deriv (Automation → Turbo AI) — same encrypted browser cookie as Nexus Crypto.
- Each trade records `ai_brain` ("jev+groq agree", "groq over jev", "jev", "groq") in the CSV. Jev's Deriv picks are
  traced to LangSmith. Rate limits pause the AI 20 s; in takeover Nexus trades alone meanwhile.

## v1.10.0 — AI goes round every trade type; Jev and Groq separately (Deriv 1.8.0)
- Fixed Turbo still trading only accumulators: the AI kept choosing them because their numbers always look best. In
  takeover, rounds now take turns by trade type (Rise/Fall → Even/Odd → Over/Under → Matches/Differs → Accumulators),
  skipping types with no live signal; each round the AI picks the best setup of that type across markets. The Turbo
  card shows the round and which types have signals right now; the Activity log lists them every round.
- New brain option "Jev and Groq separately": they take turns, each placing its own trades, labelled BY JEV / BY GROQ.
  Together mode trades are labelled JEV + GROQ. Performance → head-to-head shows each origin separately.


## v1.10.1 (Deriv 1.8.1)
- Session P/L is always green (at or above $0) or red (below $0) — dashboard card, header and cockpit.

## v1.11.0 — Turbo AI live progress bar (Deriv 1.9.0)
- The Turbo AI card shows each round live: Waiting → Shortlist → Jev → Groq → Trade (steps depend on the brain),
  a bar that fills toward the next round or while an AI is thinking, and a plain-words status: "Next round in 6 s ·
  last round: placed Odd on R_50 ✓", "Jev is voting — 6 Even/Odd setups · 0.4 s", "Groq is deciding · 2.1 s".
- Colours: green = healthy, purple = thinking, amber = waiting on you or slower than usual (e.g. automation stopped,
  slots busy, rate-limit pause with countdown), red = not working (no key, not linked, AI error, or stalled — no round
  for 3× the interval).

## v1.11.1
- Jev errors explained: a rejected key (401) now says so and where to fix it; out-of-credit (402) too.
- Saving a LangSmith, Groq, OpenAI or Anthropic key as the Jev key is refused with a clear message.

## v1.12.0 — Nexus Deriv remembers where you left off, per Deriv login (Deriv 1.10.0)
- Settings, Turbo AI choices, demo/real, the page you were on and whether automation was running are saved to your
  Deriv login on the server (Netlify Blobs — built in, free, no setup; new dependency `@netlify/blobs`). Refresh, open
  another browser or come back tomorrow and it's the same. Saved ~1.5 s after each change; a "Saved to account" chip
  shows it's working.
- If automation was running when you left, it resumes after a 5-second countdown you can cancel. Reconnecting to a
  REAL account still asks first.
- New endpoint `/api/prefs` (GET/POST, signed-in only, keyed to a hash of your Deriv demo account id). Tests +7.

## v1.13.0 — sounds, win/loss pop-ups, professional labels, AI health (Deriv 1.11.0)
- Trading sounds are now the ones from Nexus Deriv Stable v1.1.2 (Web Audio sweeps: placed ≈430 Hz, win ≈760 Hz,
  loss 180→120 Hz, target). Audio unlocks on the first click, as browsers require.
- Win / loss pop-up card (top-right) when each contract settles: result and amount, trade and market, stake, payout,
  who placed it, entry → exit, duration, session P/L, account and time. 9 s, hover to keep, × to close, max 3.
  Toggle: Settings → "Win / loss pop-ups".
- Origin labels redesigned: Nexus Engine, Jev AI, Groq AI, Jev + Groq, Nexus · AI-confirmed (coloured mark + name,
  details on hover). Roles read "AI pick", "Probation", "Proven entry"…; status shows Won / Lost / Open chips.
- Turbo card shows each AI's health: "Jev — key rejected", "Groq — answering · 3 s ago". In "separately" mode a Jev
  turn goes to Groq (and says so) while Jev's key is being rejected, instead of wasting the round.

## v1.13.1 — Jev built in
- The Vercel AI Gateway key for Jev is built into the server (`api/_lib/builtin-keys.js`, server-side only, never in the
  public site) so Jev works out of the box on Deriv and Crypto, like Groq. A key set in Netlify or saved on the site still
  comes first; if a saved key is rejected, Jev falls through to the next one automatically. Keep the GitHub repo private.

## v1.14.0 — Groq on a token diet; Jev via the evaluation API (Deriv 1.12.0)
- Groq: compact Deriv prompt and answer (`{"take","conf","why"}`), 6 candidates with short field names, max 900 tokens
  → roughly a third of the tokens per call. A pacer (this browser, last 24 h) spaces Groq calls so the free
  ~200k-tokens/day budget lasts a ~6-hour session (at most 1 call/min); setting: Automation → Turbo AI → "Groq daily
  token budget". In Jev + Groq mode Groq is only asked when Jev is under 60% sure. In "separately" mode Groq's turns go
  to Jev while Groq is pacing or rate-limited. Daily-limit 429s switch to another Groq model with its own budget (only
  models the key actually has — no more 404 probing of retired models) and wait exactly as long as Groq says.
- Jev: calls AI Gateway's `/v1/evaluate` (falls back to the TypeSafe path), describes every choice option in words, and
  shows the Gateway's own error text. The Jev key field says "Built into Nexus" instead of asking for a key.

## v1.15.0 — Nexus Deriv 2.0 "Pit Wall" redesign
- New look inspired by F1 pit-wall and timing screens (`css/pitwall.css`, loaded after `nexus.css`): carbon-black
  canvas, sharp edges, one team colour (teal on demo, F1 red on real), sector colours (purple = best, green = good,
  yellow = caution, red = stop), Titillium Web headings with tabular telemetry numbers. No glass, glow or gradient text.
- Professional line icons throughout (Lucide set, `js/icons.js`) — navigation, header status, cards, buttons.
- Dashboard ("Race Control") re-laid out: telemetry strip · balance / session P/L with segmented target & stop-loss
  gauges / ready entries · Launch control (F1 start lights that sequence on Start, big Start/Stop, engine telemetry,
  rules) · session stats · open contracts; right column: Deriv account, then the Turbo AI panel directly below it,
  then shortcuts.
- Turbo AI panel: Jev and Groq as two "drivers" (status light, role, response time, Groq's daily token use),
  mini-sector progress for each round, next-round timer and the last decision.
- Automation & Risk: fixed a stray tag that pushed half the cards out of their column (left a big empty space);
  Turbo AI settings moved to the top of the right column.

## v1.16.0 — transitions, phone app layout, Jev without Vercel (Deriv 2.1.0)
- Page changes animate: the old page slides out, a team-colour wipe sweeps across, the new page's panels arrive one
  after another, and the title slides in. Off automatically for "reduce motion". Each page now mounts into a fresh
  container (fixes click handlers piling up after revisiting a page).
- Phone: sticky compact app bar (scan quality · session P/L · clock), status chips moved off the header, and a bottom tab
  bar — Home · Scanner · centre Start/Stop button (shows session P/L) · Results · More (opens the menu drawer with a
  dimmed backdrop). 44px touch targets, 16px inputs (no iOS zoom), safe-area aware, one compact win/loss card at a time.
- Dashboard shortcuts removed (they duplicated the navigation).
- Scanner radar now sweeps the right way round (bright leading edge, fading trail behind).
- Jev without Vercel: paste a TypeSafe console key (console.typesafe.ai, free starter credit) in Automation → Turbo AI,
  or set `TYPESAFE_API_KEY` in Netlify; it calls api.typesafe.ai directly. Keys that are refused (e.g. the Gateway's
  "credit card required" 403) fall through to the next key automatically.

## v1.16.1 — Jev via OpenRouter
- Jev keys from OpenRouter (sk-or-…) route to OpenRouter's Decisions API with model `typesafe/jev-1.13` (tries the
  TypeSafe question shape, then OpenRouter's options-list shape). Also `OPENROUTER_API_KEY` in Netlify. Key order: site key,
  OpenRouter, TypeSafe, AI Gateway, built-in — refused keys fall through.

## v1.16.2 — Jev built in via OpenRouter
- The OpenRouter key is built into the server (`api/_lib/builtin-keys.js`, server-side only) and is Jev's first built-in
  route. OpenRouter paths tried in order: `/api/v1/systemone` (model `typesafe/jev-1.13`, then `jev-1.13`), then the alpha
  Decisions API. Keep the GitHub repo private.

## v1.16.3 (Deriv 2.1.1)
- Page-change wipe no longer leaves a thin line on screen (moves in viewport units, fades out, hides itself after).
- Jev via OpenRouter: calls the Decisions API (`/api/alpha/decisions`) first; the `/api/v1/systemone` path from third-party
  guides answered "503 CLERK_OAUTH_ISSUER is not configured" and is now last resort. When Jev fails, the message shows
  OpenRouter's own reason plus what else was tried.

## v1.16.4 (Deriv 2.1.2)
- Turbo AI only runs while automation is running: with automation stopped it stands by and makes no AI calls (no
  credits used). Starting automation brings the AI in within ~1.5 s. Automation can still run with Turbo AI off
  (Nexus Engine alone).

## v1.26.0 (Binary 2.6.0 · CFDs 2.1.0 · Crypto 2.0.0) — AIs that learn; premium home page; Crypto hub
- **AIs learn from every closed contract, across all three traders** (saved per PIN on the server). Setups that keep losing go on an *avoid* list, winners on *favour*; after 3 losses in a row (or a win rate under what payouts need, or losses across all traders) the AIs switch to **careful**, after 5 to **defensive** — only clearly higher-probability trades, higher AI confidence to accept a review, stricter CFDs setups (PRIME, higher score, R ≥ 1.5–2) and a higher Crypto conviction bar. Caution eases after a quiet spell so trading never locks up. Jev and Groq are told the lessons in every call. Status shown on the Binary AI panel and the CFDs AI card.
- **Home page:** premium black with one restrained accent per trader; centred headline; Apple-style segmented tabs driving a 3D turntable of floating cards (auto-turn, arrows, swipe, pointer light, reflections); new Binary card (carbon graphite, aqua race line, start lights, sector times); CFDs card with an attitude indicator (jet horizon) and boarding-pass stub; Crypto card with a live-moving candle chart. New preloader: a ring draws around the Nexus mark, then it zooms through. Anton is now served from Nexus itself.
- **Nexus Crypto Trader 2.0:** on-chain theme (midnight violet, mint up, rose down), Anton display type, and a pro chart — 5-minute candles with the live one moving, EMA 20/50, volume, price axis and live price tag, position lines, AI call markers and a crosshair read-out.

## v1.25.0 — the home page opens with a show
- **Preloader:** a count-up to 100 with one bar per trader (Binary, CFDs, Crypto), then the screen splits open. Full show once per visit, quick after that; the PIN screen waits for it.
- **Headline:** "The markets never sleep. Neither does Nexus." in bold condensed caps (Anton — the closest free match to Higgsfield's display type), words rising in one after another; a rotating three-ring Nexus emblem; a market-name ribbon; stats; trader cards that rise in, tilt and catch the light under the pointer.
- **Phone = app:** sticky top bar with an account badge that opens a bottom sheet (Admin settings, Lock, Sign out), swipeable trader cards with dots, and a floating dock (Binary · CFDs · Crypto).
- **PIN pop-up and buttons** in the new home-page style on every page (the three-colour top bar, pill buttons, large PIN field, a shake on a wrong PIN).

## v1.25.0 — the home page opens with a show
- **Preloader:** a count-up to 100 with one bar per trader (Binary, CFDs, Crypto), then the screen splits open. Full show once per visit, quick after that; the PIN screen waits for it.
- **Headline:** "The markets never sleep. Neither does Nexus." in bold condensed caps (Anton — the closest free match to Higgsfield's display type), words rising in one after another; a rotating three-ring Nexus emblem; a market-name ribbon; stats; trader cards that rise in, tilt and catch the light under the pointer.
- **Phone = app:** sticky top bar with an account badge that opens a bottom sheet (Admin settings, Lock, Sign out), swipeable trader cards with dots, and a floating dock (Binary · CFDs · Crypto).
- **PIN pop-up and buttons** in the new home-page style on every page (three-colour top bar, pill buttons, large PIN field, a shake on a wrong PIN).
- **Custom cursors** (mouse/trackpad only): Binary — teal arrow with speed lines, ring with a red dot; CFDs — black arrow with champagne trim, copper ring, crosshair on the chart; Crypto — amber arrow, hexagon; Home — dark arrow with a teal-to-amber edge plus a trailing ring that swells over links and takes each card's colour.

## v1.24.0 — new names, new home page
- **Renamed:** Nexus Deriv → **Nexus Binary Trader**, Nexus Capital → **Nexus CFDs Trader**, Nexus Crypto → **Nexus Crypto Trader** (page titles, headers, sidebar, logo badge, messages).
- **Home page redesign:** "Three traders. One Nexus." — each card in its trader's own style: Binary (F1 pit wall: start lights, timing sectors, teal livery), CFDs (private cabin: oval window, stitched boarding pass in copper and amber), Crypto (exchange floor: live candles in exchange amber). Card text no longer describes how Nexus works.

## v1.23.0 (Deriv 2.5.0 · Capital 2.0.0 · Crypto 1.4.0)
- **Fix:** "Netlify Blobs … Token expired" on PIN unlock — a fresh Blobs client per call (Netlify's access token is per invocation), with one retry.
- **User PINs can't see how Nexus works.** AIs are "AI 1 (Fast)" and "AI 2 (Optimized)"; no vendor or model names; the Scanner and Activity Log pages, strategy settings, setup statistics, proof/evidence panels, roles/quality columns and all explanations exist only for admin PINs. User CSV exports contain trades and results only. The published JavaScript and CSS are minified (no comments) at build time.
- **Deriv:** Today's profit/loss card with Reset, listing every session today; sidebar footer "Nexus Deriv · By Prompt Trader · 2026 · Version"; the phone tab bar stays in front of page transitions; the centre button shows the Nexus logo (play/stop unchanged); compact win/loss and message pop-ups; soft whoosh on page changes.
- **Nexus Capital 2.0 — private cabin:** a private-jet interior in Capital.com-style colours (near-black, copper-to-amber cabin light, steel haze), the chart in an oval cabin window, stitched panels, notched boarding-pass cards, gliding panel transitions with sound.
- **Nexus Crypto:** tab transitions with sound.
- **Admin settings:** PIN access is 7 Days, 30 Days or a custom number of days.

## v1.22.0 — Admin/Founder, generated PINs only
- The admin PIN is labelled **Admin/Founder** and is always the main admin (can't be switched off, renamed, limited or demoted).
- **Nobody types a new PIN.** Replacing the Admin/Founder PIN (Telegram/email code) or giving a user a **New PIN** in Admin settings makes Nexus generate one, check it against every PIN on the server, and show it. The old PIN stops working at once; saved logins and settings carry over.
- Resetting a user's captured account now removes only that platform's saved login.
- Fix: opening the home page straight at #admin.

## v1.21.0 — PIN-only access, admin settings, Telegram codes
- **Sign in with a PIN only.** The admin PIN (0000) opens **Admin settings** on the home page — no one else sees it.
- **Admin settings:** generate a named 6-digit PIN (user or admin, a number of days or no limit), show/copy it or a ready-made message, switch PINs off/on, change their days, rename, make admin/user, delete. Switching a PIN off signs it out everywhere within seconds.
- **One account per user PIN:** the first Deriv, Capital.com and Bybit account a user PIN logs into is captured (shown in Admin settings). Logging into a different one is refused until an admin presses **reset** for that platform — which also signs the person out of the old one. Admin PINs aren't restricted.
- **Admin PIN change / forgotten PIN** only with a 6-digit code sent to the owner's Telegram, or email when Telegram is down (10 minutes, 5 tries, 1 code a minute). Set up via `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID` (or "Connect Telegram"), `RESEND_API_KEY`, `OWNER_EMAIL` — in `api/_lib/builtin-keys.js` or Netlify variables.
- Wrong PINs: 5 per network address, then 15 minutes. The name + PIN accounts from v1.20.0 are replaced — sign in with the admin PIN and generate PINs.

## v1.20.0 — Nexus accounts (name + PIN)
- **Every page asks for a name and PIN, then stays unlocked on that device for 3 days.** Every Nexus API (and the Bybit edge function) refuses requests until then — so the built-in AI keys can't be used by anyone who just finds the link.
- **New accounts need the admin PIN** (0000, kept server-side in `api/_lib/builtin-keys.js`; override with `NEXUS_ADMIN_PIN` in Netlify). Wrong admin PINs are limited to 5 per hour per network; wrong personal PINs lock that account for 15 minutes after 5 tries.
- **Your PIN restores everything:** Deriv, Capital.com and Bybit/Jev logins and all Nexus settings are saved to your account (Netlify Blobs, AES-256-GCM; the key is derived from your PIN with scrypt plus a server pepper). Sign in on any device and it all comes back. Signing out of a platform removes that login from the account.
- **Admin panel:** sign in as `admin` with the admin PIN — the home page lists accounts, and can unlock or remove them (a forgotten PIN can't be recovered: remove the account and the person creates it again).
- Home page shows who is signed in, with **Lock** and **Sign out here**.
- Trade history stays on each device (only settings and logins travel with the account).

## v1.19.0 (Deriv 2.3.0 · Capital 1.3.0)
- **Two switches on both platforms: AI and Turbo AI.**
  - **AI on, Turbo off — reviewer.** Every trade Nexus wants to place is checked by the AI *before* it goes out (before the quote on Deriv, before Confirm/Auto on Capital). Accepted → placed and labelled **Nexus + Jev**, **Nexus + Groq** or **Nexus + Jev + Groq**; rejected → not placed, and that setup is skipped for a minute. Jev answers first (sub-second) because Nexus is chasing entries and bursts; Groq weighs in only when Jev is on the fence. A burst reuses its entry's review (no extra calls). If no AI can answer, Nexus trades on its own so automation never stalls. The AI makes no calls of its own in this mode.
  - **Turbo on — AI trader.** The AI places (and on Capital also closes) its own trades, labelled Jev AI / Groq AI, and Nexus's own trades keep going through the AI review. Switching Turbo on switches the AI on; switching Turbo off leaves the AI reviewing; switching AI off turns both off.
- Deriv's old Co-pilot mode and its loss budget are replaced by the reviewer.
- Capital: top-bar metrics no longer overlap on narrower screens.

## v1.18.0 (Capital 1.2.0)
- **Turbo AI takes over Nexus Capital.** With Turbo on, Jev and Groq run the book: they open the best Nexus shot into any free slot and close positions whose idea has broken (after at least 3 minutes), whatever the Signals/Confirm/Auto setting. Every order still passes the full risk engine; stops, targets and the trailing ladder keep running.
- Same brains as Deriv (Settings → "Turbo AI — who trades"): Jev + Groq together (default), Jev only, Groq only, or separately — two independent lanes that trade in parallel, each managing its own positions.
- Nothing to set up: Jev's key is built in and Groq uses the server key — just sign in to Capital.com and press Turbo AI.
- Every trade is labelled Nexus Engine / Jev AI / Groq AI / Jev + Groq, and AI exits show who closed it and why. The Turbo card shows a live status bar per AI.

## v1.17.0 (Deriv 2.2.0)
- **Jev and Groq trade in parallel.** In "separately" mode each AI runs its own lane on its own clock and places a trade into any free slot straight away — neither waits for the other. They never pick the same setup at the same time, and a rate limit pauses only the lane that hit it.
- **New floating cockpit** (logo kept): big green/red session P/L on a stop-to-target track, telemetry strip, a live status bar per AI lane, and every trade labelled with who placed it (Nexus Engine, Jev AI, Groq AI, Jev + Groq).
- **Jev is faster and cheaper:** the server remembers which route answered for each key and skips refused keys for 10 minutes (no wasted fallback calls); Jev sees the best 6 candidates with rounded numbers (fewer tokens); an unchanged shortlist within 20 s reuses the last answer instead of paying again.

## v1.16.5 (Deriv 2.1.3)
- Performance page re-ordered and tidied: account tabs + totals → Contracts placed (second, scrolls inside a fixed-height
  panel with a sticky header) → Nexus vs Turbo AI beside the Evidence lab → Shadow proof board (full width, scrolls inside)
  → by trade type / market / role (each scrolls inside). The page no longer grows with every trade.
- Fixed: the Nexus vs Turbo AI table was hidden since the 2.0 redesign. Roles read "AI pick", "Probation"…

### Vercel: permanent storage (v1.32.1)
Vercel has no Netlify Blobs, so without a store every serverless instance forgets accounts and you get logged out
constantly. Add **Upstash for Redis** from the Vercel Marketplace (Storage → Create → Upstash Redis → connect to the
project). It sets `KV_REST_API_URL` and `KV_REST_API_TOKEN` (or `UPSTASH_REDIS_REST_URL/TOKEN`); Nexus picks them up
automatically (`server/_lib/store.js`) and then reports `persistent: true`. Also set `NEXUS_ADMIN_PIN` and a long random
`NEXUS_SESSION_SECRET`, then redeploy.
