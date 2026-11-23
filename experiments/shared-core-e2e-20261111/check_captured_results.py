"""Check captured browser runs against independent fixture event assertions.

This checks recorded evidence; it does not claim to rerun the browsers.
Exit 1 preserves unresolved live-test failures as failures.
"""

import json
from pathlib import Path


def main():
    data = json.loads(Path(__file__).with_name("results.json").read_text())
    rows = data["rows"]
    assert {(r["chain"], r["case"]) for r in rows} == {
        (chain, case) for chain in ("sidebar", "python") for case in range(1, 6)
    }
    failures = []
    for row in rows:
        passed = row["events"] == row["expectedEvents"]
        print(f"{'PASS' if passed else 'FAIL'} {row['chain']} case {row['case']}")
        if not passed:
            failures.append(row)
            print(f"  expected: {row['expectedEvents']!r}")
            print(f"  actual:   {row['events']!r}")
        if row["case"] == 4:
            actions = row["metrics"].get("executedActions", row["metrics"].get("jev_actions"))
            assert actions == 0, "A stale selection must never dispatch a browser action"
    print(f"{len(rows) - len(failures)}/{len(rows)} passed")
    raise SystemExit(bool(failures))


if __name__ == "__main__":
    main()
