# Nexus strategy evidence and promotion rules

Nexus must distinguish evidence on an asset class from evidence on the exact broker contract and payout it trades. A published result on exchange futures does not establish an edge on Deriv synthetic indices or short-duration binary options.

## Research findings

| Candidate | Published evidence | Nexus decision |
| --- | --- | --- |
| Time-series momentum / trend following | [Moskowitz, Ooi and Pedersen](https://papers.ssrn.com/sol3/papers.cfm?abstract_id=2089463) report return persistence on liquid futures over 1–12 months. [Hurst, Ooi and Pedersen](https://papers.ssrn.com/sol3/papers.cfm?abstract_id=2993026) report long-run trend-following results across conventional markets. | Candidate for Capital.com and other real-market products, after broker-cost and out-of-sample validation. The published horizons and instruments do not support copying it into 1–10 tick Deriv contracts. |
| Intraday momentum | [Jin and coauthors](https://papers.ssrn.com/sol3/papers.cfm?abstract_id=3493927) find intraday time-series momentum in four Chinese commodity futures; [Baltussen and coauthors](https://repub.eur.nl/pub/131621) report intraday momentum on futures across asset classes. | Experimental candidate for real-market CFDs. Test on each broker instrument after spreads, slippage and holding costs. |
| SMC/ICT liquidity sweeps and order blocks | The public AlphaFlow description is a strategy concept, not independent broker-level profit evidence. | Do not present as proven. Build deterministic rules for markets with actual order flow, then shadow-test separately from existing Nexus Shots. |
| Deriv synthetic tick patterns | [Deriv](https://deriv.com/markets/derived-indices/synthetic-indices) says most synthetic indices have no order book and that apparent historical technical patterns may be coincidental. | Retain Nexus's existing payout-aware shadow proof, real quote check, and risk limits. Do not add liquidity-sweep claims or auto-enable new patterns on real accounts. |

## Deriv promotion gate

1. Record each candidate's complete specification, market, contract duration, quote and net payout before evaluation. Keep every tried variant in the search count.
2. Select parameters on older data only. Validate on untouched later data with non-overlapping outcomes where possible; never tune to the validation set.
3. Shadow-trade against the executable Deriv payout. Compare conservative win probability with the live break-even probability, including latency and failed quotes.
4. Require a positive net expectancy with an uncertainty margin in recent shadow results and no material degradation in demo execution.
5. Keep a per-strategy kill switch, session loss limit, controller lease and broker reconciliation. A failed control or database check blocks new automatic orders.
6. Promote one exact market × contract × duration to a small live risk budget only after its own forward record passes. A new variant starts at shadow status.

No research source guarantees future profit. The current GitHub checkout does not include a verified trade record that identifies a most profitable version.
