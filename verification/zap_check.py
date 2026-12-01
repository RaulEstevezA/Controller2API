"""Reads the JSON report of a ZAP scan and fails on any alert of low risk or higher, except:

- the rules zap-rules.tsv ignores, with their reason;
- a 500 whose only evidence is its status (rules 100000 and 90022 on the status line): the scan builds the
  controllers with nothing behind them, so a call that reaches one fails on purpose; whether its answer shows any
  detail is checked by rule 10023 and by the project's own tests;
- HTML answered to a request without a path (`GET ?aaa=bbb`), which the server refuses before the application
  sees it (rule 100001).

Usage: python3 zap_check.py <report.json> <zap-rules.tsv>
"""

import json
import re
import sys
from urllib.parse import urlsplit


def ignored(rules_path: str) -> set[str]:
    with open(rules_path, encoding="utf-8") as rules:
        return {line.split("\t")[0] for line in rules if line.strip() and not line.startswith("#") and "\tIGNORE" in line}


def expected(rule: str, instance: dict) -> bool:
    evidence = instance.get("evidence", "")
    if rule == "100000":
        return evidence == "500"
    if rule == "90022":
        return re.fullmatch(r"HTTP/1\.[01] 500 Internal Server Error", evidence) is not None
    if rule == "100001":
        return urlsplit(instance.get("uri", "")).path == ""
    return False


def main() -> int:
    report_path, rules_path = sys.argv[1:3]
    with open(report_path, encoding="utf-8") as report:
        sites = json.load(report).get("site", [])
    skip = ignored(rules_path)
    failed = False
    for site in sites:
        for alert in site.get("alerts", []):
            rule = str(alert.get("pluginid"))
            if int(alert.get("riskcode", "0")) < 1 or rule in skip:
                continue
            left = [instance for instance in alert.get("instances", []) if not expected(rule, instance)]
            for instance in left:
                failed = True
                print(f"{alert.get('name')} [{rule}]: {instance.get('method')} {instance.get('uri')} ({instance.get('evidence', '')})")
    print("Scan: no unexpected alerts" if not failed else "Scan: unexpected alerts")
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
