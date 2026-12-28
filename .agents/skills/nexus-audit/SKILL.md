---
name: nexus-audit
description: Diagnose NexusGPT slot discrepancies, AI failures, Capital scalp inactivity and compare Deriv demo CSV cohorts without placing orders.
---

Run node --test tests/runtime-health.test.mjs from the repo. Compare the deployed revision with the dashboard revision before drawing conclusions. A protected unauthenticated HTTP response only tests reachability.

For Deriv compare the same account and environment across Server metrics, portfolio and settlement history by contract ID. Never declare settlement by age or replay an uncertain buy. Distinguish a failed provider request from a valid SKIP and from a rejected broker quote. Record sanitized codes only.

For Capital inspect the running worker's modes.SCALP, quickScalp, market status and history depth for both MINUTE and MINUTE_5. Check PRIME and validate reasons before attributing inactivity to AI. Keep broker, exposure and spread checks intact.

Run python3 tools/nexus_cohorts.py EXPORT.csv YYYY-MM-DD for Nairobi demo cohorts. Use one account per export. Compare settings hashes separately and repeat on unseen dates. Report missing results and sample sizes. Never infer a guaranteed edge, change stake or enable trading from these comparisons.
