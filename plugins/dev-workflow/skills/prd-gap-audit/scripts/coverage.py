"""Prove that an audit gave every requirement in a PRD exactly one verdict.

Usage: coverage.py <prd.md> --list
       coverage.py <prd.md> <verdicts.tsv>...
"""

import re
import sys
from collections import Counter
from pathlib import Path

VERDICTS = ("BUILT", "PARTIAL", "MISSING", "UNVERIFIED")
ROW = re.compile(r"^\|\s*`?\**([A-Z][A-Z0-9]*-\d+)\**`?\s*\|")


def requirement_ids(prd):
    lines = Path(prd).read_text(encoding="utf-8").splitlines()
    return [match[1] for line in lines if (match := ROW.match(line))]


def verdicts(paths):
    rows, problems = [], []
    for path in paths:
        lines = Path(path).read_text(encoding="utf-8").splitlines()
        for number, line in enumerate(lines, 1):
            if not line.strip():
                continue
            cells = [cell.strip() for cell in line.split("\t")]
            if len(cells) != 4 or cells[1] not in VERDICTS or not cells[2]:
                problems.append(f"{path}:{number}: malformed row: {line[:80]}")
            elif cells[1] != "BUILT" and not cells[3]:
                problems.append(f"{path}:{number}: {cells[0]} does not say what is left")
            else:
                rows.append(cells)
    return rows, problems


def main(arguments):
    if len(arguments) < 2:
        sys.exit(__doc__)
    required = requirement_ids(arguments[0])
    if not required:
        sys.exit(f"no requirement rows found in {arguments[0]}")
    if arguments[1] == "--list":
        print("\n".join(required))
        return
    rows, problems = verdicts(arguments[1:])
    seen = Counter(row[0] for row in rows)
    problems += [f"{name}: no verdict" for name in required if name not in seen]
    problems += [f"{name}: {count} verdicts" for name, count in seen.items() if count > 1]
    problems += [f"{name}: not in the PRD" for name in seen if name not in set(required)]
    problems += [f"{name}: listed {n} times in the PRD" for name, n in Counter(required).items() if n > 1]
    for verdict in VERDICTS:
        print(f"{verdict}\t{sum(row[1] == verdict for row in rows)}")
    if problems:
        sys.exit("\n".join(problems))
    print(f"all {len(required)} requirements have one verdict")


main(sys.argv[1:])
