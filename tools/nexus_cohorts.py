"""Descriptive Nairobi demo cohorts. No network, orders or settings writes."""
import csv
import sys
from collections import defaultdict
from datetime import datetime, date, timezone, timedelta
from decimal import Decimal

def report(path, day):
    groups = defaultdict(list)
    seen = set()
    unresolved = 0
    with open(path, encoding="utf-8-sig", newline="") as f:
        for row in csv.DictReader(f):
            if row["account_type"] != "demo":
                continue
            placed = datetime.fromisoformat(row["placed_at"].replace("Z", "+00:00"))
            if not placed.tzinfo:
                raise ValueError("Missing timestamp offset")
            if placed.astimezone(timezone(timedelta(hours=3))).date() != day:
                continue
            key = row["contract_id"]
            if not key or key in seen:
                raise ValueError("Missing or duplicate contract ID. Reconcile export first.")
            seen.add(key)
            if row["status"] == "open" or not row["profit"] or not row["settled_at"]:
                unresolved += 1
                continue
            groups[row["currency"],row["settings_hash"],row["proof_status"]].append(Decimal(row["profit"]))
    print("Currency / settings / proof / settled / wins / net")
    for cohort, values in sorted(groups.items()):
        print(*cohort,len(values),sum(v>0 for v in values),sum(values))
    print("Unresolved",unresolved)

if __name__ == "__main__":
    report(sys.argv[1],date.fromisoformat(sys.argv[2]))
